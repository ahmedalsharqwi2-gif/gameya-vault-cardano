// A Settings instance whose propose and apply are authorized by S3 instead of
// the deployer's key: the question "who can change the threshold" then has the
// answer "every member", which is the same floor the circle runs on.
//
// The library satisfies a script credential with a withdraw-0 from that script,
// so S3 has to accept an approval redeemer. Its `UpdatePermissions` branch is
// signature-only (`all_signed` then `True`), which is exactly an approval.
import { existsSync, readFileSync } from "node:fs";
import {
  type Asset,
  certificate,
  customNetwork,
  deserializeAddress,
  guard,
  mConStr0,
  mConStr1,
  MeshWallet,
  resolveScriptHash,
  TxBuilder,
  type UTxO,
  YaciProvider,
} from "@meshsdk/core";
import { config as loadDotenv } from "dotenv";
import { describe, expect, it } from "vitest";

import { findSettingsUtxo } from "./contract.js";
import { waitForTx, withDeadline } from "./node.js";
import {
  chainTime,
  launchWalletSettings,
  ProtocolSettings,
  walletSettingsRefFor,
} from "./settings.js";
import { deriveVault } from "./vault.js";
import { walletConfigToData } from "@contracts-library/meshjs";

for (const path of ["../.env", ".env"]) {
  if (existsSync(path)) loadDotenv({ path, override: false });
}

const enabled = (process.env.VAULT_E2E ?? "").trim() === "1";
const indexerUrl = (process.env.INDEXER_URL ?? "").trim();
const adminUrl = (process.env.YACI_ADMIN_URL ?? "http://localhost:10000").trim();
const canRun = enabled && indexerUrl !== "";

const MIN_ADA = 1_500_000n;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Every integer inside a Plutus `Data` value, for a tolerant assertion. */
function integers(value: unknown, found: number[] = []): number[] {
  if (value === null || typeof value !== "object") return found;
  const record = value as Record<string, unknown>;
  if (typeof record.int === "number") found.push(record.int);
  if (typeof record.int === "bigint") found.push(Number(record.int));
  for (const field of ["fields"]) {
    const list = record[field];
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (typeof item === "number") found.push(item);
      else if (typeof item === "bigint") found.push(Number(item));
      else integers(item, found);
    }
  }
  return found;
}

async function newWallet(provider: YaciProvider, topUps: string[]): Promise<MeshWallet> {
  const brewed = MeshWallet.brew();
  const words = Array.isArray(brewed) ? brewed : String(brewed).split(" ");
  const wallet = new MeshWallet({
    networkId: 0,
    fetcher: provider,
    submitter: provider,
    key: { type: "mnemonic", words },
  });
  await wallet.init();
  const address = await wallet.getChangeAddress();
  for (const ada of topUps) {
    for (let attempt = 0; attempt < 20; attempt += 1) {
      try {
        await provider.addressTopup(address, ada);
        break;
      } catch (error) {
        if (attempt === 19) throw error;
        await wait(3000);
      }
    }
  }
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const utxos: UTxO[] = await provider.fetchAddressUTxOs(address);
    if (utxos.length >= topUps.length) break;
    await wait(1000);
  }
  return wallet;
}

