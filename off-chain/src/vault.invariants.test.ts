// State-machine invariants on a live Yaci devnet.
//
// The main integration file walks the happy paths. This one walks the
// orderings a state machine can get wrong: a payout before every member has
// paid, a second deposit in the same round, a claim while the circle is still
// active, an abort before the window closes, a late deposit after an abort, a
// claim for more than the entitlement, a second claim, and a Close afterwards.
//
// Refusals are cheap: the build or the evaluation fails, so nothing is
// submitted. Only the accepted steps cost a confirmed transaction.
//
// Gated on VAULT_E2E=1 AND a live devnet (INDEXER_URL), like the other
// integration files.
//
// ---------------------------------------------------------------------------
// The attack table lives in README.md under "Limits and threat model": one row
// per attack, and every row names a `test fail_*` case in on-chain/validators/
// that `aiken check` runs on this same tree. This file is the other half: the
// same orderings walked on a live devnet, where a refusal is a failed build or
// a failed evaluation and only the legal steps cost a confirmed transaction.

import { existsSync } from "node:fs";

import { config as loadDotenv } from "dotenv";
import {
  deserializeAddress,
  MeshWallet,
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
  closeVaultParts,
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
// The vault output is filled with the ledger minimum for a three-member datum,
// 1,973,980 at 4,310 lovelace per byte, and S1's creation rule requires the
// output to cover this parameter. So the parameter has to sit at or below that
// figure; the real deployments measure their own minimum and pass it here.
const MIN_ADA = 1_900_000n;
// The vault is created holding its reserve plus one round's pot, so that a
// payout attempted before the deposits is affordable to build and it is S1, not
// the builder, that refuses it. The reserve stays MIN_ADA.
const START = MIN_ADA + 3n * 5n * ADA;
const INSTALLMENT = 5n * ADA;
const PERIOD_MS = 10_000;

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
  label: string,
): Promise<string> {
  await built.sign({ signers: wallets });
  await withDeadline(`${label} submit`, 120_000, built.submit());
  await waitForTx(provider, built.txHash, address);
  console.log("CONFIRMED", label, built.txHash, "fee", String(built.fee));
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

const lovelaceOf = (utxo: UTxO) =>
  BigInt(utxo.output.amount.find((asset) => asset.unit === "lovelace")!.quantity);

(canRun ? describe : describe.skip)("Gameya Vault state-machine invariants", () => {
  it(
    "refuses every illegal ordering and keeps the legal ones solvent",
    async () => {
      const provider = new YaciProvider(indexerUrl, adminUrl);
      const network = "preprod" as const;
      const builder = new TxBuilder({ network, provider });

      const alice = await newWallet(provider, ["10", "10000", "10000"]);
      const bob = await newWallet(provider, ["10", "10000", "10000"]);
      const carol = await newWallet(provider, ["10", "10000", "10000"]);
      const aliceAddress = await alice.getChangeAddress();
      const bobAddress = await bob.getChangeAddress();
      const carolAddress = await carol.getChangeAddress();
      const members = [aliceAddress, bobAddress, carolAddress].map(
        (address) => deserializeAddress(address).pubKeyHash,
      );

      // A 2-of-3 Settings instance: the vault's own M-of-N floor, below S3's
      // N-of-N signature requirement.
      const launched = await launchWalletSettings({
        provider,
        wallet: alice,
        network,
        members,
        threshold: 2,
        minUtxoLovelace: 2_000_000n,
      });
      await send(launched.built, [alice], provider, aliceAddress, "settings");
      const ref = walletSettingsRefFor(launched.deployment, 0);
      const settingsUtxo = await findSettingsUtxo(provider, ref);
      expect(settingsUtxo).toBeDefined();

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
      const published = await withDeadline(
        "publish build",
        180_000,
        builder.build(
          publishScriptsParts({ address: aliceAddress, scripts, members, registerAdmin: true }),
          { payer: alice },
        ),
      );
      await send(published, [alice, bob, carol], provider, aliceAddress, "publish");
      const refOut = (label: string) => {
        const entry = published.outputs.find((out) => out.label === label);
        if (entry === undefined) throw new Error(`no ${label} output in the publish tx`);
        return { txHash: published.txHash, outputIndex: entry.outputIndex };
      };

      const state = {
        round: 0,
        order: members,
        installment: INSTALLMENT,
        periodMs: PERIOD_MS,
        startMs: await chainTime(provider),
        graceMs: 0,
        status: "Active" as const,
        abortRound: -1,
        claimed: [false, false, false],
      };
      const create = await withDeadline(
        "create build",
        180_000,
        builder.build(
          createVaultParts({
            scripts,
            seedUtxo: seed,
            state,
            counters: [-1, -1, -1],
            networkId: 0,
            references: { wallet: refOut(REF_WALLET), admin: refOut(REF_ADMIN) },
            lovelace: START,
          }),
          { payer: alice },
        ),
      );
      await send(create, [alice, bob, carol], provider, aliceAddress, "create");

      // The vault was created at exactly the configured minimum, so the Close
      // reserve is covered by construction.
      let walletUtxo = await vaultUtxo(provider, scripts.vaultAddress, scripts.unit);
      expect(lovelaceOf(walletUtxo)).toBeGreaterThanOrEqual(MIN_ADA);

      let counters = [-1, -1, -1];
      const vaultNow = (): Vault => ({
        scripts,
        walletUtxo,
        state,
        counters,
        settingsUtxo: settingsUtxo!,
      });
      const tip = async () => Number((await provider.fetchLatestBlock()).slot);
      const pot = INSTALLMENT * 3n;

      // 1. No payout before a single deposit.
      await expect(
        builder.build(
          payoutParts({
            vault: vaultNow(),
            round: 0,
            payeeAddress: aliceAddress,
            pot,
            signers: [members[0]!, members[1]!],
            validFromSlot: await tip(),
            validUntilSlot: (await tip()) + 120,
          }),
          { payer: alice },
        ),
      ).rejects.toThrow();

      // 2. A claim and an abort while the circle is active are both refused.
      await expect(
        builder.build(
          claimParts({
            vault: vaultNow(),
            index: 0,
            memberAddress: aliceAddress,
            entitlement: INSTALLMENT,
            signers: [members[0]!, members[1]!],
            validFromSlot: await tip(),
            validUntilSlot: (await tip()) + 120,
          }),
          { payer: alice },
        ),
      ).rejects.toThrow();
      await expect(
        builder.build(
          abortParts({
            vault: vaultNow(),
            round: 0,
            signers: [members[0]!, members[1]!],
            validFromSlot: await tip(),
            validUntilSlot: (await tip()) + 120,
          }),
          { payer: alice },
        ),
      ).rejects.toThrow();

      // 3. Alice deposits, and a second deposit in the same round is refused.
      const deposit0 = await withDeadline(
        "deposit 0 build",
        180_000,
        builder.build(depositParts({ vault: vaultNow(), memberIndex: 0, installment: INSTALLMENT }), {
          payer: alice,
        }),
      );
      await send(deposit0, [alice], provider, aliceAddress, "deposit-0");
      counters = [0, -1, -1];
      walletUtxo = await vaultUtxo(provider, scripts.vaultAddress, scripts.unit);
      expect(lovelaceOf(walletUtxo)).toBe(START + INSTALLMENT);

      await expect(
        builder.build(depositParts({ vault: vaultNow(), memberIndex: 0, installment: INSTALLMENT }), {
          payer: alice,
        }),
      ).rejects.toThrow();

      // 4. A payout with two of three members paid is refused.
      await expect(
        builder.build(
          payoutParts({
            vault: vaultNow(),
            round: 0,
            payeeAddress: aliceAddress,
            pot,
            signers: [members[0]!, members[1]!],
            validFromSlot: await tip(),
            validUntilSlot: (await tip()) + 120,
          }),
          { payer: alice },
        ),
      ).rejects.toThrow();

      // 5. Bob and Carol deposit.
      for (const index of [1, 2]) {
        const depositor = index === 1 ? bob : carol;
        const address = index === 1 ? bobAddress : carolAddress;
        const deposit = await withDeadline(
          `deposit ${index} build`,
          180_000,
          builder.build(
            depositParts({ vault: vaultNow(), memberIndex: index, installment: INSTALLMENT }),
            { payer: depositor },
          ),
        );
        await send(deposit, [depositor], provider, address, `deposit-${index}`);
        counters = counters.map((value, at) => (at === index ? 0 : value));
        walletUtxo = await vaultUtxo(provider, scripts.vaultAddress, scripts.unit);
      }
      expect(lovelaceOf(walletUtxo)).toBe(START + 3n * INSTALLMENT);

      // 6. Let the round's window close, then abort with the 2-of-3 floor.
      const closesAt = state.startMs + PERIOD_MS + state.graceMs;
      for (let attempt = 0; attempt < 60; attempt += 1) {
        if ((await chainTime(provider)) > closesAt + 2000) break;
        await wait(1000);
      }
      const abort = await withDeadline(
        "abort build",
        180_000,
        builder.build(
          abortParts({
            vault: vaultNow(),
            round: 0,
            signers: [members[0]!, members[1]!],
            validFromSlot: await tip(),
            validUntilSlot: (await tip()) + 300,
          }),
          { payer: alice },
        ),
      );
      await send(abort, [alice, bob], provider, aliceAddress, "abort");
      const abortedState = { ...state, status: "Aborted" as const, abortRound: 0 };
      walletUtxo = await vaultUtxo(provider, scripts.vaultAddress, scripts.unit);
      expect(lovelaceOf(walletUtxo)).toBe(START + 3n * INSTALLMENT);

      // 7. A deposit after the abort is accepted and raises that member's
      // entitlement, which is the solvency rule of 19.4.
      const late = await withDeadline(
        "late deposit build",
        180_000,
        builder.build(
          depositParts({
            vault: { scripts, walletUtxo, state: abortedState, counters, settingsUtxo: settingsUtxo! },
            memberIndex: 0,
            installment: INSTALLMENT,
          }),
          { payer: alice },
        ),
      );
      await send(late, [alice], provider, aliceAddress, "late-deposit");
      counters = [1, 0, 0];
      walletUtxo = await vaultUtxo(provider, scripts.vaultAddress, scripts.unit);
      expect(lovelaceOf(walletUtxo)).toBe(START + 4n * INSTALLMENT);

      const abortedVault = (): Vault => ({
        scripts,
        walletUtxo,
        state: abortedState,
        counters,
        settingsUtxo: settingsUtxo!,
      });

      // 8. Alice's entitlement is now two installments: a claim for one is
      // refused, and a claim for the right amount is accepted.
      await expect(
        builder.build(
          claimParts({
            vault: abortedVault(),
            index: 0,
            memberAddress: aliceAddress,
            entitlement: INSTALLMENT,
            signers: [members[0]!, members[1]!],
            validFromSlot: await tip(),
            validUntilSlot: (await tip()) + 300,
          }),
          { payer: alice },
        ),
      ).rejects.toThrow();

      const claim = await withDeadline(
        "claim build",
        180_000,
        builder.build(
          claimParts({
            vault: abortedVault(),
            index: 0,
            memberAddress: aliceAddress,
            entitlement: 2n * INSTALLMENT,
            signers: [members[0]!, members[1]!],
            validFromSlot: await tip(),
            validUntilSlot: (await tip()) + 300,
          }),
          { payer: alice },
        ),
      );
      await send(claim, [alice, bob], provider, aliceAddress, "claim-0");
      const claimedState = { ...abortedState, claimed: [true, false, false] };
      walletUtxo = await vaultUtxo(provider, scripts.vaultAddress, scripts.unit);
      expect(lovelaceOf(walletUtxo)).toBe(START + 2n * INSTALLMENT);

      // 9. A second claim by the same member is refused.
      await expect(
        builder.build(
          claimParts({
            vault: { scripts, walletUtxo, state: claimedState, counters, settingsUtxo: settingsUtxo! },
            index: 0,
            memberAddress: aliceAddress,
            entitlement: 2n * INSTALLMENT,
            signers: [members[0]!, members[1]!],
            validFromSlot: await tip(),
            validUntilSlot: (await tip()) + 300,
          }),
          { payer: alice },
        ),
      ).rejects.toThrow();

      // 10. Close pays the two members who have not claimed exactly their
      // remaining share. The payer's own change output is the one order[0]
      // keeps, so the transaction must not name a second output to it.
      const left = lovelaceOf(walletUtxo) - MIN_ADA;
      const share = left / 2n; // two equal remaining entitlements
      const close = await withDeadline(
        "close build",
        180_000,
        builder.build(
          closeVaultParts({
            vault: {
              scripts,
              walletUtxo,
              state: claimedState,
              counters,
              settingsUtxo: settingsUtxo!,
            },
            references: { wallet: refOut(REF_WALLET), admin: refOut(REF_ADMIN) },
            outputs: [
              { address: bobAddress, lovelace: share },
              { address: carolAddress, lovelace: share },
            ],
          }),
          { payer: alice },
        ),
      );
      await send(close, [alice, bob, carol], provider, aliceAddress, "close");

      const closeOutputs = await provider.fetchUTxOs(close);
      const paidTo = (address: string) =>
        closeOutputs
          .filter((utxo) => utxo.output.address === address)
          .map((utxo) =>
            utxo.output.amount.find((asset) => asset.unit === "lovelace")?.quantity,
          );
      expect(paidTo(bobAddress)).toEqual([String(share)]);
      expect(paidTo(carolAddress)).toEqual([String(share)]);
      // order[0] keeps the reserve plus the stake refunds less the fee, and it
      // is the only output left, so nothing is stranded.
      expect(paidTo(aliceAddress)).toHaveLength(1);
      expect(BigInt(paidTo(aliceAddress)[0]!)).toBeGreaterThanOrEqual(MIN_ADA);
      expect(closeOutputs.some((utxo) =>
        utxo.output.amount.some((asset) => asset.unit === scripts.unit),
      )).toBe(false);
    },
    900_000,
  );
});
