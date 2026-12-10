//// S1 — the circle state machine. A delegated withdraw-0 spender on the smart
//// wallet: its state is its own entry in the wallet datum's `spenders` map, and
//// it reads the per-member counters from the wallet INPUT datum (S2's entry in
//// the `depositors` map).
////
//// Rules (spec sections 2, 3, 4, 16.2, 16.3, 18.2, 25.2):
//// - Payout: input state Active, round r, every member paid through r, the
////   round's window, exact pot to order[r] and nothing else leaving, counters
////   untouched, output state round+1.
//// - Abort: the round's window has closed and it was not paid out; state
////   becomes Aborted with abort_round = r and nothing paid.
//// - Claim: only after an abort, one per member, exactly the entitlement to
////   that member, flag set, counters untouched.

use aiken/collection/list
use aiken/crypto.{ScriptHash, VerificationKeyHash}
use aiken/interval.{Finite, Interval, IntervalBound}
use cardano/address.{
  Credential, Script, VerificationKey, from_script, from_verification_key,
}
use cardano/assets.{
  AssetName, Assets, Lovelace, add, from_lovelace, lovelace_of,
  without_lovelace, zero,
}
use cardano/certificate.{Certificate, RegisterCredential}
use cardano/transaction.{
  InlineDatum, Input, NoDatum, Output, OutputReference, Publish, Transaction,
  ValidityRange,
  placeholder,
}
use circle.{
  Aborted, Active, CircleState, Counters, Status, all_paid_through, counters_in,
  counters_out, entitlement, is_permutation, max_members, set_flag,
  wallet_input, wallet_input_datum, wallet_output,
}
use contracts_library/smart_wallet/types.{WalletDatum}
use contracts_library/smart_wallet/withdrawal

/// Everything S1 needs that is fixed when the vault is created.
pub type CircleConfig {
  wallet_hash: ScriptHash,
  wallet_token_name: AssetName,
  /// The same member list S3 carries, so "order equals the member set" holds
  /// by construction.
  members: List<VerificationKeyHash>,
  /// The wallet's own min-ADA, measured on preprod. Claims and creation use it.
  min_ada: Lovelace,
}

pub type CircleRedeemer {
  Payout { round: Int }
  Abort { round: Int }
  Claim { index: Int }
}

validator circle_s1(config: CircleConfig) {
  publish(_redeemer: Data, certificate: Certificate, self: Transaction) {
    let CircleConfig { wallet_hash, wallet_token_name, members, min_ada } =
      config
    let wallet = Script(wallet_hash)
    let allowed =
      withdrawal.reference_publish(
        certificate,
        self,
        wallet,
        wallet_token_name,
        withdrawal.Spender,
        fn(data) { initial_state_ok(data, members, min_ada) },
      )
    when certificate is {
      RegisterCredential { .. } ->
        allowed && initial_counters_ok(self, wallet, wallet_token_name)
      _ -> allowed
    }
  }

  withdraw(redeemer: CircleRedeemer, credential: Credential, self: Transaction) {
    let CircleConfig { wallet_hash, wallet_token_name, members, min_ada } =
      config
    expect Script(own_hash) = credential
    let wallet = Script(wallet_hash)
    let state_in = state_in_of(self, wallet, wallet_token_name, own_hash)
    expect is_permutation(state_in.order, members)
    when redeemer is {
      Payout { round } ->
        payout(self, wallet, wallet_token_name, own_hash, state_in, round)
      Abort { round } ->
        abort(self, wallet, wallet_token_name, own_hash, state_in, round)
      Claim { index } ->
        claim(
          self,
          wallet,
          wallet_token_name,
          own_hash,
          state_in,
          index,
          min_ada,
        )
    }
  }
}

/// A wallet value's native assets as Data, so the comparison is structural
/// rather than a dictionary compare.
fn native_of(value: Assets) -> Data {
  let native: Data = without_lovelace(value)
  native
}

// ------------------------------------------------------------ state reads