(canRun ? describe : describe.skip)("Settings authorized by S3", () => {
  it(
    "takes a threshold change from every member's signature and from nothing else",
    async () => {
      const provider = new YaciProvider(indexerUrl, adminUrl);
      const network = "preprod" as const;

      const alice = await newWallet(provider, ["10", "10000"]);
      const bob = await newWallet(provider, ["10", "10000"]);
      const aliceAddress = await alice.getChangeAddress();
      const bobAddress = await bob.getChangeAddress();
      const members = [
        deserializeAddress(aliceAddress).pubKeyHash,
        deserializeAddress(bobAddress).pubKeyHash,
      ];

      // S3 is parameterized by the member list and min-ADA only, so it can be
      // derived before the Settings instance it will authorize exists. The seed
      // and settings reference below are placeholders: they do not reach S3.
      const probe = deriveVault(
        {
          members,
          minAda: MIN_ADA,
          seed: { txHash: "0".repeat(64), outputIndex: 0 },
          settings: { policyId: "0".repeat(56), tokenName: "" },
        },
        network,
      );
      expect(probe.s3Hash).toBe(resolveScriptHash(probe.s3Script, "V3"));

      // The builder needs the devnet's own slot clock: a named network converts
      // validity times with that network's genesis, which is far from a local
      // devnet's, and the node then rejects the transaction's validity interval.
      const genesisPath =
        process.env.YACI_GENESIS ??
        `${process.env.HOME}/.yaci-cli/local-clusters/default/node/genesis/shelley-genesis.json`;
      const genesis = JSON.parse(readFileSync(genesisPath, "utf8")) as {
        systemStart: string;
        slotLength: number;
        epochLength: number;
        networkMagic: number;
      };
      const devnetNetwork = customNetwork({
        name: "yaci-devnet",
        networkId: 0,
        magic: genesis.networkMagic,
        systemStart: genesis.systemStart,
        slotLengthMs: Math.round(genesis.slotLength * 1000),
        epochLength: genesis.epochLength,
        zeroSlot: 0,
      });

      // A withdraw-0 needs the reward account to exist before the transaction
      // that carries it (Conway checks withdrawals against the state the
      // transaction starts from), so S3's stake credential is registered first.
      const builder = new TxBuilder({ network: devnetNetwork, provider });
      const registration = await builder.build(
        [
          guard.pubKey({ keyHash: members[0]! }),
          guard.pubKey({ keyHash: members[1]! }),
          certificate.stakeRegistration({
            stake: { type: "SCRIPT" as const, value: probe.s3Hash },
            witness: {
              plutus: { code: probe.s3Script, version: "V3" },
              redeemer: { data: mConStr0([]) },
            },
          }),
        ],
        { payer: alice },
      );
      await registration.sign({ signers: [alice, bob] });
      await withDeadline("s3 registration", 120_000, registration.submit());
      await waitForTx(provider, registration.txHash, aliceAddress);

      const launched = await launchWalletSettings({
        provider,
        wallet: alice,
        network: devnetNetwork,
        members,
        threshold: 2,
        applyDelay: 0,
        // A WalletConfig datum is bigger than `{ pause_protocol }`, so the
        // instance locks more than the default minimum.
        minUtxoLovelace: 3_000_000n,
        authScript: {
          hash: probe.s3Hash,
          scriptCbor: probe.s3Script,
          // S3's `UpdatePermissions` branch: `all_signed` and then `True`.
          redeemer: mConStr1([0]),
          requiredSigners: members,
          registerStake: false,
        },
      });
      // The launch carries S3's withdraw-0, and S3 requires every member.
      await launched.built.sign({ signers: [alice, bob] });
      await withDeadline("settings launch", 120_000, launched.built.submit());
      await waitForTx(provider, launched.built.txHash, aliceAddress);

      const ref = walletSettingsRefFor(launched.deployment, 0);
      let settingsUtxo = await findSettingsUtxo(provider, ref);
      for (let attempt = 0; attempt < 30 && settingsUtxo === undefined; attempt += 1) {
        await wait(1_000);
        settingsUtxo = await findSettingsUtxo(provider, ref);
      }
      expect(settingsUtxo).toBeDefined();

      const settings = new ProtocolSettings({
        provider,
        wallet: alice,
        network: devnetNetwork,
        deployment: launched.deployment,
        variant: "wallet",
      });
      const before = await settings.fetch();
      expect(integers(before.datum.current)).toContain(2);

      // A change to a one-of-two config: the same member list, a lower floor.
      const newValue = walletConfigToData({ members, threshold: 1 });
      const proposed = await settings.proposeValue(newValue, undefined, 20_000);
      await proposed.built.sign({ signers: [alice, bob] });
      await withDeadline("settings propose", 120_000, proposed.built.submit());
      await waitForTx(provider, proposed.built.txHash, aliceAddress);

      for (let attempt = 0; attempt < 60; attempt += 1) {
        if ((await chainTime(provider)) > proposed.applyAfter + 2_000) break;
        await wait(1_000);
      }
      const applied = await settings.apply();
      await applied.sign({ signers: [alice, bob] });
      await withDeadline("settings apply", 120_000, applied.submit());
      await waitForTx(provider, applied.txHash, aliceAddress);

      const after = await settings.fetch();
      expect(integers(after.datum.current)).toContain(1);
      expect(integers(after.datum.current)).not.toContain(2);
      expect(after.datum.next).toBeNull();
      console.log(
        "SETTINGS_AUTH",
        JSON.stringify({
          s3: probe.s3Hash,
          launch: launched.built.txHash,
          propose: proposed.built.txHash,
          apply: applied.txHash,
        }),
      );
    },
    600_000,
  );
});
