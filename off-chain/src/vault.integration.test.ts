// End-to-end: create a vault on a Yaci devnet, take two deposits, pay round 0.
//
// Gated on VAULT_E2E=1 AND a live devnet (INDEXER_URL). Without the flag this
// file skips, so a normal `just test` is unaffected; the vault-e2e workflow
// dispatch sets the flag after starting a devnet. Nothing in here is claimed to
// work until a transaction has been built, signed, submitted and confirmed.
//
// Two members with threshold 1: S3 requires every member to sign on every
// invocation, so the create transaction carries two signatures, while the
// payout only needs one (the settings floor).

import { existsSync, readFileSync } from "node:fs";

import { config as loadDotenv } from "dotenv";
import {
  customNetwork,
  deserializeAddress,
  MeshWallet,
  resolveScriptHash,
  TxBuilder,
  type Asset,
  type BuiltTx,
  type UTxO,
  YaciProvider,
} from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { findSettingsUtxo } from "./contract.js";
import { waitForTx, withDeadline } from "./node.js";
import { chainTime, launchWalletSettings, walletSettingsRefFor } from "./settings.js";
import { deriveVault } from "./vault.js";
import {
  abortParts,
  claimParts,
  createVaultParts,
  depositParts,
  payoutParts,
  publishScriptsParts,
  REF_ADMIN,
  REF_WALLET,
  type Vault,
} from "./vault-tx.js";

for (const path of ["../.env", ".env"]) {
  if (existsSync(path)) loadDotenv({ path, override: false });
}

const enabled = (process.env.VAULT_E2E ?? "").trim() === "1";
const indexerUrl = (process.env.INDEXER_URL ?? "").trim();
const adminUrl = (process.env.YACI_ADMIN_URL ?? "http://localhost:10000").trim();
const canRun = enabled && indexerUrl !== "";

const ADA = 1_000_000n;
const MIN_ADA = 1_500_000n; // the wallet output's own lovelace (DEFAULT_MIN_UTXO_LOVELACE), a parameter
const INSTALLMENT = 5n * ADA;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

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
  // The devnet faucet returns 500 until it can submit, so retry.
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
    const utxos = await provider.fetchAddressUTxOs(address);
    if (utxos.length >= topUps.length) break;
    await wait(1000);
  }
  return wallet;
}

async function send(
  built: BuiltTx,
  wallets: MeshWallet[],
  provider: YaciProvider,
  address: string,
): Promise<string> {
  await built.sign({ signers: wallets });
  await withDeadline("submit", 120_000, built.submit());
  await waitForTx(provider, built.txHash, address);
  console.log("CONFIRMED", built.txHash, "bytes", built.txHex ? built.txHex.length / 2 : "n/a");
  return built.txHash;
}

const vaultUtxo = async (provider: YaciProvider, address: string, unit: string) => {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const utxos = await provider.fetchAddressUTxOs(address);
    const found = utxos.find((utxo) =>
      utxo.output.amount.some((asset: Asset) => asset.unit === unit),
    );
    if (found !== undefined) return found;
    await wait(1000);
  }
  throw new Error("the vault UTxO never appeared");
};

