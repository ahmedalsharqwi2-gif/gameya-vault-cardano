# gameya-vault

**A جمعية (gameya) on Cardano: a rotating savings circle where the pot is real and the rules are enforced by the chain.**

A gameya is the savings circle most Egyptian households already run: a fixed group pays an instalment every round, and one member takes the whole pot each round until everyone has had it. It works because everyone trusts the person holding the money. This project replaces that trust with a validator: members deposit on-chain, the payout order is fixed at creation, and a member who stops paying can be removed by the others instead of the circle collapsing.

Built for the Cardano DevX Hackathon, 10-13 December 2026, with [cardano-init](https://github.com/input-output-hk/cardano-init) and [ContractsLibrary](https://github.com/input-output-hk/contracts-library).

## Status

Honest state of the repository, kept current. Last updated 10 December 2026.

### Built and tested, on-chain

Four validators, 63 of our own tests. `aiken check` reports **70 checks, 0 errors, 4 warnings** (the other 7 are the cardano-init scaffold's own tests). Those are unit tests against a mocked transaction; the devnet suite below is what proves the same rules on a chain.

| validator | what it enforces | tests |
| --- | --- | --- |
| `smart_wallet` | one script serving as both the wallet's spending validator and its NFT policy; dispatches to the library's own spend, deposit, close and mint checks, so a spend needs the M-of-N floor from the settings UTxO and every delegated spender invoked, a deposit only adds value, and a close needs the admin and the burn | 8 |
| `circle_s1` | the circle state machine: a payout only inside the round's window, only when every member has paid up to that round, exactly the pot to `order[r]`, nothing else leaving, counters untouched; abort only after the window closes unpaid; a claim only while aborted, once per member, exactly the entitlement | 29 |
| `circle_s2` | the depositor: one exact instalment in lovelace, the depositor's own signature, `round == counter + 1` (no skipping, no paying twice), `round <=` the circle's current round (no paying in advance), and only the depositor's own counter moving | 13 |
| `circle_s3` | the admin: every member signs on every invocation before any datum is read, the member list comes from the parameter and never from a datum, the NFT must be burned, and the Close sweep of spec 18.2/25.2 with the wallet's min-ADA reserved off the top into `order[0]` | 13 |

The state layout follows the frozen spec's v5.2+ split: the circle state is S1's own entry in the wallet datum's `spenders` map, the per-member counters are the single depositor entry (S2), and S1 reads the counters from the wallet **input** datum (spec 16.1, 24.6).

### Continuous integration

`.github/workflows/ci.yml` runs `just build` and `just test` on every push, with the devnet step made mandatory (`CARDANO_INIT_REQUIRE_DEVNET=1`) so a missing devnet fails the run instead of skipping quietly. `just build` compiles the validators and regenerates `blueprint/plutus.json`, so the blueprint in the tree is the one the current source produces.

The devnet step starts a throwaway Yaci devnet and runs two things against it: `devnet/integration.test.mjs`, which checks that the Blockfrost-compatible indexer serves a latest block and that the blueprint parses, and then the off-chain suite with `VAULT_E2E=1`, which is the whole protocol. That suite is twelve unit tests plus two devnet tests: the circle from launch to payout, then a second and a third vault carrying the abort, the claim and the deposit that must be refused, and a Settings instance whose threshold can only be changed when every member signs. A green run means those transactions were accepted by a node, not that a script was type-checked.

This repository's run history starts with its first commit. Before it, the same tree ran on a private working repository: green on the generated cardano-init template alone (commit `1f0ef74`), then green with S1 in the tree (commit `2108571`), and one failure on an abandoned v4 deposit design (commit `9c5553a`) that was removed in the next commit. Those runs are not linked here, because that repository is retired; the runs that count are the ones in this repository's Actions tab.

The first green run in this repository was [run 3](https://github.com/ahmedalsharqwi2-gif/gameya-vault-cardano/actions/runs/48553450532) on commit `1a9127b`, and the run on `f35f343` is green too: https://github.com/ahmedalsharqwi2-gif/gameya-vault-cardano/actions/runs/48554795171 . Both are `aiken check` at 63 checks and 0 errors, the off-chain suite at 12 tests, and the devnet step running rather than skipping. [Run 1](https://github.com/ahmedalsharqwi2-gif/gameya-vault-cardano/actions/runs/48552971267) on `86f392a` failed, on the template's gift-card devnet test, which was removed in `1a9127b`.

### What is built, and what is not

- Off-chain transaction builders: all six actions are built. `off-chain/src/vault-tx.ts` has `createVaultParts`, `depositParts`, `payoutParts`, `abortParts`, `claimParts` and `closeVaultParts`, and `off-chain/src/vault.ts` derives the four scripts and their addresses from the vault's parameters.
- A devnet end-to-end test: `off-chain/src/vault.integration.test.ts` drives a Yaci devnet through the whole protocol, and `off-chain/src/settings-auth.integration.test.ts` proves the Settings authority. Both run in `ci.yml` on every push, and both pass.
- Preprod deployment, and therefore the script addresses and policy IDs this README is required to list.
- The frontend, and the pitch.

**Twenty transactions have confirmed on a Yaci devnet, and none on preprod.** The devnet suite submits, signs and confirms: the Settings launch, the publish of the wallet script and S3 as reference scripts, the create, a deposit from each member, round 0's payout, then on a second vault the abort and a claim, then on a third vault two rounds of deposits and payouts and the deposit for the round after the last one, which the build refuses. The Settings test confirms four more: the registration of S3's stake credential, the launch of an instance authorized by S3, a proposal to change its value and the apply that makes it current. So the library assumptions the design rests on are now seen by a node: that the wallet lets the depositor list be exactly `[S2]`, that a spender can carry mutable state, and that datum and redeemer visibility work as the library's helpers assume. Preprod is still unproven, and its slot config, its min-ADA and its addresses are the three things that can still move.

## What this is judged against

The protocol specification this build follows is the author's own document and is not in this repository. What follows is a summary, in my own words, of the requirements the code implements, with the section numbers the validators' comments cite at each check.

- **12.2 — the depositor list is exactly `[S2]`.** Only the depositor script may add money to the vault. That rests on the library, so it has to be verified on preprod; if the library cannot express it, the README and the pitch say the funding claim falls, and no code rests on the assumption.
- **15.2 — the state split.** The circle state is S1's entry in the wallet datum's `spenders` map and the per-member counters are S2's entry in its `depositors` map. 15.2(b) records that S2 cannot read S1's status; how that is settled is under [Two points the spec left open](#two-points-the-spec-left-open-and-how-they-are-settled).
- **18.2 — exactness.** A payout is exactly the pot to `order[r]`, and nothing else leaves the wallet. At Close, shares are computed from what the wallet holds after its own min-ADA is reserved; a share below min-ADA is never paid as an output but merges into `order[0]`'s; if everything left is below N × min-ADA it all goes to `order[0]`; a claim whose entitlement is below min-ADA fails and the money waits for the Close sweep. The consequence is recorded too: an installment below min-ADA makes every payout fail, so creation rejects it.
- **19.4 — a deposit after an abort is accepted.** S2 cannot see the circle's status, so the deposit lands; the wallet's value rises by exactly the installment, so the vault stays solvent; and that member's entitlement rises by one installment. It is not a second claim: the claimed flag is one-time, and a deposit after that member has claimed goes to the Close sweep.
- **19.5 — Close while the circle is Active.** The library's close path does not constrain where the money goes in that case. Accepted, because Close needs every member's signature: the protection there is the signatures, not the code.
- **24.6 — where the counters live.** The counters are S2's entry in the wallet datum's `depositors` map, and S1 reads them from the wallet **input** datum on payout, abort and claim, never from the output.
- **25.2 — the wallet's own min-ADA is reserved off the top.** `left` is the wallet input's lovelace minus the wallet's own min-ADA, and that reserve joins `order[0]`'s output along with the merged shares, so `order[0]`'s output stays valid even when its own share is zero. The min-ADA parameter is measured from the wallet output as it actually exists on preprod: script address, inline datum and the NFT.

## Known limitations

Named here before a reviewer finds them.

What the vault does not defend against at all, in four lines:

- **The threshold comes from the Settings instance the vault reads, and this deployment authorizes that instance with S3**, so changing it takes every member's signature. An instance launched with a key credential instead leaves the threshold with that key, and the vault cannot tell the difference. The off-chain code supports both; the deployment this README describes uses S3, and `off-chain/src/settings-auth.integration.test.ts` is the proof of it.
- **Anyone can launch a vault.** The scripts are parameterized by a seed UTxO, a member list and a min-ADA figure, and there is no registry: a stranger can deploy an identical vault with their own members. Only the members of a given vault are protected inside it, and the settings token name does not make one instance authoritative over another.
- **A member who loses every key past the threshold loses their money**, and Close needs all N keys, so one lost key blocks Close and whatever the claims did not take stays in the vault.
- **Nothing freezes a running vault.** Library v0.1.0's wallet config has no pause flag, so there is no way to stop a circle that is misbehaving.

- **Close while the circle is Active does not constrain the outputs.** The library's close path puts no rule on where the money goes in that case, so the protection is that every member must sign (spec 19.5). In the aborted state the sweep is enforced by `circle_s3`.
- **Key loss.** A claim needs M of N signatures, so up to N minus M keys can be lost and the money is still claimable. Close needs all N, so one lost key blocks Close and whatever the claims did not take stays in the vault.
- **A deposit after an abort is accepted** and is refundable, but it does not restart the circle (spec 19.4).
- **The small-balance cutoff can only see the wallet's own value.** Spec 18.2's cutoff includes the transaction's surplus, and a validator cannot see the surplus, so `circle_s3` applies the cutoff to the wallet input's lovelace alone: below N x min-ADA, giving everything to `order[0]` is permitted but not required, and above the line it is refused. Every member signs a Close, so the wider permission cannot move money without all of them.
- **Dust drifts to `order[0]`.** An entitlement below the wallet's min-ADA cannot be claimed at all; it stays in the wallet and is swept to `order[0]` at Close.
- **What has and has not confirmed on a chain.** On a Yaci devnet, every action the protocol has confirmed, twenty transactions in one run: the Settings launch, the publish of the wallet script and S3 as reference scripts, the create, a deposit from each member, round 0's payout, then on a second vault the abort and a claim, then on a third vault two rounds of deposits and payouts. No preprod transaction has been submitted, so the ledger-side facts that only preprod settles are open: the real slot config, the measured min-ADA, and the addresses.
- **What the refused deposit proves, and what it does not.** The suite ends by building a deposit for the round after the last one, with every counter at the last round, and asserting that the build is refused. The refusal does not name which condition inside S2 rejected it. What ties it to the last-round bound is the rest of the same run: that vault accepted the deposits that walked the counters to the last round, so every other condition in that deposit holds, and S2's own unit test pins `round < length(order)` as the bound that fails.
- **The builder's budget is the ledger's charge.** Each transaction prints the execution units the builder evaluated and the units the indexer recorded for the confirmed hash, and they are equal on every transaction, so the estimates that gated the builds are the ones the chain charged. For scale, on a two-member vault: a deposit is 9,612 bytes and 651,238 lovelace in fees, round 0's payout is 12,196 bytes and 803,389 lovelace, the abort 12,125 bytes and 767,712 lovelace, and a claim 12,190 bytes and 803,121 lovelace.
- **The S3 hash is reproducible from two public values.** S3 is parameterized by the member list and the min-ADA figure alone, so anyone can recompute the applied hash from those two things and check it against the blueprint, without trusting whoever deployed it. That is also why two vaults with the same members share one S3 instance and one stake credential, which is why the second vault's publish registers no second credential.
- **A payout or claim allows the fee payer's change output.** The rule is not "exactly one output that is not the wallet", which no real payout can satisfy because the payer always has change. A payout requires one output paying exactly the pot in lovelace and no native asset to `order[round]`, and it bounds the lovelace in non-wallet outputs by the lovelace in non-wallet inputs plus the pot, so the only wallet value reaching any other output is the pot itself. A claim has the same shape with the entitlement in place of the pot. An abort moves the state and no value: the wallet output must hold exactly what the wallet input held, and the fee comes from a non-wallet input. All three also require exactly one input at the wallet's payment credential, so a second UTxO sitting at the wallet address cannot be swept into the same transaction.
- **The library's pause does not gate the circle.** The Settings instance the wallet reads carries the member list and the M-of-N threshold; library v0.1.0's wallet config has no pause flag, so nothing in the protocol can freeze a running vault. The scaffold's gift card example did have one, which is where the earlier draft of this README got the idea.
- **Close while Active constrains outputs only through the signatures.** The code does not check where the money goes in that case; every member signing is the whole of the protection (spec 19.5).
- **min-ADA is not measured on preprod yet.** It is a parameter of S1 and S3, not a literal, and the claim and Close thresholds both depend on it. Until it is measured on preprod and set, those thresholds are a placeholder. This is an explicit unknown, not a silent default. The figure on the Yaci devnet, for a two-member vault datum, is 1,827,440 lovelace; preprod's own figure is what counts and has not been taken.

## Two points the spec left open, and how they are settled

Both were put to the specification's author and confirmed on 10 December 2026. The code implements them as designed, not as a guess.

- **S2 reads S1's state.** S2 is parameterized by S1's script hash and reads the circle's `order`, `round` and `installment` from S1's state, so it can refuse a payment in advance or one to a member who is not in the rotation. The spec sentence in 15.2(b) saying S2 cannot see the status is stale; reading the state does not conflict with 15.2(b)'s rule or with 19.4, which requires a deposit after an abort to be accepted and refundable, and it still is.
- **Close lets `order[0]` take at least its floor, not an exact figure.** The surplus from stake unregistration refunds cannot be derived from the datum and redeemer inside the validator, so `order[0]`'s output is a lower bound and it absorbs the rest. Every other member's output is exact, so nothing can be diverted to a non-member.

One structural note for anyone reading the parameters: S3 cannot be parameterized by S1's hash, because S1 is parameterized by the wallet hash, which is parameterized by S3 (it is the wallet's admin). S3 therefore reads the circle state from the wallet datum's single spender entry and requires that there be exactly one.

The circle state is not frozen at creation: `UpdatePermissions` can rewrite the wallet's delegated scripts when every member signs, and the circle's own state changes on every round. Nothing in this repository treats it as immutable.

## Team

Solo entry: **Ahmed Alsharqwi**.

## Build

```bash
just build    # build every component, on-chain first so the blueprint exists
just test     # run the whole suite; requires a devnet for the integration test
```

The devnet test needs the Yaci DevKit (`npm install -g @bloxbean/yaci-devkit`) and passes vacuously without it, so CI sets `CARDANO_INIT_REQUIRE_DEVNET=1` to make a missing devnet a failure rather than a green skip.


## Architecture

```
gameya-vault/
├── Justfile                    # Task orchestration
├── AGENTS.md                   # Guidance for AI coding agents (CLAUDE.md imports it)
├── on-chain/                   # Aiken
├── off-chain/                  # MeshJS (TypeScript)
├── devnet/                     # Yaci DevKit (TypeScript)
├── blueprint/                  # CIP-57 Plutus blueprint (drop or build plutus.json here)
├── spec/                       # Protocol specification (plain Markdown)
└── README.md
```

## Ours and the library's

This project builds on IOG's [contracts-library](https://github.com/input-output-hk/contracts-library) rather than reimplementing a smart wallet, so it matters which piece is whose.

| piece | whose | where |
| --- | --- | --- |
| the wallet's spend, deposit, close and mint checks; the M-of-N floor read from a Settings UTxO; the Settings validator itself | the library (`input-output-hk/contracts-library-aiken` v0.1.0, pre-release and unaudited) | `on-chain/build/packages/`, and precompiled inside `@contracts-library/meshjs` |
| `wallet.ak` | ours, and thin on purpose: one script that serves as both the wallet's spending validator and its NFT policy, dispatching to the library's checks | `on-chain/validators/wallet.ak` |
| the circle: state, counters, payout, abort, claim, the Close arithmetic, all-member signing | ours | `on-chain/lib/circle.ak`, `on-chain/validators/circle_s1.ak`, `circle_s2.ak`, `circle_s3.ak` |
| script derivation, transaction building, the CLI | ours | `off-chain/src/` |
| `giftcard.ak` and its tests | the cardano-init template's own example, untouched and not part of the vault | `on-chain/validators/giftcard.ak` |

## Quick Start

```bash
just build    # Build all components (on-chain first, so the blueprint exists)
just test     # Build the blueprint, then run every component's tests in order
just clean    # Remove build artifacts
```

## Development

`build`, `test`, and `clean` run from the top level. Some components also expose a long-running `dev` — a watch mode, a local devnet, or a REPL. Not every component has one (it's optional), so check with `just -f <dir>/Justfile --list` and run it directly, e.g. `just -f <dir>/Justfile dev`.

When a component provisions a local devnet, its `dev` writes the connection details into `.env` and the off-chain component connects to it automatically; with no local devnet it falls back to Demeter's Blockfrost-compatible API (needs `DEMETER_API_KEY`). You never wire this by hand — it follows the presence of `INDEXER_URL` in `.env`.

## On-chain: Aiken

The `on-chain/` directory holds the circle. The four validators are:

```
on-chain/lib/circle.ak              shared types: CircleState, Counters, helpers
on-chain/validators/wallet.ak       the smart wallet (spend + mint), library checks
on-chain/validators/circle_s1.ak    S1: payout, abort, claim, first state
on-chain/validators/circle_s2.ak    S2: the depositor and its counters
on-chain/validators/circle_s3.ak    S3: the admin, all members sign, Close sweep
```

```bash
just build-on-chain   # aiken build, writes blueprint/plutus.json
just test-on-chain    # aiken check, runs the 56 unit tests
```

The cardano-init scaffold's own `giftcard` example is still in `on-chain/validators/giftcard.ak` with its tests, which is why the check count is 63 rather than 56. It is the untouched template example: none of it is part of the vault, and it is kept only because the scaffold's devnet smoke test drives it.

## Off-chain: MeshJS

The `off-chain/` directory contains the transaction building and submission logic written in TypeScript.

```bash
just build-off-chain
just test-off-chain
```

## contracts-library (beta)

The wallet is a **ContractsLibrary smart wallet**: the vault's own validators do not decide who may move money, they hand that to the library. The wallet script is parameterized by a **Settings** reference (policy id and token name), and on every spend the library reads that Settings UTxO as a reference input to get its wallet config: the member key hashes and the M-of-N threshold. So the Settings instance has to exist before a vault does, and it has to be created with exactly the vault's members and floor.

The Settings validator ships precompiled in `@contracts-library/meshjs`, so it is not in `blueprint/plutus.json`. The scaffold's gift-card commands are still in `off-chain/Justfile` (`settings-init`, `create`, `pause`, `unpause`, `redeem`) because the template's devnet smoke test drives them; they act on the gift card, not on the vault.

The library is pre-release and not audited: its behavior and script hashes may change between v0.x versions.

## Devnet: Yaci DevKit

The `devnet/` directory runs a local throwaway chain via Yaci DevKit. `just test-integration` spins it up, runs an integration smoke test, and tears it down; `just -f devnet/Justfile dev` starts a persistent devnet that off-chain components connect to automatically (via `.env`).

```bash
just test-integration
```

## Network

The active network is controlled by a single variable, `CARDANO_NETWORK` in [`.env`](.env), which every component reads at runtime. It is set to **preprod**, the network the rules require the validators to be deployed to:

```bash
CARDANO_NETWORK=preprod
```
To target a different network, edit that one line to `preview`, `preprod`, or `mainnet` and re-run your component's `just` task. Public networks also require a [Demeter](https://demeter.run) API key for that network (`DEMETER_API_KEY`) — set it alongside `CARDANO_NETWORK` in `.env`.
