# gameya-vault

**A جمعية (gameya) on Cardano: a rotating savings circle where the pot is real and the rules are enforced by the chain.**

A gameya is a rotating savings circle familiar in Egypt. A fixed group pays an installment every round, and a different member takes the pot each time. Gameya Vault puts the pot, rotation order and contribution counters on Cardano. A missed contribution can lead to an abort and claims under the tested rules; this version does not replace or expel members.

Built for the Cardano DevX Hackathon, 10-13 December 2026, with [cardano-init](https://github.com/input-output-hk/cardano-init) and [ContractsLibrary](https://github.com/input-output-hk/contracts-library).

## Status

Honest state of the repository, kept current. Last updated 11 December 2026.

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

The devnet step starts a throwaway Yaci devnet and runs two things against it: `devnet/integration.test.mjs`, which checks that the Blockfrost-compatible indexer serves a latest block and that the blueprint parses, and then the off-chain suite with `VAULT_E2E=1` against that node. That suite is twelve unit tests plus two devnet tests: the circle from launch to payout, then a second and a third vault carrying the abort, the claim and the deposit that must be refused, and a Settings instance whose threshold can only be changed when every member signs. A green run means those transactions were accepted by a node, not that a script was type-checked.

This repository's run history starts with its first commit. Before it, the same tree ran on a private working repository: green on the generated cardano-init template alone (commit `1f0ef74`), then green with S1 in the tree (commit `2108571`), and one failure on an abandoned v4 deposit design (commit `9c5553a`) that was removed in the next commit. Those runs are not linked here, because that repository is retired; the runs that count are the ones in this repository's Actions tab.

The first green run in this repository was [run 3](https://github.com/ahmedalsharqwi2-gif/gameya-vault-cardano/actions/runs/48553450532) on commit `1a9127b`, and the run on `f35f343` is green too: https://github.com/ahmedalsharqwi2-gif/gameya-vault-cardano/actions/runs/48554795171 . Both are `aiken check` at 63 checks and 0 errors, the off-chain suite at 12 tests, and the devnet step running rather than skipping. [Run 1](https://github.com/ahmedalsharqwi2-gif/gameya-vault-cardano/actions/runs/48552971267) on `86f392a` failed, on the template's gift-card devnet test, which was removed in `1a9127b`.

### What is built, and what is not

- Off-chain transaction builders: all six actions are built. `off-chain/src/vault-tx.ts` has `createVaultParts`, `depositParts`, `payoutParts`, `abortParts`, `claimParts` and `closeVaultParts`, and `off-chain/src/vault.ts` derives the four scripts and their addresses from the vault's parameters.
- A devnet end-to-end test: `off-chain/src/vault.integration.test.ts` drives a Yaci devnet through create, deposit, payout, abort and claim, and `off-chain/src/settings-auth.integration.test.ts` proves the Settings authority. Both run in `ci.yml` on every push, and both pass.
- A two-member deployment on Cardano Preprod, with the addresses, applied script hashes and confirmed transactions below.
- A read-only frontend that reads the current vault and round-0 transaction evidence from Cardano Preprod. It does not connect a wallet or submit transactions.
- The business-model proposal is in [Pitch PDF](PITCH.pdf).

**Twenty transactions confirmed in the Yaci devnet suite.** The suite exercises Settings authorization, the round flow, abort and claim, and two rounds of a third vault. It also checks that the builder refuses a deposit for a round beyond the end of the rotation.

### Cardano Preprod deployment (10 December 2026)

Two test wallets used 5 tADA installments. The two deposits and the 10 tADA payout to the first member confirmed. The payout left the one GAMEYA NFT in the vault and advanced its datum to round 1, with counters `[0, 0]`. Abort, claim, Close and subsequent rounds were not exercised on Preprod. Nothing ran on mainnet.

| Component | Address or applied hash |
| --- | --- |
| Vault address | `addr_test1wq6epc62f3kv9eauxzkeujzul8s45d2xed8c5vwj6yawgrsj9v8wp` |
| Wallet script and NFT policy | `3590e34a4c6cc2e7bc30ad9e485cf9e15a3546cb4f8a31d2d13ae40e` |
| GAMEYA asset name (hex) | `47414d455941` |
| S1 (spend authorization) | `76c8c933cd73c2bd7ed1075bde977e7cb8cb856452b090a194ce8b47` |
| S2 (deposit authorization) | `312baa1186d9ca7fc355b1065dabe5ffe9e43d700d08d7a9dc1c5477` |
| S3 (admin and Settings authorization) | `70f2a76c012175a97959524847c8185313a3c8dad811bdc71d2608c2` |
| Settings address | `addr_test1wqqn22d34554454f8zkrahgkx0ln0vakt720uf4tgj8ng2ca9xz8z` |
| Settings script hash and NFT policy | `013529b1ad295ad2a938ac3edd1633ff37b3b65f94fe26ab448f342b` |
| Settings asset name (hex) | `73657474696e6773` |

| Confirmed Preprod action | Transaction hash |
| --- | --- |
| Register S3 stake credential | `79b95e5823f161bfb12e10c7faae8554a3e0c7d173665b716a38d29a8bcddbd9` |
| Launch Settings at threshold 2 | `e31e7225d1715cd3bd027b83685d01cca08ae596e357c81731f1683af5718c60` |
| Propose threshold 1 | `887d3ac46985e0b57d7db51e975669cde1ce2e58ca1e3b53e6619188d9fb92d5` |
| Apply threshold 1 | `c1f131ea15cfb10ccdfa8038be29c2a3ee7a099760a2c9b7fcbace668faf6653` |
| Publish final wallet and S3 references (outputs 0 and 1) | `d3e2bbef595b5215ebfae31ca898c70f18aa47a8209c1cd80beff7b19958b4d4` |
| Create vault | `2dd0543142ffdcdd0ac7bd67a98042d79573116d2862cbc84d8e625e746c2ca6` |
| Member 0 deposits 5 tADA | `8bfa7603cc253420735571bb5394696cfacdda9b8689d0d071c5d4f4adad7bbc` |
| Member 1 deposits 5 tADA | `5ecc05c5dca14dcd8e3dbeeadd870e400eaaa7f035c543063bb08ccccf024e39` |
| Round 0 pays 10 tADA to member 0 | `d383632a272928a2ce59cd61df0cb6dc3cd523d6002a81f8344a548bb1eae63b` |

**Settings timing.** The proposal validity window opened at 16:19:01 UTC and the proposal landed at 16:19:44. The 180-second validity window and 180-second apply delay put the earliest apply at 16:25:01. The harness waited for the chain tip to pass that time before building; apply landed at 16:26:18 (block 5,513,276), 77 seconds after eligibility. The resulting datum held threshold 1 with no pending proposal. This measures a successful apply after the delay, not an on-chain attempt before it.

**Minimum lovelace.** The vault output CBOR is 264 bytes on both create and payout (script address, inline datum and NFT). At 4,310 lovelace per byte in Preprod epoch 330, `(160 + 264) × 4,310 = 1,827,440 lovelace`. The ledger accepted exactly that amount in both outputs. The S1/S3 parameter baked into this test deployment is **2,000,000 lovelace**, a separate value that controls the installment floor, claim and sweep calculations. This test did not validate Close with that parameter.

Chain evidence: Koios Preprod [transaction info](https://preprod.koios.rest/api/v1/tx_info), [transaction CBOR](https://preprod.koios.rest/api/v1/tx_cbor), and [epoch parameters](https://preprod.koios.rest/api/v1/epoch_params).

## Implementation notes

The protocol specification this build follows is the author's own document and is not in this repository. What follows is a summary, in my own words, of the requirements the code implements, with the section numbers the validators' comments cite at each check.

- **12.2 — the depositor list is exactly `[S2]`.** Only the depositor script may add money to the vault. The two Preprod deposits used this library path; the Preprod run did not test every invalid deposit shape.
- **15.2 — the state split.** The circle state is S1's entry in the wallet datum's `spenders` map and the per-member counters are S2's entry in its `depositors` map. 15.2(b) records that S2 cannot read S1's status; how that is settled is under [Two points the spec left open](#two-points-the-spec-left-open-and-how-they-are-settled).
- **18.2 — exactness.** A payout is exactly the pot to `order[r]`, and nothing else leaves the wallet. At Close, shares are computed from what the wallet holds after its own min-ADA is reserved; a share below min-ADA is never paid as an output but merges into `order[0]`'s; if everything left is below N × min-ADA it all goes to `order[0]`; a claim whose entitlement is below min-ADA fails and the money waits for the Close sweep. The consequence is recorded too: an installment below min-ADA makes every payout fail, so creation rejects it.
- **19.4 — a deposit after an abort is accepted.** S2 cannot see the circle's status, so the deposit lands; the wallet's value rises by exactly the installment, so the vault stays solvent; and that member's entitlement rises by one installment. It is not a second claim: the claimed flag is one-time, and a deposit after that member has claimed goes to the Close sweep.
- **19.5 — Close while the circle is Active.** The library's close path does not constrain where the money goes in that case. Accepted, because Close needs every member's signature: the protection there is the signatures, not the code.
- **24.6 — where the counters live.** The counters are S2's entry in the wallet datum's `depositors` map, and S1 reads them from the wallet **input** datum on payout, abort and claim, never from the output.
- **25.2 — the wallet's own min-ADA is reserved off the top.** `left` is the wallet input's lovelace minus the wallet's own min-ADA, and that reserve joins `order[0]`'s output along with the merged shares, so `order[0]`'s output stays valid even when its own share is zero. The ledger minimum and the value baked into this test instance are reported separately above.

## Known limitations

Known limits of the current protocol.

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
- **What the refused deposit proves, and what it does not.** The suite ends by building a deposit for the round after the last one, with every counter at the last round, and asserting that the build is refused. The refusal does not name which condition inside S2 rejected it. What ties it to the last-round bound is the rest of the same run: that vault accepted the deposits that walked the counters to the last round, so every other condition in that deposit holds, and S2's own unit test pins `round < length(order)` as the bound that fails.
- **The builder's budget is the ledger's charge.** Each transaction prints the execution units the builder evaluated and the units the indexer recorded for the confirmed hash, and they are equal on every transaction, so the estimates that gated the builds are the ones the chain charged. For scale, on a two-member vault: a deposit is 9,612 bytes and 651,238 lovelace in fees, round 0's payout is 12,196 bytes and 803,389 lovelace, the abort 12,125 bytes and 767,712 lovelace, and a claim 12,190 bytes and 803,121 lovelace.
- **The S3 hash is reproducible from two public values.** S3 is parameterized by the member list and the min-ADA figure alone, so anyone can recompute the applied hash from those two things and check it against the blueprint, without trusting whoever deployed it. That is also why two vaults with the same members share one S3 instance and one stake credential, which is why the second vault's publish registers no second credential.
- **A payout or claim allows the fee payer's change output.** The rule is not "exactly one output that is not the wallet", which no real payout can satisfy because the payer always has change. A payout requires one output paying exactly the pot in lovelace and no native asset to `order[round]`, and it bounds the lovelace in non-wallet outputs by the lovelace in non-wallet inputs plus the pot, so the only wallet value reaching any other output is the pot itself. A claim has the same shape with the entitlement in place of the pot. An abort moves the state and no value: the wallet output must hold exactly what the wallet input held, and the fee comes from a non-wallet input. All three also require exactly one input at the wallet's payment credential, so a second UTxO sitting at the wallet address cannot be swept into the same transaction.
- **The library's pause does not gate the circle.** The Settings instance the wallet reads carries the member list and the M-of-N threshold; library v0.1.0's wallet config has no pause flag, so nothing in the protocol can freeze a running vault. The scaffold's gift card example did have one, which is where the earlier draft of this README got the idea.
- **Close while Active constrains outputs only through the signatures.** The code does not check where the money goes in that case; every member signing is the whole of the protection (spec 19.5).

## Two points the spec left open, and how they are settled

Both were put to the specification's author and confirmed on 10 December 2026. The code implements them as designed, not as a guess.

- **S2 reads S1's state.** S2 is parameterized by S1's script hash and reads the circle's `order`, `round` and `installment` from S1's state, so it can refuse a payment in advance or one to a member who is not in the rotation. The spec sentence in 15.2(b) saying S2 cannot see the status is stale; reading the state does not conflict with 15.2(b)'s rule or with 19.4, which requires a deposit after an abort to be accepted and refundable, and it still is.
- **Close lets `order[0]` take at least its floor, not an exact figure.** The surplus from stake unregistration refunds cannot be derived from the datum and redeemer inside the validator, so `order[0]`'s output is a lower bound and it absorbs the rest. Every other member's output is exact, so nothing can be diverted to a non-member.

One structural note for anyone reading the parameters: S3 cannot be parameterized by S1's hash, because S1 is parameterized by the wallet hash, which is parameterized by S3 (it is the wallet's admin). S3 therefore reads the circle state from the wallet datum's single spender entry and requires that there be exactly one.

The circle state is not frozen at creation: `UpdatePermissions` can rewrite the wallet's delegated scripts when every member signs, and the circle's own state changes on every round. Nothing in this repository treats it as immutable.

## Team

Solo entry: **Ahmed Alsharqwi**.

## Build

See the verified [build and required devnet run for the validator baseline](https://github.com/ahmedalsharqwi2-gif/gameya-vault-cardano/actions/runs/48586760275).

```bash
just build    # build every component, on-chain first so the blueprint exists
CARDANO_INIT_REQUIRE_DEVNET=1 VAULT_E2E=1 just test # include the required devnet checks
```

The full test run needs [Yaci DevKit](https://github.com/bloxbean/yaci-devkit) (`npm install -g @bloxbean/yaci-devkit@0.12`). `CARDANO_INIT_REQUIRE_DEVNET=1` makes a missing devnet a failure, and `VAULT_E2E=1` runs the vault and Settings integration tests against it. If your local Yaci configuration puts its indexer on a non-default port, set `YACI_STORE_PORT` to the same port when running the tests. CI uses the default 8080.

## Preprod frontend

With Node.js 22+ and `just` installed, run from the repository root:

```bash
just frontend
```

Open `http://127.0.0.1:4173`. No package install or wallet is needed. The page shows the current unspent vault output, round, counters and Settings threshold, plus the four confirmed transactions from create to payout. Values are in test ADA. It does not sign, send transactions or use mainnet.

By default it uses public Koios Preprod, which may rate-limit requests. To use your own Preprod provider token, copy `frontend/.env.example` to `frontend/.env.local` and set `KOIOS_API_KEY`, or export it before running the same command. The token stays on the local server and is sent only to `https://preprod.koios.rest/api/v1`. `FRONTEND_PORT` changes the local port.

## Original work and reused components

| Origin | Scope |
| --- | --- |
| Pre-contest planning | Gameya Vault was discussed and the circle rules were drafted before the coding window. The design is not represented as in-window implementation. |
| cardano-init and upstream code | The generated root commit `e7cec1e` includes the example gift-card project and the build, test and devnet scaffold. ContractsLibrary supplies the smart-wallet and Settings primitives; MeshJS supplies off-chain transaction tooling. Versions are pinned in `on-chain/aiken.toml` and `off-chain/package.json`. |
| Contest-window implementation | The circle validators and state, their tests, transaction builders, integration tests, Preprod deployment and dashboard were implemented during the hackathon. The repository history preserves the original commit dates, including commits migrated from the initial working repository. |


## Architecture

```
gameya-vault/
├── Justfile                    # Task orchestration
├── frontend/                   # Read-only Preprod dashboard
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
just test-on-chain    # aiken check, runs all 70 checks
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