fn state_in_of(
  self: Transaction,
  wallet: Credential,
  token_name: AssetName,
  own_hash: ScriptHash,
) -> CircleState {
  expect state: CircleState = withdrawal.own_withdrawal_data_in(
    self,
    wallet,
    token_name,
    own_hash,
  )
  state
}

fn state_out_of(
  self: Transaction,
  wallet: Credential,
  token_name: AssetName,
  own_hash: ScriptHash,
) -> CircleState {
  expect state: CircleState = withdrawal.own_withdrawal_data(
    self,
    wallet,
    token_name,
    own_hash,
  )
  state
}

// ---------------------------------------------------------------- payout

fn payout(
  self: Transaction,
  wallet: Credential,
  token_name: AssetName,
  own_hash: ScriptHash,
  state_in: CircleState,
  round: Int,
) -> Bool {
  let state_out = state_out_of(self, wallet, token_name, own_hash)
  let counters = counters_in(self, wallet, token_name)
  let pot = state_in.installment * list.length(state_in.order)
  let wallet_in = wallet_input(self, wallet, token_name)
  expect Some(wallet_out) = wallet_output(self, wallet, token_name)
  and {
    state_in.status == Active,
    state_in.round == round,
    all_paid_through(counters, round),
    counters_out(self, wallet, token_name) == Some(counters),
    in_window(self, state_in, round),
    lovelace_of(wallet_in.output.value) - lovelace_of(wallet_out.value) == pot,
    native_of(wallet_in.output.value) == native_of(wallet_out.value),
    pays_only(
      self.outputs,
      wallet,
      state_in.order,
      round,
      pot,
    ),
    state_out == CircleState { ..state_in, round: round + 1 },
  }
}

/// Exactly one output leaves the wallet, it pays `pot` lovelace and no native
/// asset to `order[round]`.
fn pays_only(
  outputs: List<Output>,
  wallet: Credential,
  order: List<VerificationKeyHash>,
  round: Int,
  pot: Lovelace,
) -> Bool {
  expect Some(recipient) = list.at(order, round)
  let others =
    list.filter(outputs, fn(output) {
      output.address.payment_credential != wallet
    })
  when others is {
    [only] ->
      and {
        only.address.payment_credential == VerificationKey(recipient),
        lovelace_of(only.value) == pot,
        native_of(only.value) == native_of(zero),
      }
    _ -> False
  }
}

/// The round's payout window: opens at start + r*P, closes at
/// start + (r+1)*P + G, and the validity range is no wider than one period.
fn in_window(self: Transaction, state: CircleState, round: Int) -> Bool {
  expect Finite(lower) = self.validity_range.lower_bound.bound_type
  expect Finite(upper) = self.validity_range.upper_bound.bound_type
  let open = state.start_ms + round * state.period_ms
  let close = state.start_ms + (round + 1) * state.period_ms + state.grace_ms
  and {
    lower >= open,
    upper <= close,
    upper - lower <= state.period_ms,
  }
}

// ----------------------------------------------------------------- abort

fn abort(
  self: Transaction,
  wallet: Credential,
  token_name: AssetName,
  own_hash: ScriptHash,
  state_in: CircleState,
  round: Int,
) -> Bool {
  let state_out = state_out_of(self, wallet, token_name, own_hash)
  expect Finite(lower) = self.validity_range.lower_bound.bound_type
  let close =
    state_in.start_ms + (round + 1) * state_in.period_ms + state_in.grace_ms
  and {
    state_in.status == Active,
    state_in.round == round,
    lower > close,
    state_out == CircleState {
      ..state_in,
      status: Aborted,
      abort_round: round,
    },
  }
}

// ----------------------------------------------------------------- claim

