//// Shared types for the Gameya Vault circle.
////
//// One circle = one state UTxO at the S1 address. The state is the only place
//// where money-relevant facts live: who is in the circle, in what order they
//// take the pot, how much each round costs, and which round each member has
//// paid up to.

use cardano/address.{Address, Credential, Script}
use aiken/crypto.{ScriptHash, VerificationKeyHash}
use cardano/transaction.{InlineDatum, Input, Transaction}
use aiken/collection/list

/// Where the circle is: paying rounds, or stopped and refunding.
pub type Status {
  Active
  Aborted
}

/// The S1 datum. `last_paid_round[m]` is -1 for a member who has paid nothing
/// yet; every deposit moves exactly one entry by exactly one round, and every
/// payout leaves the whole array untouched.
pub type State {
  round: Int,
  order: List<VerificationKeyHash>,
  installment: Int,
  period_ms: Int,
  start_ms: Int,
  grace_ms: Int,
  last_paid_round: Pairs<VerificationKeyHash, Int>,
  status: Status,
}

/// The S1 input, if the transaction spends one. A deposit is only valid when
/// S1 also runs, so this is how S2 sees the state it must agree with.
pub fn find_state_input(
  inputs: List<Input>,
  s1_hash: ScriptHash,
) -> Option<(Input, State)> {
  list.find_map(
    inputs,
    fn(input) {
      if input.output.address.payment_credential == Script(s1_hash) {
        when input.output.datum is {
          InlineDatum(data) ->
            if data is State {
              Some((input, data))
            } else {
              None
            }
          _ -> None
        }
      } else {
        None
      }
    },
  )
}
