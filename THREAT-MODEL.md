# Threat model

What an attacker can try against a Gameya vault, what stops it, and where the
stopping is a test rather than a paragraph. Section numbers refer to the
protocol notes in [SPEC.md](SPEC.md). Every "refused" below is exercised by a
test in `on-chain/validators/` or by a build that the devnet suite expects to
fail.

## Who can do what

| Actor | Holds | Can |
| --- | --- | --- |
| Member | one signing key per member | sign deposits, payouts, aborts, claims and Close |
| Payer | any wallet | pay the fee of any transaction, and so trigger any action the rules allow |
| Outsider | nothing | build transactions that must be refused |

The circle has no administrator, no owner key and no upgrade path. The Settings
UTxO the wallet reads carries the M-of-N threshold, and this deployment
authorizes that UTxO with S3, so raising the threshold needs every member.

## Attacks, and what stops them

**1. Steal the pot by paying it to a different address.** A payout must pay
exactly `pot` lovelace to `order[round]` and nothing else may leave the wallet
(§3). Refused by `fail_payout_to_the_wrong_member` and by the grid that pins
the pot to the lovelace.

**2. Take the pot before everyone has paid.** Every counter must be at least
the round being paid (§3). Refused by `fail_payout_with_a_member_who_has_not_paid`
and by the devnet invariant that builds that payout and expects the build to
fail.

**3. Pay twice for one round.** A payout advances the state to `round + 1`, so
the same round cannot be paid again; the counters do not move on a payout, so
skipping a round leaves the state inconsistent. Refused by
`fail_payout_that_skips_a_round` and `fail_payout_that_moves_a_counter`.

**4. Deposit someone else's money, or more than one installment.** S2 requires
the member's own signature, the member's own index, and the wallet's lovelace to
rise by exactly one installment with native assets unchanged (§12.1, §14.1).
Refused by the S2 suite; the devnet suite also expects a second deposit in the
same round to fail.

**5. Forge a vault to redirect a Close.** S3 takes its signature set from its
own parameter, never from the datum, and it locates the wallet by the input
index in the redeemer and checks the NFT there (§21.2). A decoy datum therefore
cannot authorize a Close. Refused by `fail_close_when_the_datum_has_another_member_set`
and `fail_close_without_the_burn`.

**6. Close without every member.** S3 requires all N member signatures on every
invocation, before it reads any datum (§24.1). Refused by
`fail_close_with_one_member_missing`.

**7. Clip a member's share at Close.** Shares are exact, a share below the
minimum is never paid to that member, and the reserve is a parameter that
creation now guarantees is covered (§18.2, §25.2). Refused by
`fail_close_clips_a_share_to_the_reserve` and by the grid over surpluses. The
creation rule that closes the earlier gap is `fail_publish_with_a_first_output_below_min_ada`.

**8. Claim without an abort, or claim twice.** A claim requires status
`Aborted` and that member's flag clear, then sets it (§16.3). Refused by
`fail_claim_while_the_circle_is_active`, `fail_claim_twice` and, on the devnet,
by the same build failing.

**9. Claim more than the entitlement.** The amount is computed from the input
counters, not from anything the caller supplies (§19.3). Refused by
`fail_claim_with_the_wrong_amount`, and the devnet suite expects a claim for one
installment when two are owed to fail.

**10. Force an abort of a fully paid round.** This one is not prevented. Anyone
can let a round's window lapse and abort, and the members then claim their
contributions back instead of the scheduled payout arriving. It is a deliberate
trade: a simple rule that is always true beats a rule that needs a human to
judge fairness (§11). The cost is bounded, because an abort moves no value.

**11. Grief a claim with the minimum-ADA rule.** A share below the minimum is
never paid to its member; it stays in the wallet for the Close sweep, where it
joins order[0]'s output. No value is destroyed, but a member with a small
entitlement cannot take it out individually.

**12. Spend a stray UTxO at the wallet address.** The wallet input is found by
the NFT, a second input at the same credential is refused, and the payout's
output check pins what leaves the wallet (§3). Refused by
`fail_payout_that_routes_a_stray_utxo_to_a_member`.

**13. Replay a Close.** The NFT is burned, the wallet UTxO is spent and the S1
and S2 credentials are deregistered in the same transaction, so there is no
second copy of the state to close.

## Limits this design accepts

- No pause, no expulsion, no key recovery. Losing one member key blocks Close
  and any N-of-N action; losing enough keys blocks the Settings threshold.
- A member's address is fixed by their key. A script address that cannot
  receive would strand a claim, and creation does not check the address type.
- Deposits are accepted after an abort and are refundable (§19.4). That keeps
  the vault solvent, but it means an abort does not freeze the circle.
- The minimum-ADA parameter is measured per deployment, not derived by the
  script. Creation now refuses a vault that holds less than the parameter, so
  the reserve can never clip a share; a parameter set above the true minimum
  still leaves the difference in order[0]'s output, which is the rule of §25.2.
- The frontend reads Preprod and does not sign. There is no hosted wallet flow.
- The code has not been audited by a third party. What it has is the test suite
  described here, the Preprod evidence in the README, and this document.
