# Gameya Vault — the live dApp

The deployed site: **https://gameya-vault-demo.vercel.app**

It reads three circles that are already on Cardano Preprod, replays the transactions
they really produced, and builds the next real transaction for a connected wallet.

## What it does, and what it does not

- **Reads the chain, never guesses.** `api/state.js` reads the vault UTxOs, the
  Settings UTxO and every transaction in each circle's history from Koios. If a
  value cannot be verified the endpoint answers 502 and the page says "state
  unavailable" instead of showing a stale number. One Preprod transaction in the
  three-member circle (block 5515783) is missing from the indexer's `tx_info`; it
  is shown with its block and time from the address history, and its balance is
  placed from its neighbours and labelled as such.
- **The replay is the real thing.** Every step is a confirmed transaction, with
  its block, its fee and the vault's balance after it. No simulation.
- **The wallet builds, the extension signs.** `src/wallet.ts` builds deposits,
  payouts, aborts and claims with the project's own builders (`src/repo/`, the
  same `vault-tx.ts` the CLI and the devnet suite use) and the applied scripts
  read back from the chain. It never asks for a seed phrase and never touches
  mainnet: a wallet on the wrong network is refused.
- **The builder bundle loads only on connect.** `app.js` is ~10 KB; MeshJS and
  the transaction builders arrive as a separate chunk when someone clicks
  connect.

## Build and deploy

```bash
npm install            # esbuild, @meshsdk/core, @contracts-library/meshjs, polyfills
node build.mjs         # writes app.js, wallet.js and the shared chunk
npx vercel deploy --prod
```

`KOIOS_API_KEY` is optional: with no key the public Preprod endpoint is used and
may rate-limit.

## Signature requirements, stated plainly

- A **deposit** needs only the depositor's signature, so one wallet can do it.
- A **payout**, an **abort** and a **Close** need the M-of-N signatures from the
  circle's Settings instance. In both live deployments M is 2, so one wallet
  cannot produce them alone; the page says so and disables the button rather than
  building a transaction that cannot be signed.
- Creating a circle needs every member's signature: the admin script checks them
  before it reads anything.

## The threshold is read, not assumed

Every payout, abort and claim names the Settings UTxO as a reference input, so
the circle's own transactions carry the M-of-N figure. `api/state.js` finds that
reference input, reads the address, and reads the datum: the page prints the
threshold and the member count from the chain, with the UTxO it came from. The
three-member circle's instance is **1 of 3**; both two-member instances are
**2 of 2**.

## What has not been proven

No transaction has been *submitted* from this page. Every path that spends money
needs tADA on Preprod, and there is no funded wallet behind this repository. The
builders themselves are the ones that passed the Yaci devnet suite in CI; the
page adds the wallet plumbing, not new transaction logic.
