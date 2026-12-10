//// S2 — the depositor. A delegated withdraw-0 script in the wallet datum's
//// `depositors` map, holding the per-member counters as its own state.
////
//// Rules (spec 2, 12.3, 14.1, 15.1, 16.1, 18.2, 19.4):
//// - one exact installment, lovelace only, and the wallet gains exactly that;
//// - the depositor signs;
//// - r == last_paid_round[m] + 1, so no skipping and no paying a round twice;
//// - r <= the circle's current round, so nobody pays in advance;
//// - only this member's counter moves, every other counter is identical;
//// - the wallet keeps its NFT and every other asset.
//// A deposit after an abort is accepted on purpose (spec 16.3, 19.4): S2 can
//// read S1's status now that it is parameterized by S1's hash, and still does
//// not block it, because a late deposit is refundable and the spec says so.

use aiken/collection/list
use aiken/crypto.{ScriptHash, VerificationKeyHash}
use cardano/address.{Credential, Script, from_script}
use cardano/assets.{
  AssetName, Assets, Lovelace, add, from_lovelace, lovelace_of,
  without_lovelace,
}
use cardano/certificate.{Certificate, RegisterCredential}
use cardano/transaction.{
  InlineDatum, Input, Output, OutputReference, Transaction, placeholder,
}
use circle.{
  Active, CircleState, Counters, wallet_input, wallet_output,
}
use contracts_library/smart_wallet/types.{WalletDatum}
use contracts_library/smart_wallet/withdrawal

/// Everything S2 needs that is fixed when the vault is created.
pub type DepositorConfig {
  wallet_hash: ScriptHash,
  wallet_token_name: AssetName,
  /// S1's hash: S2 reads the circle's round, member order and installment from
  /// S1's entry in the spenders map. S1 does not know S2's hash, so there is no
  /// cycle.
  s1_hash: ScriptHash,
  members: List<VerificationKeyHash>,
}

pub type DepositRedeemer {
  Deposit { index: Int, round: Int }
}

validator circle_s2(config: DepositorConfig) {
  publish(_redeemer: Data, certificate: Certificate, self: Transaction) {
    let DepositorConfig { wallet_hash, wallet_token_name, members, .. } = config
    let allowed =
      withdrawal.reference_publish(
        certificate,
        self,
        Script(wallet_hash),
        wallet_token_name,
        withdrawal.Depositor,
        fn(data) { initial_counters_ok(data, members) },
      )
    when certificate is {
      RegisterCredential { .. } ->
        allowed && initial_counters_ok(
          withdrawal.own_depositor_data(
            self,
            Script(wallet_hash),
            wallet_token_name,
            own_hash_of(certificate),
          ),
          members,
        )
      _ -> allowed
    }
  }

  withdraw(redeemer: DepositRedeemer, credential: Credential, self: Transaction) {
    let DepositorConfig { wallet_hash, wallet_token_name, s1_hash, .. } = config
    let wallet = Script(wallet_hash)
    expect Script(own_hash) = credential
    let Deposit { index, round } = redeemer
    let counters_in =
      cast_counters(
        withdrawal.own_depositor_data_in(
          self,
          wallet,
          wallet_token_name,
          own_hash,
        ),
      )
    let counters_out =
      cast_counters(withdrawal.own_depositor_data(self, wallet, wallet_token_name, own_hash))
    expect state: CircleState = withdrawal.own_withdrawal_data_in(
      self,
      wallet,
      wallet_token_name,
      s1_hash,
    )
    expect Some(counter) = list.at(counters_in.last_paid_round, index)
    expect Some(member) = list.at(state.order, index)
    let wallet_in = wallet_input(self, wallet, wallet_token_name)
    expect Some(wallet_out) = wallet_output(self, wallet, wallet_token_name)
    // compare native assets as Data: structural, unlike a dictionary compare
    let native_in = native_of(wallet_in.output.value)
    let native_out = native_of(wallet_out.value)
    and {
      // one round at a time, never twice, never in advance
      round == counter + 1,
      round <= state.round,
      // the circle has one round per member; a deposit after the last round
      // would leave the vault accepting money it can never pay out
      round < list.length(state.order),
      // the depositor signs
      list.has(self.extra_signatories, member),
      // only this member's counter moves
      counters_out.last_paid_round == set_counter(
        counters_in.last_paid_round,
        index,
        round,
      ),
      // exactly one installment in lovelace, and every other asset identical
      lovelace_of(wallet_out.value) == lovelace_of(
        wallet_in.output.value,
      ) + state.installment,
      native_in == native_out,
    }
  }
}

