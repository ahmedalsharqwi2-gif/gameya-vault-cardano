// Gameya Vault: transaction parts for the six circle actions.
//
// The wallet actions use the library's encoders and transaction parts,
// because the library knows what its validators expect. The three circle
// actions (payout, abort, claim) are hand-built: they need S1 invoked as a
// withdraw-0 with an argument-carrying redeemer, and `walletSpendParts` invokes
// spender scripts with a fixed unit redeemer, which S1 cannot decode.

import type { Asset, Data, OutRef, PartEntry, PlutusScript, UTxO } from "@meshsdk/core";
import {
  certificate,
  guard,
  mConStr0,
  mint,
  output,
  referenceInput,
  resolveScriptHash,
  serializeRewardAddress,
  spend,
  validity,
  withdrawal,
} from "@meshsdk/core";
import {
  deregisterWithdrawalScript,
  walletBurnRedeemer,
  walletCloseRedeemer,
  walletDepositParts,
  walletDatumToData,
  walletMintRedeemer,
  walletSpendRedeemer,
} from "@contracts-library/meshjs";

import {
  adminRedeemer,
  circleRedeemer,
  depositRedeemer,
  walletDatum,
  type CircleState,
  type PlutusData,
} from "./vault-datum.js";
import { LANGUAGE_VERSION, VAULT_TOKEN_NAME, type VaultScripts } from "./vault.js";

const LOVELACE = "lovelace";
/** The library's label for the wallet output it writes on create and deposit. */
const WALLET_OUTPUT = "wallet";
/** Labels of the two reference-script outputs `publishScriptsParts` writes. */
export const REF_WALLET = "ref-wallet";
export const REF_ADMIN = "ref-admin";

/**
 * Publish the wallet script and S3 as reference scripts, so the create
 * transaction can invoke them without carrying their bytes. Four attached
 * scripts came to 18,466 bytes, over the 16,384 limit; the two registrations in
 * the create tx must stay attached, so the other two are moved here.
 */
export function publishScriptsParts(p: {
  address: string;
  scripts: VaultScripts;
  members: string[];
  /**
   * Register S3's stake credential. S3 is parameterized by the member list and
   * the min-ADA figure only, so a second vault in the same run derives the same
   * S3 hash and its credential is already registered: pass false then, or the
   * ledger refuses the duplicate registration.
   */
  registerAdmin?: boolean;
}): PartEntry[] {
  // No lovelace: a reference-script output costs about 24 ADA for a 5 KB
  // script, so the builder fills the minimum the output needs.
  const value: Asset[] = [];
  return [
    // S3 runs as a withdraw-0, so its stake credential must exist before the
    // create transaction withdraws from it; Conway's registration certificate
    // runs its `publish` handler, which requires every member's signature.
    p.members.map((keyHash) => guard.pubKey({ keyHash })),
    ...(p.registerAdmin === false
      ? []
      : [
          certificate.stakeRegistration({
            stake: { type: "SCRIPT" as const, value: p.scripts.s3Hash },
            witness: { plutus: s3Script(p.scripts), redeemer: { data: mConStr0([]) } },
          }),
        ]),
    output({
      label: REF_WALLET,
      address: p.address,
      value,
      scriptRef: plutus(p.scripts.walletScript),
    }),
    output({ label: REF_ADMIN, address: p.address, value, scriptRef: plutus(p.scripts.s3Script) }),
  ];
}

/** A vault as it exists on chain: the scripts, the wallet UTxO and its state. */
export type Vault = {
  scripts: VaultScripts;
  walletUtxo: UTxO;
  state: CircleState;
  counters: number[];
  /** The Settings UTxO holding the M-of-N config the wallet reads. */
  settingsUtxo: UTxO;
};

const plutus = (code: string): PlutusScript => ({ code, version: "V3" });
const walletScript = (scripts: VaultScripts): PlutusScript => plutus(scripts.walletScript);
const s1Script = (scripts: VaultScripts): PlutusScript => plutus(scripts.s1Script);
const s2Script = (scripts: VaultScripts): PlutusScript => plutus(scripts.s2Script);
const s3Script = (scripts: VaultScripts): PlutusScript => plutus(scripts.s3Script);

