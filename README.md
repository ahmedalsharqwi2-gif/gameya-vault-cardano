# gameya-vault

**A جمعية (gameya) on Cardano: a rotating savings circle where the pot is real and the rules are enforced by the chain.**

A gameya is the savings circle most Egyptian households already run: a fixed group pays an instalment every round, and one member takes the whole pot each round until everyone has had it. It works because everyone trusts the person holding the money. This project replaces that trust with a validator: members deposit on-chain, the payout order is fixed at creation, and a member who stops paying can be removed by the others instead of the circle collapsing.

Built for the Cardano DevX Hackathon, 10-13 December 2026, with [cardano-init](https://github.com/input-output-hk/cardano-init) and [ContractsLibrary](https://github.com/input-output-hk/contracts-library).

## Status

Honest state of the repository, kept current. Last updated 10 December 2026.

### Built and tested, on-chain

Four validators, 53 of our own tests. `aiken check` reports **60 checks, 0 errors** (the other 7 are the cardano-init scaffold's own tests). Every test is a unit test against a mocked transaction.

| validator | what it enforces | tests |
| --- | --- | --- |
| `smart_wallet` | one script serving as both the wallet's spending validator and its NFT policy; dispatches to the library's own spend, deposit, close and mint checks, so a spend needs the M-of-N floor from the settings UTxO and every delegated spender invoked, a deposit only adds value, and a close needs the admin and the burn | 8 |
| `circle_s1` | the circle state machine: a payout only inside the round's window, only when every member has paid up to that round, exactly the pot to `order[r]`, nothing else leaving, counters untouched; abort only after the window closes unpaid; a claim only while aborted, once per member, exactly the entitlement | 23 |
| `circle_s2` | the depositor: one exact instalment in lovelace, the depositor's own signature, `round == counter + 1` (no skipping, no paying twice), `round <=` the circle's current round (no paying in advance), and only the depositor's own counter moving | 12 |
| `circle_s3` | the admin: every member signs on every invocation before any datum is read, the member list comes from the parameter and never from a datum, the NFT must be burned, and the Close sweep of spec 18.2/25.2 with the wallet's min-ADA reserved off the top into `order[0]` | 10 |

The state layout follows the frozen spec's v5.2+ split: the circle state is S1's own entry in the wallet datum's `spenders` map, the per-member counters are the single depositor entry (S2), and S1 reads the counters from the wallet **input** datum (spec 16.1, 24.6).

### Not built yet

- Off-chain transaction builders: create, deposit, payout, abort, claim, close. Nothing runs without these.
- Devnet end-to-end tests: none of the six scenarios in spec section 8 exist yet.
- Preprod deployment, and therefore the script addresses and policy IDs this README is required to list.
- The frontend, and the pitch.

**Nothing has run on a chain yet.** Every test above is a unit test with a mocked transaction. The library assumptions the design rests on are still unverified on a real ledger: that the wallet lets the depositor list be exactly `[S2]`, that a spender can carry mutable state, and that datum and redeemer visibility work as the library's helpers assume.

## Known limitations

Named here before a reviewer finds them.

- **Close while the circle is Active does not constrain the outputs.** The library's close path puts no rule on where the money goes in that case, so the protection is that every member must sign (spec 19.5). In the aborted state the sweep is enforced by `circle_s3`.
- **Key loss.** A claim needs M of N signatures, so up to N minus M keys can be lost and the money is still claimable. Close needs all N, so one lost key blocks Close and whatever the claims did not take stays in the vault.
- **A deposit after an abort is accepted** and is refundable, but it does not restart the circle (spec 19.4).
- **Dust drifts to `order[0]`.** An entitlement below the wallet's min-ADA cannot be claimed at all; it stays in the wallet and is swept to `order[0]` at Close.
- **min-ADA is not measured yet.** It is a parameter of S1 and S3, not a literal, and the claim and Close thresholds both depend on it. Until it is measured on preprod and set, those thresholds are a placeholder. This is an explicit unknown, not a silent default.

## Open questions

Two readings of the frozen spec that the build had to make, recorded rather than presented as settled:

- **S2 reads S1's state.** Spec 15.2(b) says S2 cannot read S1's status and asks for a decision. S2 has to read the circle's current round to refuse payment in advance, so it is parameterized by S1's hash; it can therefore see the status, and it deliberately still accepts deposits after an abort, because 19.4 requires them to be accepted and refundable.
- **Close lets `order[0]` take at least its floor, not an exact figure.** The surplus from stake unregistration refunds cannot be computed inside the validator, so `order[0]`'s output is a lower bound and it absorbs the rest. Every other member's output is exact, so nothing can be diverted to a non-member.

One structural note for anyone reading the parameters: S3 cannot be parameterized by S1's hash, because S1 is parameterized by the wallet hash, which is parameterized by S3 (it is the wallet's admin). S3 therefore reads the circle state from the wallet datum's single spender entry and requires that there be exactly one.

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
just test-on-chain    # aiken check, runs the 53 unit tests
```

The cardano-init scaffold's own `giftcard` example is still in `on-chain/validators/giftcard.ak` with its tests, which is why the check count is 60 rather than 53. It is kept only because the scaffold's devnet smoke test drives it; it is not part of the vault.

## Off-chain: MeshJS

The `off-chain/` directory contains the transaction building and submission logic written in TypeScript.

```bash
just build-off-chain
just test-off-chain
```

## contracts-library (beta)

The gift card is gated by a **Settings** instance from IOG's [contracts-library](https://github.com/input-output-hk/contracts-library): while its `pause_protocol` flag is `true`, no gift card can be redeemed. The Settings validator ships precompiled in `@contracts-library/meshjs`, so it isn't in `blueprint/plutus.json`. Drive it from the off-chain component, launching Settings before creating any gift card:

```bash
just -f off-chain/Justfile settings-init          # launch Settings (unpaused); saves settings.json
just -f off-chain/Justfile create <name> <lovelace>
just -f off-chain/Justfile pause                  # redeeming now fails
just -f off-chain/Justfile unpause
just -f off-chain/Justfile redeem <create-tx-hash>
```

The library is pre-release and not audited: its behavior and script hashes may change between v0.x versions.

## Devnet: Yaci DevKit

The `devnet/` directory runs a local throwaway chain via Yaci DevKit. `just test-integration` spins it up, runs an integration smoke test, and tears it down; `just -f devnet/Justfile dev` starts a persistent devnet that off-chain components connect to automatically (via `.env`).

```bash
just test-integration
```

## Network

The active network is controlled by a single variable — `CARDANO_NETWORK` in [`.env`](.env) — which every component reads at runtime. This project is generated for **preview**:

```bash
CARDANO_NETWORK=preview
```
To target a different network, edit that one line to `preview`, `preprod`, or `mainnet` and re-run your component's `just` task. Public networks also require a [Demeter](https://demeter.run) API key for that network (`DEMETER_API_KEY`) — set it alongside `CARDANO_NETWORK` in `.env`.
