// Gameya Vault: datum and redeemer encoders.
//
// The on-chain types are Aiken records, so each is `Constr 0` with its fields
// in declaration order. Values here are Mesh's own `Data` shape: a constructor
// is `{ alternative, fields }`, an integer is a bare number, a byte string is a
// bare hex string, a list is a bare array. A redeemer and a datum field take
// that shape; the script parameters in ./vault.ts use the detailed JSON schema
// (`{ constructor, fields }`) because that is what `applyParamsToScript` reads.

import type { Data } from "@meshsdk/core";

/** Mesh's `Data` shape: constructor `{ alternative, fields }`, a bare number for
 * an integer, a bare hex string for a byte string, a bare array for a list. The
 * `{ int }` / `{ bytes }` / `{ list }` wrappers are rejected by its encoder. */
export type PlutusData =
  | { alternative: number; fields: PlutusData[] }
  | PlutusData[]
  | string
  | number;

export const bytes = (hex: string): PlutusData => hex;
export const int = (n: number | bigint): PlutusData => Number(n);
export const list = (items: PlutusData[]): PlutusData => items;
export const constr = (index: number, fields: PlutusData[] = []): PlutusData => ({
  alternative: index,
  fields,
});

export const TRUE = constr(1);
export const FALSE = constr(0);
export const bool = (value: boolean): PlutusData => (value ? TRUE : FALSE);

/** `Status { Active, Aborted, Closed }`. */
export type Status = "Active" | "Aborted" | "Closed";
export const status = (value: Status): PlutusData =>
  constr(value === "Active" ? 0 : value === "Aborted" ? 1 : 2);

/** `CircleState`, S1's entry in the wallet datum's `spenders` map. */
export type CircleState = {
  round: number;
  order: string[];
  installment: bigint;
  periodMs: number;
  startMs: number;
  graceMs: number;
  status: Status;
  abortRound: number;
  claimed: boolean[];
};

export const circleState = (state: CircleState): PlutusData =>
  constr(0, [
    int(state.round),
    list(state.order.map(bytes)),
    int(state.installment),
    int(state.periodMs),
    int(state.startMs),
    int(state.graceMs),
    status(state.status),
    int(state.abortRound),
    list(state.claimed.map(bool)),
  ]);

/** `Counters`, S2's entry in the wallet datum's `depositors` map. */
export const counters = (lastPaidRound: number[]): PlutusData =>
  constr(0, [list(lastPaidRound.map((round) => int(round)))]);

/** `CircleRedeemer { Payout { round }, Abort { round }, Claim { index } }`. */
export const circleRedeemer = {
  payout: (round: number): PlutusData => constr(0, [int(round)]),
  abort: (round: number): PlutusData => constr(1, [int(round)]),
  claim: (index: number): PlutusData => constr(2, [int(index)]),
};

/** `DepositRedeemer { Deposit { index, round } }`, what S2 decodes. */
export const depositRedeemer = (index: number, round: number): PlutusData =>
  constr(0, [int(index), int(round)]);

/** `AdminRedeemer { Close { wallet_ix }, UpdatePermissions { wallet_ix } }`. */
export const adminRedeemer = {
  close: (walletIx: number): PlutusData => constr(0, [int(walletIx)]),
  updatePermissions: (walletIx: number): PlutusData => constr(1, [int(walletIx)]),
};

/** The wallet datum the library expects: two association lists. */
export const walletDatum = (args: {
  s1Hash: string;
  state: CircleState;
  s2Hash: string;
  counters: number[];
}): { spenders: { scriptHash: string; data: Data }[]; depositors: { scriptHash: string; data: Data }[] } => ({
  spenders: [{ scriptHash: args.s1Hash, data: circleState(args.state) as unknown as Data }],
  depositors: [{ scriptHash: args.s2Hash, data: counters(args.counters) as unknown as Data }],
});

/** entitlement(m) = max(0, last_paid_round[m] - abort_round + 1) * installment. */
export const entitlement = (
  lastPaidRound: number[],
  index: number,
  abortRound: number,
  installment: bigint,
): bigint => {
  const counter = lastPaidRound[index];
  if (counter === undefined) return 0n;
  const rounds = counter - abortRound + 1;
  return rounds < 1 ? 0n : BigInt(rounds) * installment;
};