fn claim(
  self: Transaction,
  wallet: Credential,
  token_name: AssetName,
  own_hash: ScriptHash,
  state_in: CircleState,
  index: Int,
  min_ada: Lovelace,
) -> Bool {
  let state_out = state_out_of(self, wallet, token_name, own_hash)
  let counters = counters_in(self, wallet, token_name)
  expect Some(member) = list.at(state_in.order, index)
  expect Some(flag) = list.at(state_in.claimed, index)
  let amount = entitlement(
    counters,
    index,
    state_in.abort_round,
    state_in.installment,
  )
  let wallet_in = wallet_input(self, wallet, token_name)
  expect Some(wallet_out) = wallet_output(self, wallet, token_name)
  let others =
    list.filter(self.outputs, fn(output) {
      output.address.payment_credential != wallet
    })
  and {
    state_in.status == Aborted,
    !flag,
    amount >= min_ada,
    counters_out(self, wallet, token_name) == Some(counters),
    lovelace_of(wallet_in.output.value) - lovelace_of(wallet_out.value) == amount,
    native_of(wallet_in.output.value) == native_of(wallet_out.value),
    when others is {
      [only] ->
        and {
          only.address.payment_credential == VerificationKey(member),
          lovelace_of(only.value) == amount,
          native_of(only.value) == native_of(zero),
        }
      _ -> False
    },
    state_out == CircleState {
      ..state_in,
      claimed: set_flag(state_in.claimed, index, True),
    },
  }
}

// ------------------------------------------------------------ first state

/// A legal initial state, checked when S1 is published in the creation
/// transaction (spec 14.4 path B, tightened by 12.6).
fn initial_state_ok(
  data: Data,
  members: List<VerificationKeyHash>,
  min_ada: Lovelace,
) -> Bool {
  expect state: CircleState = data
  and {
    state.round == 0,
    state.status == Active,
    state.abort_round == -1,
    is_permutation(state.order, members),
    list.length(state.order) > 1,
    list.length(state.order) <= max_members,
    list.length(state.claimed) == list.length(state.order),
    list.all(state.claimed, fn(flag) { !flag }),
    state.installment >= min_ada,
    state.period_ms > 0,
    state.grace_ms >= 0,
  }
}

/// Every counter starts at -1: nobody has paid before the circle exists. On
/// creation the wallet is an output of the transaction, not an input.
fn initial_counters_ok(
  self: Transaction,
  wallet: Credential,
  token_name: AssetName,
) -> Bool {
  expect Some(output) = wallet_output(self, wallet, token_name)
  expect InlineDatum(raw) = output.datum
  expect datum: WalletDatum = raw
  expect [Pair(_, data)] = datum.depositors
  expect counters: Counters = data
  list.all(counters.last_paid_round, fn(counter) { counter == -1 })
}

// ------------------------------------------------------------------ tests


const wallet_hash =
  #"a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1"

const s1_hash = #"c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1"
const s2_hash = #"d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1"
const alice = #"11111111111111111111111111111111111111111111111111111111"
const bob = #"22222222222222222222222222222222222222222222222222222222"
const carol = #"33333333333333333333333333333333333333333333333333333333"

const token_name = "GAMEYA"
const min_ada = 2_000_000
const installment = 100_000_000
const period = 86_400_000
const grace = 3_600_000
const start = 1_000_000_000

fn config() -> CircleConfig {
  CircleConfig {
    wallet_hash,
    wallet_token_name: token_name,
    members: [alice, bob, carol],
    min_ada,
  }
}

fn circle_state(
  round: Int,
  status: Status,
  abort_round: Int,
  claimed: List<Bool>,
) -> CircleState {
  CircleState {
    round,
    order: [alice, bob, carol],
    installment,
    period_ms: period,
    start_ms: start,
    grace_ms: grace,
    status,
    abort_round,
    claimed,
  }
}

fn active(round: Int) -> CircleState {
  circle_state(round, Active, -1, [False, False, False])
}

fn aborted(round: Int) -> CircleState {
  circle_state(round, Aborted, round, [False, False, False])
}

fn value(lovelace: Int) -> Assets {
  from_lovelace(lovelace) |> add(wallet_hash, token_name, 1)
}

fn wallet_datum(state: CircleState, counters: List<Int>) -> WalletDatum {
  let state_data: Data = state
  let counters_data: Data = Counters { last_paid_round: counters }
  WalletDatum {
    spenders: [Pair(s1_hash, state_data)],
    depositors: [Pair(s2_hash, counters_data)],
  }
}

