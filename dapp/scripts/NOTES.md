# Preprod run: what is ready, and what is not verified

Status: **not executed.** The funding address holds 10 tADA; the run needs ~55
(39.4 of it locked in reference-script outputs, recoverable). Nothing here has
been sent to the chain.

## The sequence, and where each part comes from

| Step | Call | Source |
| --- | --- | --- |
| Settings instance | `launchWalletSettings({ members, threshold: 2, authScript: { S3 }, registerStake: true })` | `off-chain/src/settings.ts`, exercised by `settings-auth.integration.test.ts` on a Yaci devnet |
| Reference scripts | `publishScriptsParts({ address, scripts, members, registerAdmin: false })` | `off-chain/src/vault-tx.ts`, exercised by `vault.integration.test.ts` |
| Create | `createVaultParts({ scripts, seedUtxo, state, counters, networkId: 0, references })` | same |
| Deposit | `depositParts({ vault, memberIndex, installment })` | same, and the dApp calls this exact function |
| Payout | `payoutParts({ vault, round, payeeAddress, pot, signers, validFromSlot, validUntilSlot })` | same |

## Numbers chosen, and why

- **min_ada 1,973,980 lovelace.** The measured minimum for the vault output
  shape on Preprod at `coins_per_utxo_size = 4,310`, which is what the three
  deployed circles use.
- **Instalment 2 tADA.** It must exceed min_ada or every payout fails
  (spec 18.2), and 2 keeps each member's funding need at ~4 tADA.
- **Threshold 2 of 3**, authorized by S3, so raising it needs every member.
- **Period 15 min, grace 15 min**, so a full rotation fits inside one sitting.

## What is not verified, stated plainly

1. **The runner has never run.** `scripts/run-preprod.mjs` has not been executed
   once, against a devnet or the chain. It is written from the two integration
   tests, not from a green run.
2. **Importing `.ts` from Node.** The runner imports the repo's TypeScript
   sources directly; it needs `tsx` (or the built `dist`) to resolve them.
3. **S3 stake registration.** The plan registers S3's stake credential in the
   Settings launch (`registerStake: true`) and publishes the reference scripts
   with `registerAdmin: false`. The devnet tests did it the other way round (a
   separate probe registered the credential first). Either order may be fine;
   only one has been tested, and it is not this one.
4. **`createVaultParts` seed shape.** The runner passes a hand-built UTxO for the
   seed; the builder may want the real `output.amount`. Untested.
5. **Member wallets.** Three member mnemonics must be generated and funded from
   the main wallet (~4 tADA each); they do not exist yet.

## What is proven, and does not depend on the above

- The validators compile and their tests pass: `aiken check` reports 70 checks,
  0 errors on `main`, and `aiken build` reproduces the committed `plutus.json`
  byte for byte.
- The dApp reads the three live circles and replays 29 real transactions.
- The dApp's builder path is the same code the devnet suite exercises in CI; the
  page adds the wallet plumbing, not new transaction logic.

## Deferred, and why

- **A video of a real interaction** (a wallet signing, the transaction landing,
  the page updating). It needs one signed transaction, which needs funding the
  address does not have. It is the last piece of evidence the demo is missing.

## Design versus what is deployed

The repository describes the two-member demonstration and recovery circles as **2 of 2**, and the chain agrees for both. The three-member rotation circle runs **1 of 3** (Settings UTxO `168f3b14...#0`): one signature is enough to pay out a fully funded round there. The repository does not record why that instance was created with a floor of one, so this note does not claim it was intended. The README now lists the three figures as read from the chain, per circle.

The threshold a *new* circle gets is chosen at its Settings launch. The runner in this directory launches **2 of 3**, which is the design this work assumes.
