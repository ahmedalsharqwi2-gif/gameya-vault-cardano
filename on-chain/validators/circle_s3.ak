//// S3 — the admin. The wallet's `admin` credential is this script, so it runs
//// as a withdraw-0 script on Publish, on Close and on UpdatePermissions.
////
//// Rules (spec 21.2, 23.1, 23.2, 24.1, 24.2, 25.1, 25.2, 18.2):
//// - every member signs on EVERY invocation, checked before any datum is read;
//// - the member list comes from this script's parameter, never from a datum;
//// - the wallet UTxO is located by the index in the redeemer, and it must carry
////   exactly one NFT under the policy that is its own address credential;
//// - the datum's member set must equal the parameter as a set;
//// - on Close in the aborted state the remaining value is split by the 18.2
////   formula with the wallet's min-ADA taken off the top into order[0];
//// - on Close the NFT is burned (the burn path of 23.2).

use aiken/collection/dict
use aiken/collection/list
use aiken/collection/pairs
use aiken/crypto.{ScriptHash, VerificationKeyHash}
use cardano/address.{
  Credential, Script, VerificationKey, from_script, from_verification_key,
}
use cardano/assets.{
  Assets, Lovelace, add, from_lovelace, lovelace_of, policies, tokens,
}
use cardano/certificate.{Certificate}
use cardano/transaction.{
  InlineDatum, Input, NoDatum, Output, OutputReference, Transaction, placeholder,
}
use circle.{
  Aborted, Active, CircleState, Counters, Status, entitlement,
}
use contracts_library/smart_wallet/types.{WalletDatum}

/// Everything S3 needs. Only the member list comes from the user.
pub type AdminConfig {
  /// The N member key hashes. No threshold: claims and payouts use the
  /// library's M-of-N floor, this script is all-or-nothing.
  members: List<VerificationKeyHash>,
  /// The wallet's own min-ADA, measured on preprod: one parameter, used by
  /// claims (S1) and by this Close arithmetic.
  min_ada: Lovelace,
}

pub type AdminRedeemer {
  Close { wallet_ix: Int }
  UpdatePermissions { wallet_ix: Int }
}

validator circle_s3(config: AdminConfig) {
  publish(_redeemer: Data, _certificate: Certificate, self: Transaction) {
    all_signed(self, config.members) && members_well_formed(config.members)
  }

  withdraw(redeemer: AdminRedeemer, _credential: Credential, self: Transaction) {
    // 24.1: the N-of-N check runs before any datum read.
    expect all_signed(self, config.members)
    when redeemer is {
      UpdatePermissions { .. } -> True
      Close { wallet_ix } -> close(self, config, wallet_ix)
    }
  }
}

// ------------------------------------------------------------------ close

fn close(self: Transaction, config: AdminConfig, wallet_ix: Int) -> Bool {
  let AdminConfig { members, min_ada } = config
  expect Some(wallet_input) = list.at(self.inputs, wallet_ix)
  expect Script(wallet_hash) = wallet_input.output.address.payment_credential
  expect InlineDatum(raw) = wallet_input.output.datum
  expect datum: WalletDatum = raw
  // exactly one spender: S1. S3 cannot be parameterized by S1's hash, because
  // S1 is parameterized by the wallet hash, which is parameterized by S3.
  expect [Pair(_, state_data)] = datum.spenders
  expect state: CircleState = state_data
  expect [Pair(_, counters_raw)] = datum.depositors
  expect counters: Counters = counters_raw
  and {
    single_nft(wallet_input, wallet_hash),
    is_same_set(state.order, members),
    burned(self.mint, wallet_hash),
    when state.status is {
      Active -> True
      Aborted ->
        sweep(
          self.outputs,
          state,
          counters.last_paid_round,
          lovelace_of(wallet_input.output.value),
          min_ada,
        )
      _ -> False
    },
  }
}

fn single_nft(input: Input, wallet_hash: ScriptHash) -> Bool {
  when tokens(input.output.value, wallet_hash) |> dict.to_pairs() is {
    [Pair(_, quantity)] -> quantity == 1
    _ -> False
  }
}

fn burned(mint: Assets, wallet_hash: ScriptHash) -> Bool {
  and {
    policies(mint) == [wallet_hash],
    when tokens(mint, wallet_hash) |> dict.to_pairs() is {
      [Pair(_, quantity)] -> quantity == -1
      _ -> False
    },
  }
}

