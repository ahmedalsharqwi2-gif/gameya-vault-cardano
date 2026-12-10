//// S2: the deposit path.
////
//// A member pays one instalment, tagged with the round it is for. The script is
//// stateless: everything it must agree with is read from the S1 state UTxO that
//// the same transaction spends, and S1's withdraw-0 must also run, so the state
//// transition is enforced in one place (S1) and cannot be bypassed here.
////
//// A deposit is valid only when all of these hold:
////   - the S1 state is Active,
////   - the paying member is in the circle,
////   - the tagged round is exactly one past that member's last paid round,
////   - the tagged round is not in the future,
////   - the UTxO being spent holds exactly the instalment, in ADA and nothing else,
////   - that member signed,
////   - S1 runs in the same transaction (withdraw-0).

use aiken/collection/list
use aiken/collection/pairs
use aiken/crypto.{ScriptHash, VerificationKeyHash}
use cardano/address
use cardano/address.{Credential, Script}
use cardano/assets.{Assets, from_asset, from_lovelace, merge, zero}
use cardano/transaction.{
  InlineDatum, Input, NoDatum, Output, OutputReference, Transaction, placeholder,
}
use gameya.{Aborted, Active, State, find_state_input}

/// What a depositor asks for: who is paying, and which round they say it is for.
pub type Action {
  Deposit { member: VerificationKeyHash, round: Int }
}

validator deposit(s1_hash: ScriptHash) {
  spend(
    _datum: Option<Data>,
    action: Action,
    own_ref: OutputReference,
    tx: Transaction,
  ) {
    let Deposit { member, round } = action

    // The circle's state, as the same transaction must be transitioning it.
    expect Some((_input, state)) = find_state_input(tx.inputs, s1_hash)
    expect Active = state.status

    // Membership: only a listed member can pay into the circle.
    expect True = list.any(state.order, fn(m) { m == member })

    // Rounds are paid in order, one per member, never in advance.
    let last = when pairs.get_first(state.last_paid_round, member) is {
      Some(r) -> r
      None -> -1
    }
    expect round == last + 1
    expect round <= state.round

    // Exact instalment, ADA only: no other asset may ride along.
    expect Some(own_input) =
      list.find(tx.inputs, fn(i) { i.output_reference == own_ref })
    expect own_input.output.value == from_lovelace(state.installment)

    // The member pays for themselves.
    expect list.has(tx.extra_signatories, member)

    // S1 must run in this transaction: the withdraw-0 convention, where the
    // script is invoked as a zero-amount reward withdrawal from its own stake
    // credential. Without it the state transition above is not enforced.
    expect list.any(
      tx.withdrawals,
      fn(pair) {
        when pair is {
          Pair(credential, amount) -> credential == Script(s1_hash) && amount == 0
        }
      },
    )

    True
  }

  else(_) {
    fail
  }
}


// --------------------------------- TESTS --------------------------------------

const s1_hash = #"22222222222222222222222222222222222222222222222222222222"
const s2_hash = #"33333333333333333333333333333333333333333333333333333333"
const alice = #"a11ce0000000000000000000000000000000000000000000000000"
const bob = #"b0b00000000000000000000000000000000000000000000000000000"
const installment = 10_000_000

fn circle_state(round: Int, paid: Pairs<VerificationKeyHash, Int>) -> State {
  State {
    round,
    order: [alice, bob],
    installment,
    period_ms: 86_400_000,
    start_ms: 0,
    grace_ms: 3_600_000,
    last_paid_round: paid,
    status: Active,
  }
}

fn state_input(round: Int, paid: Pairs<VerificationKeyHash, Int>) -> Input {
  Input {
    output_reference: OutputReference {
      transaction_id:
        #"0000000000000000000000000000000000000000000000000000000000000001",
      output_index: 0,
    },
    output: Output {
      address: address.from_script(s1_hash),
      value: from_lovelace(50_000_000),
      datum: InlineDatum(circle_state(round, paid)),
      reference_script: None,
    },
  }
}

fn deposit_input(lovelace: Int, extra: Assets) -> Input {
  Input {
    output_reference: OutputReference {
      transaction_id:
        #"0000000000000000000000000000000000000000000000000000000000000002",
      output_index: 0,
    },
    output: Output {
      address: address.from_script(s2_hash),
      value: merge(from_lovelace(lovelace), extra),
      datum: NoDatum,
      reference_script: None,
    },
  }
}

