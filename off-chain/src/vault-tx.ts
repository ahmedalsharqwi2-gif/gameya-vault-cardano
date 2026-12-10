// Gameya Vault: transaction parts for the six circle actions.
//
// The wallet actions (create, deposit, close) use the library's own parts,
// because the library knows what its validators expect. The three circle
// actions (payout, abort, claim) are hand-built: they need S1 invoked as a
// withdraw-0 with an argument-carrying redeemer, and `walletSpendParts` invokes
// spender scripts with a fixed unit redeemer, which S1 cannot decode.

import type { Asset, Data, PartEntry, PlutusScript, UTxO } from "@meshsdk/core";
import { guard, output, referenceInput, spend, validity, withdrawal } from "@meshsdk/core";
import {
  walletCloseParts,
  walletDepositParts,
  walletDatumToData,
  walletMintParts,
  walletSpendRedeemer,
} from "@contracts-library/meshjs";

import { adminRedeemer, circleRedeemer, walletDatum, type CircleState } from "./vault-datum.js";
import { VAULT_TOKEN_NAME, type VaultScripts } from "./vault.js";

const LOVELACE = "lovelace";
/** The library's label for the wallet output it writes on create and deposit. */
const WALLET_OUTPUT = "wallet";

/**
 * Leave the wallet output's coin out, so the builder fills the minimum the
 * output needs. The library funds it at a flat 1.5 ADA, which is under the
 * chain's min-coin once the datum carries two members: the builder refused it
 * at 1,827,440 lovelace.
 */
function withMinCoinWalletOutput(entries: PartEntry[]): PartEntry[] {
  const walk = (entry: PartEntry): PartEntry => {
    if (Array.isArray(entry)) return entry.map(walk) as unknown as PartEntry;
    const part = entry as unknown as {
      kind?: string;
      label?: string;
      output?: { amount?: Record<string, unknown> };
    };
    if (part?.kind !== "output" || part.label !== WALLET_OUTPUT || part.output?.amount === undefined) {
      return entry;
    }
    const { coin: _coin, ...amount } = part.output.amount;
    return { ...part, output: { ...part.output, amount } } as unknown as PartEntry;
  };
  return entries.map(walk);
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

const adminCredential = (scripts: VaultScripts) => ({
  kind: "script" as const,
  hash: scripts.s3Hash,
});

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
}): PartEntry[] {
  return withMinCoinWalletOutput(
    walletMintParts({
      script: walletScript(p.scripts),
      walletTokenName: VAULT_TOKEN_NAME,
      seedUtxo: p.seedUtxo,
      datum: walletDatum({
        s1Hash: p.scripts.s1Hash,
        state: p.state,
        s2Hash: p.scripts.s2Hash,
        counters: p.counters,
      }),
      admin: adminCredential(p.scripts),
      authorizer: {
        scriptCbor: p.scripts.s3Script,
        redeemer: adminRedeemer.updatePermissions(0) as unknown as Data,
      },
      registerScripts: [s1Script(p.scripts), s2Script(p.scripts)],
      networkId: p.networkId,
    }),
  );
}

/** One member's instalment. S2 checks the amount and advances its own counter. */
export function depositParts(p: {
  vault: Vault;
  memberIndex: number;
  installment: bigint;
}): PartEntry[] {
  const next = [...p.vault.counters];
  next[p.memberIndex] = p.vault.state.round;
  return walletDepositParts({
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
  });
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
  /** S1 checks the round's window against the transaction's validity range. */
  validFrom: number;
  validUntil: number;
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
    validity({ from: p.validFrom, until: p.validUntil }),
  ];
  if (p.payout !== null) {
    parts.push(
      output({
        address: p.payout.address,
        value: [{ unit: LOVELACE, quantity: p.payout.lovelace.toString() } as Asset],
      }),
    );
  }
  // The wallet keeps the NFT and everything that was not paid out.
  parts.push(
    output({
      address: p.vault.walletUtxo.output.address,
      value: [
        { unit: LOVELACE, quantity: (inputLovelace - payoutLovelace).toString() } as Asset,
        { unit: p.vault.scripts.unit, quantity: "1" } as Asset,
      ],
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
  validFrom: number;
  validUntil: number;
}): PartEntry[] {
  return circleSpendParts({
    vault: p.vault,
    redeemer: circleRedeemer.payout(p.round) as unknown as Data,
    signers: p.signers,
    payout: { address: p.payeeAddress, lovelace: p.pot },
    nextState: { ...p.vault.state, round: p.round + 1 },
    nextCounters: p.vault.counters,
    validFrom: p.validFrom,
    validUntil: p.validUntil,
  });
}

/** Abort the current round: no output to anyone, the state records the round. */
export function abortParts(p: {
  vault: Vault;
  round: number;
  signers: string[];
  validFrom: number;
  validUntil: number;
}): PartEntry[] {
  return circleSpendParts({
    vault: p.vault,
    redeemer: circleRedeemer.abort(p.round) as unknown as Data,
    signers: p.signers,
    payout: null,
    nextState: { ...p.vault.state, status: "Aborted", abortRound: p.round },
    nextCounters: p.vault.counters,
    validFrom: p.validFrom,
    validUntil: p.validUntil,
  });
}

/** One member's claim after an abort: its entitlement, and its flag set. */
export function claimParts(p: {
  vault: Vault;
  index: number;
  memberAddress: string;
  entitlement: bigint;
  signers: string[];
  validFrom: number;
  validUntil: number;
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
    validFrom: p.validFrom,
    validUntil: p.validUntil,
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
}): PartEntry[] {
  const parts: PartEntry[] = walletCloseParts({
    script: walletScript(p.vault.scripts),
    walletTokenName: VAULT_TOKEN_NAME,
    walletUtxo: p.vault.walletUtxo,
    admin: adminCredential(p.vault.scripts),
    authorizer: {
      scriptCbor: p.vault.scripts.s3Script,
      redeemer: adminRedeemer.close(0) as unknown as Data,
    },
    deregisterScripts: [s1Script(p.vault.scripts), s2Script(p.vault.scripts)],
  });
  for (const out of p.outputs) {
    parts.push(
      output({
        address: out.address,
        value: [{ unit: LOVELACE, quantity: out.lovelace.toString() } as Asset],
      }),
    );
  }
  return parts;
}