/// The 18.2 / 25.2 split: the wallet's min-ADA comes off the top and joins
/// order[0]; the rest is split by each member's remaining entitlement; any
/// share below min-ADA is merged into order[0].
///
/// 18.2's small-balance cutoff says: when `left` plus the transaction's surplus
/// is below N * min-ADA, pay everything to order[0] and nothing to anyone else.
/// A validator cannot see the surplus (the stake refunds are not inputs it can
/// read), so the cutoff can only be applied to `left` alone. Applying it to
/// `left` alone as a requirement would divert members' shares to order[0]
/// whenever the surplus pushed the balance back over the line, so the branch is
/// permitted when `left` is below the line and never forced. Above the line it
/// is refused outright, because there the surplus cannot change the answer.
fn sweep(
  outputs: List<Output>,
  state: CircleState,
  counters: List<Int>,
  wallet_lovelace: Lovelace,
  min_ada: Lovelace,
) -> Bool {
  let members = state.order
  let n = list.length(members)
  let left = wallet_lovelace - min_ada
  let remaining =
    list.indexed_map(members, fn(index, _) {
      when list.at(state.claimed, index) is {
        Some(True) -> 0
        _ -> entitlement(counters, index, state.abort_round, state.installment)
      }
    })
  let total_remaining = list.foldl(remaining, 0, fn(value, acc) {
    value + acc
  })
  let shares =
    if total_remaining == 0 {
      list.map(members, fn(_) { left / n })
    } else {
      list.map(remaining, fn(value) { left * value / total_remaining })
    }
  let order0 = when list.head(members) is {
    Some(first) -> first
    None -> #"00000000000000000000000000000000000000000000000000000000"
  }
  let merged =
    list.foldl(
      list.indexed_map(shares, fn(index, share) {
        when list.at(members, index) is {
          Some(member) ->
            if member == order0 || share >= min_ada {
              0
            } else {
              share
            }
          None -> 0
        }
      }),
      0,
      fn(value, acc) { value + acc },
    )
  let own_share = when list.head(shares) is {
    Some(share) -> if share >= min_ada { share } else { 0 }
    None -> 0
  }
  // the reserve, plus whatever shares were merged into order[0]
  let order0_floor = own_share + merged + min_ada
  let small_regime = left < n * min_ada
  let only_members = list.all(outputs, fn(output) {
    list.any(members, fn(member) {
      output.address.payment_credential == VerificationKey(member)
    })
  })
  let order0_once = count_to(outputs, order0) == 1
  let order0_at_least = fn(floor: Int) {
    list.all(outputs, fn(output) {
      if output.address.payment_credential == VerificationKey(order0) {
        lovelace_of(output.value) >= floor
      } else {
        True
      }
    })
  }
  // Branch A: every other member with a payable share gets exactly that share,
  // a member whose share is below min-ADA gets nothing, and order[0] takes at
  // least its floor (it absorbs the reserve, the merged shares and the surplus).
  let shares_paid = and {
    order0_once,
    order0_at_least(order0_floor),
    list.all(
      list.indexed_map(members, fn(index, member) { Pair(member, index) }),
      fn(pair) {
        let member = pair.1st
        let share = when list.at(shares, pair.2nd) is {
          Some(share) -> share
          None -> 0
        }
        if member == order0 {
          True
        } else if share < min_ada {
          count_to(outputs, member) == 0
        } else {
          count_to(outputs, member) == 1 && list.all(
            outputs,
            fn(output) {
              if output.address.payment_credential == VerificationKey(member) {
                lovelace_of(output.value) == share
              } else {
                True
              }
            },
          )
        }
      },
    ),
  }
  // Branch B: 18.2's small-balance cutoff, permitted only below the line.
  let all_to_order0 = and {
    small_regime,
    order0_once,
    order0_at_least(wallet_lovelace),
    list.all(members, fn(member) {
      member == order0 || count_to(outputs, member) == 0
    }),
  }
  and { only_members, shares_paid || all_to_order0 }
}

fn count_to(outputs: List<Output>, member: VerificationKeyHash) -> Int {
  list.count(outputs, fn(output) {
    output.address.payment_credential == VerificationKey(member)
  })
}

// --------------------------------------------------------------- members

fn all_signed(self: Transaction, members: List<VerificationKeyHash>) -> Bool {
  list.all(members, fn(member) { list.has(self.extra_signatories, member) })
}

fn members_well_formed(members: List<VerificationKeyHash>) -> Bool {
  and {
    !list.is_empty(members),
    list.length(list.unique(members)) == list.length(members),
  }
}

