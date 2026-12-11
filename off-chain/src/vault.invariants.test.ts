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
// Attack table: every attack on the money, what must happen instead, and the
// test that proves it. The on-chain names are `test` blocks in
// on-chain/validators/*.ak, so `aiken check` runs all of them; the off-chain
// rows are steps of this file. Nothing here is described without a test that
// fails when the rule is removed.
//
// | Attack                                        | What must happen                                              | Proving test |
// |-----------------------------------------------|---------------------------------------------------------------|--------------|
// | Deposit twice in the same round               | Refused: the counter for that member is already at this round  | circle_s2 fail_paying_the_same_round_twice |
// | Deposit for a round that has not opened       | Refused: round must equal the circle's current round           | circle_s2 fail_paying_in_advance |
// | Skip a round and deposit into a later one     | Refused: no gap in the counters                                | circle_s2 fail_skipping_a_round |
// | Move another member's counter                 | Refused: only the depositor's own entry changes                 | circle_s2 fail_when_another_members_counter_moves |
// | Deposit after the circle's last round         | Refused: the counter cannot pass the final round               | circle_s2 fail_deposit_after_the_last_round |
// | Pay out before every member has paid          | Refused: all counters must be at the round being paid          | circle_s1 fail_payout_with_a_member_who_has_not_paid |
// | Move a counter during the payout              | Refused: counters in equal counters out                        | circle_s1 fail_payout_that_moves_a_counter |
// | Pay out a round that is not the current one   | Refused: state round must equal the redeemer round             | circle_s1 fail_payout_that_skips_a_round |
// | Pay the wrong member                          | Refused: exactly one output pays order[round]                  | circle_s1 fail_payout_to_the_wrong_member |
// | Pay one lovelace short of the pot             | Refused: wallet debit must equal installment x member count     | circle_s1 fail_payout_one_lovelace_short |
// | Hide a short pot behind a change output       | Refused: the debit is measured on the NFT-bearing input        | circle_s1 fail_payout_with_a_change_output_but_a_short_pot |
// | Route a stray UTxO at the wallet to a member  | Refused: inputs outside the wallet bound what may leave        | circle_s1 fail_payout_that_routes_a_stray_utxo_to_a_member |
// | Pay out before the window opens               | Refused: validity lower bound is inside the round window       | circle_s1 fail_payout_before_the_window_opens |
// | Pay out after the window closes               | Refused: upper bound is inside the round window                | circle_s1 fail_payout_after_the_window_closes |
// | Widen the validity range past one period      | Refused: range width is capped at one period                   | circle_s1 fail_payout_range_wider_than_a_period |
// | Pay out a round that was aborted              | Refused: status must be Active                                 | circle_s1 fail_payout_after_an_abort |
// | Take value out of the wallet without paying   | Refused: no output may leave the wallet except the pot          | circle_s1 fail_payout_with_a_native_asset_leaving |
// | Add a native asset on the way through         | Refused: native assets in equal native assets out               | circle_s2 fail_with_a_native_asset_added |
// | Close with one member missing                 | Refused: every member must sign                               | circle_s3 fail_close_with_one_member_missing |
// | Close and pay a non-member                    | Refused: payees are the member set in the datum                | circle_s3 fail_close_pays_a_non_member |
// | Close without burning the NFT                 | Refused: the wallet token is burned exactly once               | circle_s3 fail_close_without_the_burn |
// | Close and clip a share to the reserve         | Refused: a share below min-ADA is not payable                  | circle_s3 fail_close_clips_a_share_to_the_reserve |
// | Close with the surplus sent to one member     | Refused: the surplus cannot go to a member                     | circle_s3 fail_close_sends_the_surplus_to_another_member |
// | Close the wallet without the admin script     | Refused: Close is an S3 withdrawal                              | wallet fail_close_without_the_admin |
// | Change the threshold below the datum's        | Refused: the spend needs the configured M signatures           | wallet fail_spend_below_the_threshold |
// | Spend with the spender script silent          | Refused: the spender must run in the same transaction          | wallet fail_spend_when_the_spender_did_not_run |
// | Sign a vault spend without every member       | Refused: M-of-N signature check on the vault credential        | circle_s2 fail_without_the_members_signature |
// | Sign a vault spend as a non-member            | Refused: only key hashes in the member set count               | circle_s2 fail_with_a_non_member_signing |
// | Publish a vault with another member set       | Refused: order must be exactly the member set                  | circle_s1 fail_publish_with_an_order_that_is_not_the_member_set |
// | Create a vault below its min-ADA reserve      | Refused: first output must carry the measured minimum          | circle_s1 fail_publish_with_a_first_output_below_min_ada |
// | Claim twice, or claim while still Active      | Refused: claimed flags and Aborted status are checked          | circle_s1 fail_claim_twice, fail_claim_while_the_circle_is_active |
// | Claim below min-ADA or the wrong amount       | Refused: entitlement is exact and must clear min-ADA           | circle_s1 fail_claim_below_min_ada, fail_claim_with_the_wrong_amount |
// | Abort while the round can still be paid       | Refused: abort opens only after the window closes              | circle_s1 fail_abort_before_the_window_closes |
//
// The off-chain side of this file proves the same rules end to end on a
// devnet, where a refusal is a failed build or a failed evaluation and only
// the legal steps cost a confirmed transaction.
//
// Limits worth knowing before you judge the guarantees:
// - The round window is part of the datum: 1 hour plus a 1 hour grace in the
//   published instances. A round that nobody pays in time can only be aborted,
//   never paid late.
// - A claim pays at most the member's entitlement and needs the share to clear
//   min-ADA. A share that would fall below it is not payable, which is why
//   Close refuses rather than clipping.
// - Nothing here protects a member from losing their own key, and nothing
//   protects the circle from members who simply stop paying: that is what the
//   abort and claim path is for.
// ---------------------------------------------------------------------------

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
      expect(lovelaceOf(walletUtxo)).toBe(MIN_ADA + INSTALLMENT);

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
      expect(lovelaceOf(walletUtxo)).toBe(MIN_ADA + 3n * INSTALLMENT);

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
      expect(lovelaceOf(walletUtxo)).toBe(MIN_ADA + 3n * INSTALLMENT);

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
      expect(lovelaceOf(walletUtxo)).toBe(MIN_ADA + 4n * INSTALLMENT);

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
      expect(lovelaceOf(walletUtxo)).toBe(MIN_ADA + 2n * INSTALLMENT);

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