const continuationDatum = (vault: Vault, state: CircleState, counters: number[]): Data =>
  walletDatumToData(
    walletDatum({
      s1Hash: vault.scripts.s1Hash,
      state,
      s2Hash: vault.scripts.s2Hash,
      counters,
    }),
  );

/**
 * Create the vault: mint the NFT, write the first datum. S3 authorizes the mint
 * as the wallet's admin, so it is invoked as a withdraw-0 with an
 * `UpdatePermissions` redeemer (every member must sign).
 */
export function createVaultParts(p: {
  scripts: VaultScripts;
  seedUtxo: UTxO;
  state: CircleState;
  counters: number[];
  networkId: 0 | 1;
  /** Where the wallet script and S3 live as reference scripts. */
  references: { wallet: OutRef; admin: OutRef };
  /**
   * Lovelace to put in the vault output. Omitted, the builder fills the ledger
   * minimum for the output's shape, which is the right amount for a deployment
   * that measures its own minimum. Pass it when the create must carry exactly
   * the S1 min-ADA parameter, which the creation rule compares against.
   */
  lovelace?: bigint;
}): PartEntry[] {
  const policyId = resolveScriptHash(p.scripts.walletScript, "V3");
  const stake = (hash: string) => ({ type: "SCRIPT" as const, value: hash });
  return [
    // S3 checks every member's signature before it reads anything (spec 24.1).
    p.state.order.map((keyHash) => guard.pubKey({ keyHash })),
    withdrawal.plutus({
      script: { reference: p.references.admin, scriptHash: p.scripts.s3Hash, version: "V3" },
      rewardAddress: serializeRewardAddress(p.scripts.s3Hash, true, p.networkId),
      redeemer: { data: adminRedeemer.updatePermissions(0) as unknown as Data },
      amount: 0n,
    }),
    certificate.stakeRegistration({
      stake: stake(p.scripts.s1Hash),
      witness: { plutus: s1Script(p.scripts), redeemer: { data: mConStr0([]) } },
    }),
    certificate.stakeRegistration({
      stake: stake(p.scripts.s2Hash),
      witness: { plutus: s2Script(p.scripts), redeemer: { data: mConStr0([]) } },
    }),
    mint.plutus({
      script: { reference: p.references.wallet, scriptHash: policyId, version: "V3" },
      policyId,
      redeemer: { data: (tx) => walletMintRedeemer(tx.output(WALLET_OUTPUT)) },
      assets: { [VAULT_TOKEN_NAME]: 1n },
    }),
    spend.pubKey({ utxo: p.seedUtxo }),
    output({
      label: WALLET_OUTPUT,
      address: p.scripts.vaultAddress,
      value: {
        ...(p.lovelace === undefined ? {} : { lovelace: p.lovelace }),
        [policyId + VAULT_TOKEN_NAME]: 1n,
      },
      datum: {
        type: "inline",
        data: walletDatumToData(
          walletDatum({
            s1Hash: p.scripts.s1Hash,
            state: p.state,
            s2Hash: p.scripts.s2Hash,
            counters: p.counters,
          }),
        ),
      },
    }),
  ];
}

/**
 * The library invokes a depositor script with a unit redeemer, but S2 decodes
 * `Deposit { index, round }`. Its withdrawal is dropped here and rebuilt with
 * the redeemer S2 expects.
 */
function withoutWithdrawal(entries: PartEntry[], scriptHash: string): PartEntry[] {
  const walk = (entry: PartEntry): PartEntry => {
    if (Array.isArray(entry)) return entry.map(walk).filter(Boolean) as unknown as PartEntry;
    const part = entry as unknown as {
      kind?: string;
      witness?: { script?: { scriptHash?: string; code?: string; version?: string } };
    };
    const script = part?.witness?.script;
    const hash =
      script?.scriptHash ??
      (script?.code !== undefined
        ? resolveScriptHash(script.code, (script.version ?? "V3") as never)
        : undefined);
    return part?.kind === "withdrawal" && hash === scriptHash ? (false as unknown as PartEntry) : entry;
  };
  return entries.map(walk).filter(Boolean) as PartEntry[];
}

