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
use cardano/address.{Credential, Script}
use cardano/assets.{from_lovelace}
use cardano/transaction.{OutputReference, Transaction}
use gameya.{Active, find_state_input}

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