// ---------------------------------------------------------------- helpers

fn own_hash_of(certificate: Certificate) -> ScriptHash {
  when certificate is {
    RegisterCredential { credential: Script(hash), .. } -> hash
    _ -> #"00000000000000000000000000000000000000000000000000000000"
  }
}

fn native_of(value: Assets) -> Data {
  let native: Data = without_lovelace(value)
  native
}

fn cast_counters(data: Data) -> Counters {
  expect counters: Counters = data
  counters
}

fn set_counter(
  counters: List<Int>,
  index: Int,
  round: Int,
) -> List<Int> {
  list.indexed_map(counters, fn(at, counter) {
    if at == index {
      round
    } else {
      counter
    }
  })
}

/// The counters a vault starts with: one -1 per member, fixed width.
fn initial_counters_ok(data: Data, members: List<VerificationKeyHash>) -> Bool {
  expect counters: Counters = data
  and {
    list.length(counters.last_paid_round) == list.length(members),
    list.all(counters.last_paid_round, fn(counter) { counter == -1 }),
  }
}

// ------------------------------------------------------------------ tests


const wallet_hash =
  #"a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1"

const s1_hash = #"c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1"
const s2_hash = #"d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1"
const alice = #"11111111111111111111111111111111111111111111111111111111"
const bob = #"22222222222222222222222222222222222222222222222222222222"
const carol = #"33333333333333333333333333333333333333333333333333333333"
const stranger = #"99999999999999999999999999999999999999999999999999999999"

const token_name = "GAMEYA"
const installment = 100_000_000

fn config() -> DepositorConfig {
  DepositorConfig {
    wallet_hash,
    wallet_token_name: token_name,
    s1_hash,
    members: [alice, bob, carol],
  }
}

fn state(round: Int) -> CircleState {
  CircleState {
    round,
    order: [alice, bob, carol],
    installment,
    period_ms: 86_400_000,
    start_ms: 1_000_000_000,
    grace_ms: 3_600_000,
    status: Active,
    abort_round: -1,
    claimed: [False, False, False],
  }
}

fn wallet_value(lovelace: Int) -> Assets {
  from_lovelace(lovelace) |> add(wallet_hash, token_name, 1)
}

fn datum(counters: List<Int>, round: Int) -> WalletDatum {
  let state_data: Data = state(round)
  let counters_data: Data = Counters { last_paid_round: counters }
  WalletDatum {
    spenders: [Pair(s1_hash, state_data)],
    depositors: [Pair(s2_hash, counters_data)],
  }
}

fn wallet_in(counters: List<Int>, lovelace: Int, round: Int) -> Input {
  Input {
    output_reference: OutputReference {
      transaction_id: #"0000000000000000000000000000000000000000000000000000000000000003",
      output_index: 0,
    },
    output: Output {
      address: from_script(wallet_hash),
      value: wallet_value(lovelace),
      datum: InlineDatum(datum(counters, round)),
      reference_script: None,
    },
  }
}

fn wallet_out(counters: List<Int>, lovelace: Int, round: Int) -> Output {
  Output {
    address: from_script(wallet_hash),
    value: wallet_value(lovelace),
    datum: InlineDatum(datum(counters, round)),
    reference_script: None,
  }
}

fn run(
  redeemer: DepositRedeemer,
  counters_in: List<Int>,
  counters_out: List<Int>,
  lovelace_in: Int,
  lovelace_out: Int,
  signers: List<VerificationKeyHash>,
  round: Int,
) -> Bool {
  circle_s2.withdraw(
    config(),
    redeemer,
    Script(s2_hash),
    Transaction {
      ..placeholder,
      inputs: [wallet_in(counters_in, lovelace_in, round)],
      outputs: [wallet_out(counters_out, lovelace_out, round)],
      extra_signatories: signers,
    },
  )
}

