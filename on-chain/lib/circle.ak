//// Shared types and helpers for Gameya Vault.
////
//// The circle state lives in the smart wallet datum's `spenders` map, keyed by
//// the S1 script hash. The per-member deposit counters live in the single
//// depositor entry (S2) of the `depositors` map, keyed by the S2 script hash.
//// S1 reads the counters from the wallet INPUT datum, never from the output.

use aiken/collection/list
use aiken/crypto.{VerificationKeyHash}
use cardano/address.{Credential, Script}
use cardano/assets.{AssetName, Assets, Lovelace, has_nft, without_lovelace}
use cardano/transaction.{InlineDatum, Input, Output, Transaction}
use contracts_library/smart_wallet/types.{WalletDatum}

/// How many members a circle may hold. Keeps the state datum and the Close
/// transaction inside the ledger's size limits.
pub const max_members: Int = 8

pub type Status {
  Active
  Aborted
  Closed
}

/// The circle itself. Every field is in the datum the wallet UTxO carries.
pub type CircleState {
  /// Index of the round being collected now.
  round: Int,
  /// The rotation: order[r] receives the pot of round r.
  order: List<VerificationKeyHash>,
  installment: Lovelace,
  period_ms: Int,
  start_ms: Int,
  /// How long after a round's window closes before an abort is allowed.
  grace_ms: Int,
  status: Status,
  /// The round that was aborted, -1 while the circle runs.
  abort_round: Int,
  /// One flag per member, in `order`, fixed width. A claim sets one to True.
  claimed: List<Bool>,
}

/// S2's own state: one counter per member, in `order`, -1 before the first
/// deposit.
pub type Counters {
  last_paid_round: List<Int>,
}

/// The NFT-bearing wallet UTxO among the transaction's inputs.
pub fn wallet_input(
  self: Transaction,
  wallet: Credential,
  token_name: AssetName,
) -> Input {
  expect Script(wallet_hash) = wallet
  let found =
    list.filter(
      self.inputs,
      fn(input) {
        input.output.address.payment_credential == wallet && has_nft(
          input.output.value,
          wallet_hash,
          token_name,
        )
      },
    )
  expect [input] = found
  input
}

/// The datum of the NFT-bearing wallet input.
pub fn wallet_input_datum(
  self: Transaction,
  wallet: Credential,
  token_name: AssetName,
) -> WalletDatum {
  expect InlineDatum(raw) = wallet_input(self, wallet, token_name).output.datum
  expect datum: WalletDatum = raw
  datum
}

/// The NFT-bearing wallet output, if the transaction recreates the wallet.
pub fn wallet_output(
  self: Transaction,
  wallet: Credential,
  token_name: AssetName,
) -> Option<Output> {
  expect Script(wallet_hash) = wallet
  list.find(
    self.outputs,
    fn(output) {
      output.address.payment_credential == wallet && has_nft(
        output.value,
        wallet_hash,
        token_name,
      )
    },
  )
}

/// The per-member counters, read from the wallet input datum. The depositors
/// map holds exactly one entry, S2, and its data is the counters.
pub fn counters_in(
  self: Transaction,
  wallet: Credential,
  token_name: AssetName,
) -> List<Int> {
  let datum = wallet_input_datum(self, wallet, token_name)
  expect [Pair(_, raw)] = datum.depositors
  expect counters: Counters = raw
  counters.last_paid_round
}

/// The per-member counters as they would be after this transaction.
pub fn counters_out(
  self: Transaction,
  wallet: Credential,
  token_name: AssetName,
) -> Option<List<Int>> {
  when wallet_output(self, wallet, token_name) is {
    Some(output) -> {
      expect InlineDatum(raw) = output.datum
      expect datum: WalletDatum = raw
      when datum.depositors is {
        [Pair(_, data)] -> {
          expect counters: Counters = data
          Some(counters.last_paid_round)
        }
        _ -> None
      }
    }
    None -> None
  }
}

/// Whether `order` is a permutation of `members`: same length, same set.
pub fn is_permutation(
  order: List<VerificationKeyHash>,
  members: List<VerificationKeyHash>,
) -> Bool {
  list.length(order) == list.length(members)
    && list.length(list.unique(order)) == list.length(order)
    && list.all(order, fn(member) { list.has(members, member) })
}

/// Set one position of a fixed-width flag list.
pub fn set_flag(flags: List<Bool>, index: Int, value: Bool) -> List<Bool> {
  list.indexed_map(flags, fn(at, flag) { if at == index { value } else { flag } })
}

/// One member's refund entitlement once the circle is aborted:
/// max(0, counter - abort_round + 1) installments.
pub fn entitlement(
  counters: List<Int>,
  index: Int,
  abort_round: Int,
  installment: Lovelace,
) -> Lovelace {
  expect Some(counter) = list.at(counters, index)
  let rounds = counter - abort_round + 1
  if rounds < 1 {
    0
  } else {
    rounds * installment
  }
}

/// Whether every member has paid up to and including `round`.
pub fn all_paid_through(counters: List<Int>, round: Int) -> Bool {
  list.all(counters, fn(counter) { counter >= round })
}

/// The wallet's value without lovelace: any native asset left in it.
pub fn non_ada(value: Assets) -> Assets {
  without_lovelace(value)
}