fn wallet_in(state: CircleState, counters: List<Int>, lovelace: Int) -> Input {
  Input {
    output_reference: OutputReference {
      transaction_id: #"0000000000000000000000000000000000000000000000000000000000000001",
      output_index: 0,
    },
    output: Output {
      address: from_script(wallet_hash),
      value: value(lovelace),
      datum: InlineDatum(wallet_datum(state, counters)),
      reference_script: None,
    },
  }
}

fn wallet_out(
  state: CircleState,
  counters: List<Int>,
  lovelace: Int,
) -> Output {
  Output {
    address: from_script(wallet_hash),
    value: value(lovelace),
    datum: InlineDatum(wallet_datum(state, counters)),
    reference_script: None,
  }
}

fn pay(member: VerificationKeyHash, lovelace: Int) -> Output {
  Output {
    address: from_verification_key(member),
    value: from_lovelace(lovelace),
    datum: NoDatum,
    reference_script: None,
  }
}

fn range(lower: Int, upper: Int) -> ValidityRange {
  Interval {
    lower_bound: IntervalBound { bound_type: Finite(lower), is_inclusive: True },
    upper_bound: IntervalBound { bound_type: Finite(upper), is_inclusive: True },
  }
}

fn run(
  redeemer: CircleRedeemer,
  state_in: CircleState,
  counters: List<Int>,
  lovelace_in: Int,
  outputs: List<Output>,
  validity: ValidityRange,
) -> Bool {
  circle_s1.withdraw(
    config(),
    redeemer,
    Script(s1_hash),
    Transaction {
      ..placeholder,
      inputs: [wallet_in(state_in, counters, lovelace_in)],
      outputs,
      validity_range: validity,
    },
  )
}

// ---- payout

const pot = installment * 3

test payout_ok() {
  let s = active(0)
  let wallet_lovelace = 5_000_000 + pot
  run(
    Payout { round: 0 },
    s,
    [0, 0, 0],
    wallet_lovelace,
    [
      wallet_out(CircleState { ..s, round: 1 }, [0, 0, 0], wallet_lovelace - pot),
      pay(alice, pot),
    ],
    range(start, start + period),
  )
}

test fail_payout_before_the_window_opens() fail {
  let s = active(1)
  let wallet_lovelace = 5_000_000 + pot
  run(
    Payout { round: 1 },
    s,
    [0, 0, 0],
    wallet_lovelace,
    [
      wallet_out(CircleState { ..s, round: 2 }, [0, 0, 0], wallet_lovelace - pot),
      pay(bob, pot),
    ],
    range(start, start + period),
  )
}

test fail_payout_after_the_window_closes() fail {
  let s = active(0)
  let wallet_lovelace = 5_000_000 + pot
  run(
    Payout { round: 0 },
    s,
    [0, 0, 0],
    wallet_lovelace,
    [
      wallet_out(CircleState { ..s, round: 1 }, [0, 0, 0], wallet_lovelace - pot),
      pay(alice, pot),
    ],
    range(start + period + grace + 1, start + 2 * period + grace + 1),
  )
}

test fail_payout_range_wider_than_a_period() fail {
  let s = active(0)
  let wallet_lovelace = 5_000_000 + pot
  run(
    Payout { round: 0 },
    s,
    [0, 0, 0],
    wallet_lovelace,
    [
      wallet_out(CircleState { ..s, round: 1 }, [0, 0, 0], wallet_lovelace - pot),
      pay(alice, pot),
    ],
    range(start, start + period + 1),
  )
}

test fail_payout_one_lovelace_short() fail {
  let s = active(0)
  let wallet_lovelace = 5_000_000 + pot
  run(
    Payout { round: 0 },
    s,
    [0, 0, 0],
    wallet_lovelace,
    [
      wallet_out(CircleState { ..s, round: 1 }, [0, 0, 0], wallet_lovelace - pot),
      pay(alice, pot - 1),
    ],
    range(start, start + period),
  )
}