/// Sets, not bytes (23.1): order is a permutation of the member list.
fn is_same_set(
  order: List<VerificationKeyHash>,
  members: List<VerificationKeyHash>,
) -> Bool {
  list.length(order) == list.length(members)
    && list.length(list.unique(order)) == list.length(order)
    && list.all(order, fn(member) { list.has(members, member) })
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
const ada = 1_000_000
const min_ada = 2 * ada
const installment = 100 * ada

fn config() -> AdminConfig {
  config_with(min_ada)
}

fn config_with(min_ada: Lovelace) -> AdminConfig {
  AdminConfig { members: [alice, bob, carol], min_ada }
}

fn circle_state(claimed: List<Bool>, abort_round: Int, status: Status) -> CircleState {
  CircleState {
    round: abort_round,
    order: [alice, bob, carol],
    installment,
    period_ms: 86_400_000,
    start_ms: 1_000_000_000,
    grace_ms: 3_600_000,
    status,
    abort_round,
    claimed,
  }
}

fn datum(state: CircleState, counters: List<Int>) -> WalletDatum {
  let state_data: Data = state
  let counters_data: Data = Counters { last_paid_round: counters }
  WalletDatum {
    spenders: [Pair(s1_hash, state_data)],
    depositors: [Pair(s2_hash, counters_data)],
  }
}

fn wallet_input(state: CircleState, counters: List<Int>, lovelace: Int) -> Input {
  Input {
    output_reference: OutputReference {
      transaction_id: #"0000000000000000000000000000000000000000000000000000000000000004",
      output_index: 0,
    },
    output: Output {
      address: from_script(wallet_hash),
      value: from_lovelace(lovelace) |> add(wallet_hash, token_name, 1),
      datum: InlineDatum(datum(state, counters)),
      reference_script: None,
    },
  }
}

fn burn() -> Assets {
  from_lovelace(0) |> add(wallet_hash, token_name, -1)
}

fn pay(member: VerificationKeyHash, lovelace: Int) -> Output {
  Output {
    address: from_verification_key(member),
    value: from_lovelace(lovelace),
    datum: NoDatum,
    reference_script: None,
  }
}

fn run_close(
  state: CircleState,
  counters: List<Int>,
  wallet_lovelace: Int,
  outputs: List<Output>,
  signers: List<VerificationKeyHash>,
  mint: Assets,
) -> Bool {
  run_close_with(config(), state, counters, wallet_lovelace, outputs, signers, mint)
}

fn run_close_with(
  config: AdminConfig,
  state: CircleState,
  counters: List<Int>,
  wallet_lovelace: Int,
  outputs: List<Output>,
  signers: List<VerificationKeyHash>,
  mint: Assets,
) -> Bool {
  circle_s3.withdraw(
    config,
    Close { wallet_ix: 0 },
    Script(#"e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1"),
    Transaction {
      ..placeholder,
      inputs: [wallet_input(state, counters, wallet_lovelace)],
      outputs,
      extra_signatories: signers,
      mint,
    },
  )
}

const all_sign = [alice, bob, carol]

test close_splits_the_remaining_entitlements() {
  run_close(
    circle_state([True, True, False], 1, Aborted),
    [1, 1, 1],
    102 * ada,
    [pay(alice, 2 * ada), pay(carol, 100 * ada)],
    all_sign,
    burn(),
  )
}

test close_splits_exactly_when_the_wallet_holds_the_reserve_and_the_entitlements() {
  // 2 ADA reserve + three 100 ADA entitlements. left = 300 ADA, so each member
  // gets exactly one entitlement and order[0] gets the reserve plus its own
  // share: nothing is shifted from one member to another.
  run_close(
    circle_state([False, False, False], 1, Aborted),
    [1, 1, 1],
    302 * ada,
    [pay(alice, 102 * ada), pay(bob, 100 * ada), pay(carol, 100 * ada)],
    all_sign,
    burn(),
  )
}

test fail_close_clips_a_share_to_the_reserve() fail {
  // Same vault, but order[0] takes one lovelace out of bob's share.
  run_close(
    circle_state([False, False, False], 1, Aborted),
    [1, 1, 1],
    302 * ada,
    [pay(alice, 102 * ada + 1), pay(bob, 100 * ada - 1), pay(carol, 100 * ada)],
    all_sign,
    burn(),
  )
}

// ---- properties over a grid
//
// The accepting side of the sweep's invariants, over a grid rather than one
// case: members' shares stay exact while order[0] absorbs any surplus, and a
// vault with nothing left to claim splits what remains evenly.

test close_keeps_every_share_exact_across_a_grid_of_surpluses() {
  // left is split in proportion to the remaining entitlements, so a surplus in
  // the wallet raises every member's share; order[0] keeps the reserve and the
  // integer-division remainder, and no member's share is clipped.
  list.all([0, 1, 999, 1_000_000, 7_000_000], fn(surplus) {
    let wallet_lovelace = 302 * ada + surplus
    let left = wallet_lovelace - min_ada
    let share = left * 100 * ada / (300 * ada)
    run_close(
      circle_state([False, False, False], 1, Aborted),
      [1, 1, 1],
      wallet_lovelace,
      [
        pay(alice, min_ada + share + left - 3 * share),
        pay(bob, share),
        pay(carol, share),
      ],
      all_sign,
      burn(),
    )
  })
}

test close_with_nothing_claimable_splits_evenly_across_a_grid_of_balances() {
  list.all([302 * ada, 302 * ada + 1, 305 * ada, 600 * ada], fn(wallet_lovelace) {
    let left = wallet_lovelace - min_ada
    let share = left / 3
    run_close(
      circle_state([True, True, True], 1, Aborted),
      [1, 1, 1],
      wallet_lovelace,
      [
        pay(alice, min_ada + share + left - 3 * share),
        pay(bob, share),
        pay(carol, share),
      ],
      all_sign,
      burn(),
    )
  })
}

test close_gives_the_surplus_to_order0() {
  run_close(
    circle_state([True, True, False], 1, Aborted),
    [1, 1, 1],
    102 * ada,
    [pay(alice, 4 * ada), pay(carol, 100 * ada)],
    all_sign,
    burn(),
  )
}

test close_sends_dust_to_order0() {
  run_close(
    circle_state([True, True, True], 1, Aborted),
    [1, 1, 1],
    32 * ada / 10,
    [pay(alice, 32 * ada / 10)],
    all_sign,
    burn(),
  )
}

test fail_close_with_one_member_missing() fail {
  run_close(
    circle_state([True, True, False], 1, Aborted),
    [1, 1, 1],
    102 * ada,
    [pay(alice, 2 * ada), pay(carol, 100 * ada)],
    [alice, bob],
    burn(),
  )
}

test fail_close_pays_a_non_member() fail {
  run_close(
    circle_state([True, True, False], 1, Aborted),
    [1, 1, 1],
    102 * ada,
    [pay(alice, 2 * ada), pay(carol, 100 * ada), pay(stranger, 1 * ada)],
    all_sign,
    burn(),
  )
}

test fail_close_off_by_one_lovelace() fail {
  run_close(
    circle_state([True, True, False], 1, Aborted),
    [1, 1, 1],
    102 * ada,
    [pay(alice, 2 * ada), pay(carol, 100 * ada - 1)],
    all_sign,
    burn(),
  )
}

test fail_close_sends_the_surplus_to_another_member() fail {
  run_close(
    circle_state([True, True, False], 1, Aborted),
    [1, 1, 1],
    102 * ada,
    [pay(alice, 2 * ada), pay(carol, 102 * ada)],
    all_sign,
    burn(),
  )
}

test fail_close_without_the_burn() fail {
  run_close(
    circle_state([True, True, False], 1, Aborted),
    [1, 1, 1],
    102 * ada,
    [pay(alice, 2 * ada), pay(carol, 100 * ada)],
    all_sign,
    from_lovelace(0),
  )
}

test fail_close_when_the_datum_has_another_member_set() fail {
  let other = CircleState {
    ..circle_state([True, True, False], 1, Aborted),
    order: [alice, bob, stranger],
  }
  run_close(
    other,
    [1, 1, 1],
    102 * ada,
    [pay(alice, 2 * ada), pay(stranger, 100 * ada)],
    all_sign,
    burn(),
  )
}

test close_while_active_needs_only_the_signatures() {
  run_close(
    circle_state([False, False, False], -1, Active),
    [-1, -1, -1],
    102 * ada,
    [pay(alice, 102 * ada)],
    all_sign,
    burn(),
  )
}

test close_pays_members_when_the_wallet_is_below_n_min_ada() {
  // left = 7 ADA is below N * min-ADA = 9 ADA, but the transaction's surplus is
  // invisible to the validator, so paying each member its share must be allowed.
  run_close_with(
    config_with(3 * ada),
    circle_state([True, False, False], 1, Aborted),
    [1, 1, 1],
    10 * ada,
    [
      pay(alice, 3 * ada),
      pay(bob, 7 * ada / 2),
      pay(carol, 7 * ada / 2),
    ],
    all_sign,
    burn(),
  )
}

test close_below_the_line_may_give_everything_to_order0() {
  run_close_with(
    config_with(3 * ada),
    circle_state([True, False, False], 1, Aborted),
    [1, 1, 1],
    10 * ada,
    [pay(alice, 10 * ada)],
    all_sign,
    burn(),
  )
}

test fail_close_all_to_order0_when_the_wallet_covers_every_member() fail {
  // left = 100 ADA, N * min-ADA = 6 ADA: the cutoff cannot apply, so carol's
  // exact share may not be handed to order[0].
  run_close(
    circle_state([True, True, False], 1, Aborted),
    [1, 1, 1],
    102 * ada,
    [pay(alice, 102 * ada)],
    all_sign,
    burn(),
  )
}