(canRun ? describe : describe.skip)("Gameya Vault on a Yaci devnet", () => {
  it(
    "creates the vault, takes two deposits, and pays round 0",
    async () => {
      const provider = new YaciProvider(indexerUrl, adminUrl);
      const network = "preprod" as const;

      const alice = await newWallet(provider, ["10", "10000", "10000"]);
      const bob = await newWallet(provider, ["10", "10000", "10000"]);
      const aliceAddress = await alice.getChangeAddress();
      const bobAddress = await bob.getChangeAddress();
      const members = [
        deserializeAddress(aliceAddress).pubKeyHash,
        deserializeAddress(bobAddress).pubKeyHash,
      ];

      // 1. Settings instance carrying the M-of-N config the wallet decodes.
      const launched = await launchWalletSettings({
        provider,
        wallet: alice,
        network,
        members,
        threshold: 1,
      });
      await send(launched.built, [alice], provider, aliceAddress);
      const ref = walletSettingsRefFor(launched.deployment, 0);
      const settingsUtxo = await findSettingsUtxo(provider, ref);
      expect(settingsUtxo).toBeDefined();

      // 2. Derive the scripts from the seed UTxO.
      const seed: UTxO = (await provider.fetchAddressUTxOs(aliceAddress))[0]!;
      const scripts = deriveVault(
        {
          members,
          minAda: MIN_ADA,
          seed: { txHash: seed.input.txHash, outputIndex: seed.input.outputIndex },
          settings: { policyId: ref.policyId, tokenName: ref.tokenName },
        },
        network,
      );
      // The applied hashes move with the seed and the parameters, so the run
      // prints them: they are the figures a reviewer can compare against the
      // blueprint.
      console.log(
        "APPLIED_HASHES",
        JSON.stringify({
          s1: scripts.s1Hash,
          s2: scripts.s2Hash,
          s3: scripts.s3Hash,
          wallet: resolveScriptHash(scripts.walletScript, "V3"),
          vaultAddress: scripts.vaultAddress,
        }),
      );
      const chainNow = await chainTime(provider);
      const state = {
        round: 0,
        order: members,
        installment: INSTALLMENT,
        periodMs: 3_600_000,
        startMs: chainNow - 60_000,
        graceMs: 3_600_000,
        status: "Active" as const,
        abortRound: -1,
        claimed: [false, false],
      };
      // The builder needs the devnet's own slot clock: with a named network it
      // converts validity times with that network's genesis, which is 141
      // million slots away from a local devnet, and the node rejects the
      // transaction as outside its validity interval.
      const genesisPath =
        process.env.YACI_GENESIS ??
        `${process.env.HOME}/.yaci-cli/local-clusters/default/node/genesis/shelley-genesis.json`;
      const genesis = JSON.parse(readFileSync(genesisPath, "utf8")) as {
        systemStart: string;
        slotLength: number;
        epochLength: number;
        networkMagic: number;
      };
      const devnet = customNetwork({
        name: "yaci-devnet",
        networkId: 0,
        magic: genesis.networkMagic,
        systemStart: genesis.systemStart,
        slotLengthMs: Math.round(genesis.slotLength * 1000),
        epochLength: genesis.epochLength,
        zeroSlot: 0,
      });
      const builder = new TxBuilder({ network: devnet, provider });

      // 3. Publish the wallet script and S3 as reference scripts. Bob pays, so
      // the seed UTxO above is still unspent when the create selects inputs.
      const published = await withDeadline(
        "publish build",
        180_000,
        builder.build(
          publishScriptsParts({ address: bobAddress, scripts, members }),
          { payer: bob },
        ),
      );
      await send(published, [alice, bob], provider, bobAddress);
      const refOut = (label: string) => {
        const entry = published.outputs.find((out) => out.label === label);
        if (entry === undefined) throw new Error(`no ${label} output in the publish tx`);
        return { txHash: published.txHash, outputIndex: entry.outputIndex };
      };

      // 4. Create the vault.
      const createParts = createVaultParts({
        scripts,
        seedUtxo: seed,
        state,
        counters: [-1, -1],
        networkId: 0,
        references: { wallet: refOut(REF_WALLET), admin: refOut(REF_ADMIN) },
      });
      const create = await withDeadline(
        "create build",
        180_000,
        builder.build(createParts, { payer: alice }),
      );
      await send(create, [alice, bob], provider, aliceAddress);

      // 5. Each member deposits one instalment.
      let walletUtxo = await vaultUtxo(provider, scripts.vaultAddress, scripts.unit);
      let counters = [-1, -1];
      const depositors = [alice, bob];
      for (let index = 0; index < members.length; index += 1) {
        const vault: Vault = {
          scripts,
          walletUtxo,
          state,
          counters,
          settingsUtxo: settingsUtxo!,
        };
        const deposit = await withDeadline(
          `deposit ${index} build`,
          180_000,
          builder.build(depositParts({ vault, memberIndex: index, installment: INSTALLMENT }), {
            payer: depositors[index]!,
          }),
        );
        const address = await depositors[index]!.getChangeAddress();
        await send(deposit, [depositors[index]!], provider, address);
        counters = counters.map((value, at) => (at === index ? 0 : value));
        walletUtxo = await vaultUtxo(provider, scripts.vaultAddress, scripts.unit);
      }

      // 6. Pay round 0's pot to order[0].
      const pot = INSTALLMENT * BigInt(members.length);
      const tip = await provider.fetchLatestBlock();
      const tipSlot = Number(tip.slot);
      const vault: Vault = { scripts, walletUtxo, state, counters, settingsUtxo: settingsUtxo! };
      const payout = await withDeadline(
        "payout build",
        180_000,
        builder.build(
          payoutParts({
            vault,
            round: 0,
            payeeAddress: aliceAddress,
            pot,
            signers: [members[0]!],
            validFromSlot: tipSlot,
            validUntilSlot: tipSlot + 120,
          }),
          { payer: alice },
        ),
      );
      const payoutHash = await send(payout, [alice], provider, aliceAddress);

      // 5. The vault survived with round 1 and the NFT.
      const after = await vaultUtxo(provider, scripts.vaultAddress, scripts.unit);
      expect(after.input.txHash).toBe(payoutHash);
      expect(payoutHash).toMatch(/^[0-9a-f]{64}$/);

      // 7. A second vault whose round is ten seconds long, so the abort window
      // closes inside this run. Abort must move the state and no value: the fee
      // comes from the payer's own input. The claim after it pays one
      // entitlement with that payer's change output alongside.
      const seed2: UTxO = (await provider.fetchAddressUTxOs(aliceAddress))[0]!;
      const scripts2 = deriveVault(
        {
          members,
          minAda: MIN_ADA,
          seed: { txHash: seed2.input.txHash, outputIndex: seed2.input.outputIndex },
          settings: { policyId: ref.policyId, tokenName: ref.tokenName },
        },
        network,
      );
      const state2 = {
        round: 0,
        order: members,
        installment: INSTALLMENT,
        periodMs: 10_000,
        startMs: await chainTime(provider),
        graceMs: 0,
        status: "Active" as const,
        abortRound: -1,
        claimed: [false, false],
      };
      const published2 = await withDeadline(
        "second publish build",
        180_000,
        builder.build(
          publishScriptsParts({
            address: bobAddress,
            scripts: scripts2,
            members,
            registerAdmin: false,
          }),
          { payer: bob },
        ),
      );
      await send(published2, [alice, bob], provider, bobAddress);
      const refOut2 = (label: string) => {
        const entry = published2.outputs.find((out) => out.label === label);
        if (entry === undefined) throw new Error(`no ${label} output in the second publish tx`);
        return { txHash: published2.txHash, outputIndex: entry.outputIndex };
      };
      const create2 = await withDeadline(
        "second create build",
        180_000,
        builder.build(
          createVaultParts({
            scripts: scripts2,
            seedUtxo: seed2,
            state: state2,
            counters: [-1, -1],
            networkId: 0,
            references: { wallet: refOut2(REF_WALLET), admin: refOut2(REF_ADMIN) },
          }),
          { payer: alice },
        ),
      );
      await send(create2, [alice, bob], provider, aliceAddress);

      let walletUtxo2 = await vaultUtxo(provider, scripts2.vaultAddress, scripts2.unit);
      let counters2 = [-1, -1];
      for (let index = 0; index < members.length; index += 1) {
        const vault2: Vault = {
          scripts: scripts2,
          walletUtxo: walletUtxo2,
          state: state2,
          counters: counters2,
          settingsUtxo: settingsUtxo!,
        };
        const deposit2 = await withDeadline(
          `second vault deposit ${index} build`,
          180_000,
          builder.build(depositParts({ vault: vault2, memberIndex: index, installment: INSTALLMENT }), {
            payer: depositors[index]!,
          }),
        );
        const address = await depositors[index]!.getChangeAddress();
        await send(deposit2, [depositors[index]!], provider, address);
        counters2 = counters2.map((value, at) => (at === index ? 0 : value));
        walletUtxo2 = await vaultUtxo(provider, scripts2.vaultAddress, scripts2.unit);
      }

      // Let the round's window close (period plus the zero grace) before the
      // abort, which S1 allows only after it.
      const windowClosesAt = state2.startMs + state2.periodMs + state2.graceMs;
      for (let attempt = 0; attempt < 45; attempt += 1) {
        if ((await chainTime(provider)) > windowClosesAt + 2_000) break;
        await wait(1_000);
      }
      const abortedVault: Vault = {
        scripts: scripts2,
        walletUtxo: walletUtxo2,
        state: state2,
        counters: counters2,
        settingsUtxo: settingsUtxo!,
      };
      const tip2 = Number((await provider.fetchLatestBlock()).slot);
      const abort = await withDeadline(
        "abort build",
        180_000,
        builder.build(
          abortParts({
            vault: abortedVault,
            round: 0,
            signers: [members[0]!],
            validFromSlot: tip2,
            validUntilSlot: tip2 + 120,
          }),
          { payer: alice },
        ),
      );
      const abortHash = await send(abort, [alice], provider, aliceAddress);
      expect(abortHash).toMatch(/^[0-9a-f]{64}$/);

      // The abort moved no value: the wallet holds exactly what it held, and
      // the fee came out of alice's own input.
      const afterAbort = await vaultUtxo(provider, scripts2.vaultAddress, scripts2.unit);
      const lovelaceOf = (utxo: UTxO) =>
        BigInt(utxo.output.amount.find((asset) => asset.unit === "lovelace")!.quantity);
      expect(lovelaceOf(afterAbort)).toBe(lovelaceOf(walletUtxo2));

      const tip3 = Number((await provider.fetchLatestBlock()).slot);
      const claim = await withDeadline(
        "claim build",
        180_000,
        builder.build(
          claimParts({
            vault: {
              ...abortedVault,
              walletUtxo: afterAbort,
              state: { ...state2, status: "Aborted", abortRound: 0 },
            },
            index: 0,
            memberAddress: aliceAddress,
            entitlement: INSTALLMENT,
            signers: [members[0]!],
            validFromSlot: tip3,
            validUntilSlot: tip3 + 120,
          }),
          { payer: alice },
        ),
      );
      const claimHash = await send(claim, [alice], provider, aliceAddress);
      expect(claimHash).toMatch(/^[0-9a-f]{64}$/);
    },
    900_000,
  );
});