test fail_payout_to_the_wrong_member() fail {
  let s = active(0)
  let wallet_lovelace = 5_000_000 + pot
  run(
    Payout { round: 0 },
    s,
    [0, 0, 0],
    wallet_lovelace,
    [
      wallet_out(CircleState { ..s, round: 1 }, [0, 0, 0], wallet_lovelace - pot),
      pay(bob, pot),
    ],
    range(start, start + period),
  )
}

test fail_payout_with_a_native_asset_leaving() fail {
  let s = active(0)
  let wallet_lovelace = 5_000_000 + pot
  let token_out =
    Output {
      address: from_verification_key(alice),
      value: from_lovelace(pot) |> add(s2_hash, "EXTRA", 1),
      datum: NoDatum,
      reference_script: None,
    }
  run(
    Payout { round: 0 },
    s,
    [0, 0, 0],
    wallet_lovelace,
    [
      wallet_out(CircleState { ..s, round: 1 }, [0, 0, 0], wallet_lovelace - pot),
      token_out,
    ],
    range(start, start + period),
  )
}

test fail_payout_that_moves_a_counter() fail {
  let s = active(0)
  let wallet_lovelace = 5_000_000 + pot
  run(
    Payout { round: 0 },
    s,
    [0, 0, 0],
    wallet_lovelace,
    [
      wallet_out(CircleState { ..s, round: 1 }, [1, 0, 0], wallet_lovelace - pot),
      pay(alice, pot),
    ],
    range(start, start + period),
  )
}

test fail_payout_with_a_member_who_has_not_paid() fail {
  let s = active(0)
  let wallet_lovelace = 5_000_000 + pot
  run(
    Payout { round: 0 },
    s,
    [0, 0, -1],
    wallet_lovelace,
    [
      wallet_out(CircleState { ..s, round: 1 }, [0, 0, -1], wallet_lovelace - pot),
      pay(alice, pot),
    ],
    range(start, start + period),
  )
}

test fail_payout_that_skips_a_round() fail {
  let s = active(0)
  let wallet_lovelace = 5_000_000 + pot
  run(
    Payout { round: 0 },
    s,
    [0, 0, 0],
    wallet_lovelace,
    [
      wallet_out(CircleState { ..s, round: 2 }, [0, 0, 0], wallet_lovelace - pot),
      pay(alice, pot),
    ],
    range(start, start + period),
  )
}

test fail_payout_after_an_abort() fail {
  let s = aborted(0)
  let wallet_lovelace = 5_000_000 + pot
  run(
    Payout { round: 0 },
    s,
    [0, 0, 0],
    wallet_lovelace,
    [
      wallet_out(CircleState { ..s, round: 1 }, [0, 0, 0], wallet_lovelace - pot),
      pay(alice, pot),
    ],
    range(start, start + period),
  )
}

// ---- abort

test abort_after_the_window_closes() {
  let s = active(0)
  let wallet_lovelace = 5_000_000 + pot
  run(
    Abort { round: 0 },
    s,
    [0, 0, 0],
    wallet_lovelace,
    [wallet_out(CircleState { ..s, status: Aborted, abort_round: 0 }, [0, 0, 0], wallet_lovelace)],
    range(start + period + grace + 1, start + period + grace + 2),
  )
}

test fail_abort_before_the_window_closes() fail {
  let s = active(0)
  let wallet_lovelace = 5_000_000 + pot
  run(
    Abort { round: 0 },
    s,
    [0, 0, 0],
    wallet_lovelace,
    [wallet_out(CircleState { ..s, status: Aborted, abort_round: 0 }, [0, 0, 0], wallet_lovelace)],
    range(start + period, start + period + grace),
  )
}

test fail_abort_that_also_changes_the_round() fail {
  let s = active(0)
  let wallet_lovelace = 5_000_000 + pot
  run(
    Abort { round: 0 },
    s,
    [0, 0, 0],
    wallet_lovelace,
    [wallet_out(CircleState { ..s, round: 1, status: Aborted, abort_round: 0 }, [0, 0, 0], wallet_lovelace)],
    range(start + period + grace + 1, start + period + grace + 2),
  )
}

