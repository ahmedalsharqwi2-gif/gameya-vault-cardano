# Gameya Vault protocol notes

These notes describe the shipped implementation and retain the section numbers cited in the validators. The rotating-circle design predates the coding window; the individual validators and integration tests were implemented during it. This is a description of the code, not an audit or production guarantee.

## 12.1, 12.2 and 14.1: funding

There is exactly one depositor entry, S2. S2 requires the member's own signature, derives the permitted amount from S1's input state, and requires the wallet's lovelace to rise by exactly one installment, with its native assets unchanged. The given member's counter must advance by one without passing the current or last scheduled round. No other counter changes. Deposits do not invoke S1 as a withdrawal.

## 12.3 and 14.2: spend authorization and payout

Payout, abort and claim take the wallet's M-of-N authorization from its Settings UTxO and run S1. Payout needs a finite validity interval inside the round's window, every counter at least at that round, and one ADA-only pot payment to the scheduled member. The wallet loses exactly the pot in lovelace, retains all native assets, leaves counters unchanged and advances the round. Non-wallet inputs fund fees; ordinary change is allowed. A Settings instance authorized by S3 takes all N signatures to change, but the protocol does not freeze M at creation.

## 12.6, 14.4 and 25.1: creating an instance

A seed UTxO makes NFT minting one-shot. S1 and S2 validate the initial state and counter vector on script registration. The vault starts Active at round 0 with all counters and the abort round at -1, all claimed flags false and an installment at least equal to the configured minimum. The order must be a permutation of the members. S3 registration and the Close/permission authorization it provides take every member's signature; create invokes S3 and likewise takes every member's signature. Anyone can set up an instance for their own keys; there is no authoritative registry.

## 15.1, 15.2, 16.1 and 24.6: datum layout

The wallet datum has exactly one spender entry for S1's circle state and one depositor entry for S2's counters. The circle state includes the round, ordered member keys, installment, start, period, grace, status, abort round and a fixed-width claimed vector. The spend path reads counters from the input's depositor entry, not from an output that the transaction can propose. The shipped S2 can read S1's input state, but its deposit rule does not reject the Aborted state.

## 16.2: abort

The lower validity bound must be strictly past the current round's end including grace. Exactly one wallet input is consumed and the continuation keeps its full value. S1 records `Aborted` and the abort round. A fully funded round can still be aborted after its window; a late payout is not allowed.

## 16.3, 18.2 and 19.4: individual claims

A claim pays exactly the entitlement to the named member if it is at least the configured minimum, the status is Aborted and that flag was not already set. The entitlement is based on recorded contributions that did not go into a completed payout. S1 sets exactly that member's claimed flag and keeps the counters and native assets. A late deposit still adds the full installment and advances the applicable counter. It does not clear a claimed flag; after a claim, value that remains belongs to the Close calculation. As implemented in `circle_s1.ak`, a claim also allows the fee payer's own change output, with the same bound a payout uses: exactly one output pays the entitlement in lovelace to the named member and no native asset, and the lovelace in outputs outside the wallet is at most the lovelace in inputs outside the wallet plus the entitlement, so no wallet value can reach any other output.

## 18.1, 18.2 and 25.2: aborted Close

Close consumes the wallet. Let `left` be its lovelace less the configured minimum kept as a reserve for the first member. Split `left` in proportion to remaining, unclaimed entitlements, or equally if their sum is zero. Pay the other members their exact shares only where those shares reach the configured minimum. The first member gets at least the reserve and the first-member share and merged shares the script computes, and receives the surplus. In the small-balance case the implementation permits all value to go to the first member when `left < N × minAda`; it does not force that branch, since transaction surplus is not available to the script's cutoff. Every regular output must go to a member and the first member must have exactly one output. Active Close instead relies on every member's consent and does not prescribe distribution.

## 21.2, 22.1, 23.1, 23.2, 24.1 and 24.2: admin and burn

S3 first checks all N signatures against its applied member list. It contains no threshold M. Close identifies the wallet by its final ledger input index, checks the NFT and compares datum members as a set with the configured members. The smart-wallet Close path requires that NFT to be burned; S3 checks one negative-one mint under the wallet policy and no other mint. The close transaction deregisters S1 and S2. No transfer fallback is implemented. `UpdatePermissions` also needs all N signatures. An S3 hash can repeat across vaults with identical applied members and minimum.

## Limits

The deployment is Cardano Preprod, with test ADA. The protocol has no pause switch, member expulsion or key-recovery process. Losing enough keys blocks the Settings threshold; losing any member key blocks N-of-N actions. The README records chain evidence for the exercised paths and the specific deployments. The compiled script parameter is not a general guarantee of the ledger minimum for every output shape or future epoch.