/** One member's instalment. S2 checks the amount and advances its own counter. */
export function depositParts(p: {
  vault: Vault;
  memberIndex: number;
  installment: bigint;
}): PartEntry[] {
  const next = [...p.vault.counters];
  next[p.memberIndex] = p.vault.state.round;
  return [
    // S2 requires the depositor's own signature.
    guard.pubKey({ keyHash: p.vault.state.order[p.memberIndex]! }),
    ...withoutWithdrawal(
      walletDepositParts({
    script: walletScript(p.vault.scripts),
    walletUtxo: p.vault.walletUtxo,
    datum: walletDatum({
      s1Hash: p.vault.scripts.s1Hash,
      state: p.vault.state,
      s2Hash: p.vault.scripts.s2Hash,
      counters: next,
    }),
        deposit: [{ unit: LOVELACE, quantity: p.installment.toString() } as Asset],
        depositorScripts: [s2Script(p.vault.scripts)],
      }),
      p.vault.scripts.s2Hash,
    ),
    withdrawal.plutus({
      script: s2Script(p.vault.scripts),
      redeemer: { data: depositRedeemer(p.memberIndex, p.vault.state.round) as unknown as Data },
      amount: 0n,
    }),
  ];
}

/**
 * The spend shape the three circle actions share: the wallet input, the
 * Settings reference input, the M-of-N signers, S1 invoked with its redeemer,
 * and the wallet continuation carrying the new state.
 */
function circleSpendParts(p: {
  vault: Vault;
  redeemer: Data;
  signers: string[];
  payout: { address: string; lovelace: bigint } | null;
  nextState: CircleState;
  nextCounters: number[];
  /**
   * S1 checks the round's window against the transaction's validity range. The
   * bounds are slot numbers, not POSIX times: a time is converted to a slot with
   * the builder's network slot config, which does not match a local devnet, and
   * the ledger would then reject the transaction as outside its own validity
   * interval. A slot is the same slot everywhere.
   */
  validFromSlot: number;
  validUntilSlot: number;
}): PartEntry[] {
  const input = p.vault.walletUtxo.output.amount;
  const inputLovelace = BigInt(
    input.find((asset) => asset.unit === LOVELACE)?.quantity ?? "0",
  );
  const payoutLovelace = p.payout?.lovelace ?? 0n;
  const parts: PartEntry[] = [
    p.signers.map((keyHash) => guard.pubKey({ keyHash })),
    withdrawal.plutus({
      script: s1Script(p.vault.scripts),
      redeemer: { data: p.redeemer },
      amount: 0n,
    }),
    spend.plutus({
      utxo: p.vault.walletUtxo,
      script: walletScript(p.vault.scripts),
      redeemer: { data: walletSpendRedeemer() },
    }),
    referenceInput({ utxo: p.vault.settingsUtxo }),
    // The slot form of the validity part: `validity({ from, until })` takes
    // POSIX times and converts them with the builder's network slot config.
    {
      kind: "validity",
      invalidBefore: String(p.validFromSlot),
      invalidHereafter: String(p.validUntilSlot),
    } as unknown as PartEntry,
  ];
  if (p.payout !== null) {
    parts.push(
      output({
        address: p.payout.address,
        value: [{ unit: LOVELACE, quantity: p.payout.lovelace.toString() } as Asset],
      }),
    );
  }
  // The wallet keeps everything that was not paid out: every native asset it
  // held, the NFT included, and its lovelace minus the payout. S1 requires the
  // native assets in and out to be identical, so copying the NFT alone would
  // drop any other asset the wallet holds.
  const continuationValue: Asset[] = input.map((asset) =>
    asset.unit === LOVELACE
      ? ({ unit: LOVELACE, quantity: (inputLovelace - payoutLovelace).toString() } as Asset)
      : ({ unit: asset.unit, quantity: asset.quantity } as Asset),
  );
  parts.push(
    output({
      address: p.vault.walletUtxo.output.address,
      value: continuationValue,
      datum: { type: "inline", data: continuationDatum(p.vault, p.nextState, p.nextCounters) },
    }),
  );
  return parts;
}