// ---- claim

test claim_pays_the_entitlement_once() {
  let s = aborted(1)
  let counters = [1, 1, 0]
  let wallet_lovelace = 5_000_000 + 2 * installment
  run(
    Claim { index: 0 },
    s,
    counters,
    wallet_lovelace,
    [
      wallet_out(
        CircleState { ..s, claimed: [True, False, False] },
        counters,
        wallet_lovelace - installment,
      ),
      pay(alice, installment),
    ],
    range(start, start),
  )
}

test fail_claim_twice() fail {
  let s = circle_state(1, Aborted, 1, [True, False, False])
  let counters = [1, 1, 0]
  let wallet_lovelace = 5_000_000 + installment
  run(
    Claim { index: 0 },
    s,
    counters,
    wallet_lovelace,
    [
      wallet_out(s, counters, wallet_lovelace - installment),
      pay(alice, installment),
    ],
    range(start, start),
  )
}

test fail_claim_below_min_ada() fail {
  let s = aborted(1)
  let counters = [1, 1, 0]
  let wallet_lovelace = 5_000_000
  run(
    Claim { index: 2 },
    s,
    counters,
    wallet_lovelace,
    [
      wallet_out(
        CircleState { ..s, claimed: [False, False, True] },
        counters,
        wallet_lovelace,
      ),
    ],
    range(start, start),
  )
}

test fail_claim_with_the_wrong_amount() fail {
  let s = aborted(1)
  let counters = [1, 1, 0]
  let wallet_lovelace = 5_000_000 + 2 * installment
  run(
    Claim { index: 0 },
    s,
    counters,
    wallet_lovelace,
    [
      wallet_out(
        CircleState { ..s, claimed: [True, False, False] },
        counters,
        wallet_lovelace - installment + 1,
      ),
      pay(alice, installment - 1),
    ],
    range(start, start),
  )
}

test fail_claim_while_the_circle_is_active() fail {
  let s = active(1)
  let counters = [1, 1, 0]
  let wallet_lovelace = 5_000_000 + 2 * installment
  run(
    Claim { index: 0 },
    s,
    counters,
    wallet_lovelace,
    [
      wallet_out(
        CircleState { ..s, claimed: [True, False, False] },
        counters,
        wallet_lovelace - installment,
      ),
      pay(alice, installment),
    ],
    range(start, start),
  )
}

// ---- the first state

fn registration() -> Certificate {
  RegisterCredential { credential: Script(s1_hash), deposit: Never }
}

fn published(state: CircleState, counters: List<Int>) -> Bool {
  let no_redeemer: Data = 0
  circle_s1.publish(
    config(),
    0,
    registration(),
    Transaction {
      ..placeholder,
      inputs: [
        Input {
          output_reference: OutputReference {
            transaction_id: #"0000000000000000000000000000000000000000000000000000000000000002",
            output_index: 0,
          },
          output: Output {
            address: from_script(wallet_hash),
            value: value(5_000_000),
            datum: InlineDatum(wallet_datum(state, counters)),
            reference_script: None,
          },
        },
      ],
      outputs: [
        wallet_out(state, counters, 5_000_000),
      ],
      certificates: [registration()],
      redeemers: [
        Pair(Publish { at: 0, certificate: registration() }, no_redeemer),
      ],
    },
  )
}

test publish_accepts_a_legal_first_state() {
  published(active(0), [-1, -1, -1])
}

test fail_publish_with_an_order_that_is_not_the_member_set() fail {
  published(
    CircleState {
      ..active(0),
      order: [alice, bob, carol, carol],
      claimed: [False, False, False, False],
    },
    [-1, -1, -1, -1],
  )
}

test fail_publish_with_an_installment_below_min_ada() fail {
  published(CircleState { ..active(0), installment: min_ada - 1 }, [-1, -1, -1])
}

test fail_publish_with_a_counter_that_has_already_moved() fail {
  published(active(0), [0, -1, -1])
}