fn tx_for(
  with_s1: Bool,
  round_now: Int,
  paid: Pairs<VerificationKeyHash, Int>,
  lovelace: Int,
  extra: Assets,
  signers: List<VerificationKeyHash>,
  with_withdrawal: Bool,
) -> Transaction {
  Transaction {
    ..placeholder,
    inputs: if with_s1 {
      [state_input(round_now, paid), deposit_input(lovelace, extra)]
    } else {
      [deposit_input(lovelace, extra)]
    },
    withdrawals: if with_withdrawal {
      [Pair(Script(s1_hash), 0)]
    } else {
      []
    },
    extra_signatories: signers,
  }
}

fn run(action: Action, tx: Transaction) -> Bool {
  deposit.spend(
    s1_hash,
    None,
    action,
    deposit_input(installment, zero).output_reference,
    tx,
  )
}

test success_first_deposit() {
  let tx = tx_for(True, 0, [], installment, zero, [alice], True)
  run(Deposit { member: alice, round: 0 }, tx)
}

test success_sequential_catch_up() {
  let tx = tx_for(True, 2, [Pair(alice, 0)], installment, zero, [alice], True)
  run(Deposit { member: alice, round: 1 }, tx)
}

test fail_without_s1_in_tx() fail {
  let tx = tx_for(False, 0, [], installment, zero, [alice], True)
  run(Deposit { member: alice, round: 0 }, tx)
}

test fail_without_s1_withdrawal() fail {
  let tx = tx_for(True, 0, [], installment, zero, [alice], False)
  run(Deposit { member: alice, round: 0 }, tx)
}

test fail_skipping_a_round() fail {
  let tx = tx_for(True, 3, [Pair(alice, 0)], installment, zero, [alice], True)
  run(Deposit { member: alice, round: 2 }, tx)
}

test fail_paying_the_same_round_twice() fail {
  let tx = tx_for(True, 2, [Pair(alice, 0)], installment, zero, [alice], True)
  run(Deposit { member: alice, round: 0 }, tx)
}

test fail_paying_in_advance() fail {
  let tx = tx_for(True, 0, [], installment, zero, [alice], True)
  run(Deposit { member: alice, round: 1 }, tx)
}

test fail_non_member() fail {
  let stranger = #"c0ffee00000000000000000000000000000000000000000000000000"
  let tx = tx_for(True, 0, [], installment, zero, [stranger], True)
  run(Deposit { member: stranger, round: 0 }, tx)
}

test fail_wrong_amount() fail {
  let tx = tx_for(True, 0, [], installment - 1, zero, [alice], True)
  run(Deposit { member: alice, round: 0 }, tx)
}

test fail_extra_asset() fail {
  let extra =
    from_asset(
      #"44444444444444444444444444444444444444444444444444444444",
      "extra",
      1,
    )
  let tx = tx_for(True, 0, [], installment, extra, [alice], True)
  run(Deposit { member: alice, round: 0 }, tx)
}

test fail_without_member_signature() fail {
  let tx = tx_for(True, 0, [], installment, zero, [], True)
  run(Deposit { member: alice, round: 0 }, tx)
}

test fail_deposit_after_abort() fail {
  let aborted =
    State {
      round: 0,
      order: [alice, bob],
      installment,
      period_ms: 86_400_000,
      start_ms: 0,
      grace_ms: 3_600_000,
      last_paid_round: [],
      status: Aborted,
    }
  let s1 =
    Input {
      output_reference: OutputReference {
        transaction_id:
          #"0000000000000000000000000000000000000000000000000000000000000001",
        output_index: 0,
      },
      output: Output {
        address: address.from_script(s1_hash),
        value: from_lovelace(50_000_000),
        datum: InlineDatum(aborted),
        reference_script: None,
      },
    }
  let tx =
    Transaction {
      ..placeholder,
      inputs: [s1, deposit_input(installment, zero)],
      withdrawals: [Pair(Script(s1_hash), 0)],
      extra_signatories: [alice],
    }
  run(Deposit { member: alice, round: 0 }, tx)
}