/** Round `r`'s pot to `order[r]`; the state advances to round r + 1. */
export function payoutParts(p: {
  vault: Vault;
  round: number;
  payeeAddress: string;
  pot: bigint;
  signers: string[];
  validFromSlot: number;
  validUntilSlot: number;
}): PartEntry[] {
  return circleSpendParts({
    vault: p.vault,
    redeemer: circleRedeemer.payout(p.round) as unknown as Data,
    signers: p.signers,
    payout: { address: p.payeeAddress, lovelace: p.pot },
    nextState: { ...p.vault.state, round: p.round + 1 },
    nextCounters: p.vault.counters,
    validFromSlot: p.validFromSlot,
    validUntilSlot: p.validUntilSlot,
  });
}

/** Abort the current round: no output to anyone, the state records the round. */
export function abortParts(p: {
  vault: Vault;
  round: number;
  signers: string[];
  validFromSlot: number;
  validUntilSlot: number;
}): PartEntry[] {
  return circleSpendParts({
    vault: p.vault,
    redeemer: circleRedeemer.abort(p.round) as unknown as Data,
    signers: p.signers,
    payout: null,
    nextState: { ...p.vault.state, status: "Aborted", abortRound: p.round },
    nextCounters: p.vault.counters,
    validFromSlot: p.validFromSlot,
    validUntilSlot: p.validUntilSlot,
  });
}

/** One member's claim after an abort: its entitlement, and its flag set. */
export function claimParts(p: {
  vault: Vault;
  index: number;
  memberAddress: string;
  entitlement: bigint;
  signers: string[];
  validFromSlot: number;
  validUntilSlot: number;
}): PartEntry[] {
  const claimed = [...p.vault.state.claimed];
  claimed[p.index] = true;
  return circleSpendParts({
    vault: p.vault,
    redeemer: circleRedeemer.claim(p.index) as unknown as Data,
    signers: p.signers,
    payout: { address: p.memberAddress, lovelace: p.entitlement },
    nextState: { ...p.vault.state, claimed },
    nextCounters: p.vault.counters,
    validFromSlot: p.validFromSlot,
    validUntilSlot: p.validUntilSlot,
  });
}

/**
 * Close the vault: S3 authorizes as the admin and enforces the 18.2 sweep, the
 * NFT is burned, and the wallet UTxO goes away. The outputs are the caller's:
 * one per member whose share reaches min-ADA, and `order[0]`'s output with the
 * reserve and the merged shares.
 */
export function closeVaultParts(p: {
  vault: Vault;
  outputs: { address: string; lovelace: bigint }[];
  references?: { wallet: OutRef; admin: OutRef };
}): PartEntry[] {
  const scripts = p.vault.scripts;
  const wallet = p.references
    ? { reference: p.references.wallet, scriptHash: scripts.policyId, version: LANGUAGE_VERSION }
    : walletScript(scripts);
  const admin = p.references
    ? { reference: p.references.admin, scriptHash: scripts.s3Hash, version: LANGUAGE_VERSION }
    : s3Script(scripts);
  return [
    // S3 needs required signers, not merely witnesses. Its redeemer names the
    // wallet input in final ledger order, after fee input selection.
    p.vault.state.order.map((keyHash) => guard.pubKey({ keyHash })),
    withdrawal.plutus({
      script: admin,
      amount: 0n,
      redeemer: { data: (tx) => adminRedeemer.close(tx.input(p.vault.walletUtxo)) as unknown as Data },
    }),
    [s1Script(scripts), s2Script(scripts)].map(deregisterWithdrawalScript),
    spend.plutus({ utxo: p.vault.walletUtxo, script: wallet, redeemer: { data: walletCloseRedeemer() } }),
    mint.plutus({ script: wallet, policyId: scripts.policyId, redeemer: { data: walletBurnRedeemer() }, assets: { [VAULT_TOKEN_NAME]: -1n } }),
    p.outputs.map((out) => output({ address: out.address, value: { [LOVELACE]: out.lovelace } })),
  ];
}