const base = 5_000_000

test first_deposit_ok() {
  run(
    Deposit { index: 0, round: 0 },
    [-1, -1, -1],
    [0, -1, -1],
    base,
    base + installment,
    [alice],
    0,
  )
}

test sequential_deposit_ok() {
  run(
    Deposit { index: 1, round: 2 },
    [2, 1, 2],
    [2, 2, 2],
    base,
    base + installment,
    [bob],
    2,
  )
}

test fail_skipping_a_round() fail {
  run(
    Deposit { index: 0, round: 1 },
    [-1, -1, -1],
    [1, -1, -1],
    base,
    base + installment,
    [alice],
    0,
  )
}

test fail_paying_the_same_round_twice() fail {
  run(
    Deposit { index: 0, round: 0 },
    [0, -1, -1],
    [0, -1, -1],
    base,
    base + installment,
    [alice],
    0,
  )
}

test fail_paying_in_advance() fail {
  // the circle is at round 0, so round 1 is not payable yet
  run(
    Deposit { index: 0, round: 1 },
    [-1, -1, -1],
    [1, -1, -1],
    base,
    base + installment,
    [alice],
    0,
  )
}

test fail_without_the_members_signature() fail {
  run(
    Deposit { index: 0, round: 0 },
    [-1, -1, -1],
    [0, -1, -1],
    base,
    base + installment,
    [bob],
    0,
  )
}

test fail_with_a_non_member_signing() fail {
  run(
    Deposit { index: 0, round: 0 },
    [-1, -1, -1],
    [0, -1, -1],
    base,
    base + installment,
    [stranger],
    0,
  )
}

test fail_with_one_lovelace_short() fail {
  run(
    Deposit { index: 0, round: 0 },
    [-1, -1, -1],
    [0, -1, -1],
    base,
    base + installment - 1,
    [alice],
    0,
  )
}

test fail_with_a_native_asset_added() fail {
  let token_in =
    Output {
      address: from_script(wallet_hash),
      value: wallet_value(base) |> add(s2_hash, "EXTRA", 1),
      datum: InlineDatum(datum([-1, -1, -1], 0)),
      reference_script: None,
    }
  circle_s2.withdraw(
    config(),
    Deposit { index: 0, round: 0 },
    Script(s2_hash),
    Transaction {
      ..placeholder,
      inputs: [
        Input {
          output_reference: OutputReference {
            transaction_id: #"0000000000000000000000000000000000000000000000000000000000000003",
            output_index: 0,
          },
          output: token_in,
        },
      ],
      outputs: [wallet_out([0, -1, -1], base + installment, 0)],
      extra_signatories: [alice],
    },
  )
}

test fail_when_another_members_counter_moves() fail {
  run(
    Deposit { index: 0, round: 0 },
    [-1, -1, -1],
    [0, 0, -1],
    base,
    base + installment,
    [alice],
    0,
  )
}

test fail_deposit_after_the_last_round() fail {
  // three members, so rounds 0, 1 and 2 are payable; round 3 is past the circle
  run(
    Deposit { index: 0, round: 3 },
    [2, 2, 2],
    [3, 2, 2],
    base,
    base + installment,
    [alice],
    3,
  )
}

test fail_publish_when_a_counter_has_already_moved() fail {
  circle_s2.publish(
    config(),
    0,
    RegisterCredential { credential: Script(s2_hash), deposit: Never },
    Transaction {
      ..placeholder,
      inputs: [wallet_in([-1, -1, -1], base, 0)],
      outputs: [wallet_out([0, -1, -1], base, 0)],
    },
  )
}

test publish_accepts_the_initial_counters() {
  circle_s2.publish(
    config(),
    0,
    RegisterCredential { credential: Script(s2_hash), deposit: Never },
    Transaction {
      ..placeholder,
      inputs: [wallet_in([-1, -1, -1], base, 0)],
      outputs: [wallet_out([-1, -1, -1], base, 0)],
    },
  )
}

