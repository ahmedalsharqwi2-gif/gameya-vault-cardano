# gameya-vault

**A جمعية (gameya) on Cardano: a rotating savings circle where the pot is real and the rules are enforced by the chain.**

A gameya is a rotating savings circle familiar in Egypt. A fixed group pays an installment every round, and a different member takes the pot each time. Gameya Vault puts the pot, rotation order and contribution counters on Cardano. A missed contribution can lead to an abort and claims under the tested rules; this version does not replace or expel members.

Built for the Cardano DevX Hackathon, 10-13 December 2026, with [cardano-init](https://github.com/input-output-hk/cardano-init) and [ContractsLibrary](https://github.com/input-output-hk/contracts-library).

## Check it in five minutes

Prerequisites: Node.js 22 or newer, `just`, and Aiken. The devnet suite also needs Yaci DevKit, installed with `npm install -g @bloxbean/yaci-devkit@0.12`; without it the devnet stage skips itself, and with `CARDANO_INIT_REQUIRE_DEVNET=1` it fails instead of skipping quietly.

```bash
git clone https://github.com/ahmedalsharqwi2-gif/gameya-vault-cardano && cd gameya-vault-cardano
just build                                            # validators, blueprint, off-chain TypeScript
(cd on-chain && aiken check)                          # 70 checks, 0 errors, 4 warnings
CARDANO_INIT_REQUIRE_DEVNET=1 VAULT_E2E=1 just test    # unit, frontend and live-devnet suites
```

`aiken check` is where the refusals live: 45 of the 70 checks are `test fail_*` cases, one per invalid state, listed in the attack table under [Limits and threat model](#limits-and-threat-model).

Verified from a fresh clone on a clean runner by [CI run 48905610216](https://github.com/ahmedalsharqwi2-gif/gameya-vault-cardano/actions/runs/48905610216) on `58d734e33156def40f73ae2f5fc37a2e1e5be16a`, whose tree is identical to this commit's except for README edits: `just build` and `just test` with the devnet required rather than skipped, 70 Aiken checks, 14 off-chain tests and 21 confirmed devnet transactions. From a fresh clone on a laptop, `just build` was verified here (0 errors); the full `just test` was verified on CI, not on that laptop. Every piece of on-chain evidence below was produced from this commit's blueprint.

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

Every commit in this repository falls inside the hackathon window, and the dates are the original ones, not rewritten. The earliest is `e7cec1e`, the cardano-init scaffold, at 12:00:35Z on 10 December 2026, thirty-five seconds after the window opened at 12:00Z, and every later commit in this repository descends from it, so the whole history is readable here. The work started in a separate working repository created at 12:01:02Z the same day; it is not public, it carried that same scaffold and no earlier history, and it can be shared on request. This repository was created at 13:07:50Z. Nothing in either one predates the window. The verified [baseline run on `1ec3b46`](https://github.com/ahmedalsharqwi2-gif/gameya-vault-cardano/actions/runs/48670313111) logged 70 Aiken checks, 0 errors, 4 warnings, and 14 off-chain tests across 5 files with the required devnet running. Its log includes 20 confirmed devnet transactions. The current suite adds a Close step after the abort and claim checks.

### What is built, and what is not

- Off-chain transaction builders: all six actions are built. `off-chain/src/vault-tx.ts` has `createVaultParts`, `depositParts`, `payoutParts`, `abortParts`, `claimParts` and `closeVaultParts`, and `off-chain/src/vault.ts` derives the four scripts and their addresses from the vault's parameters.
- A devnet end-to-end test: `off-chain/src/vault.integration.test.ts` drives a Yaci devnet through create, deposit, payout, abort and claim, and `off-chain/src/settings-auth.integration.test.ts` proves the Settings authority. Both run in `ci.yml` on every push, and both pass.
- A two-member deployment on Cardano Preprod, with the addresses, applied script hashes and confirmed transactions below.
- A read-only frontend that reads the current vault and round-0 transaction evidence from Cardano Preprod. It does not connect a wallet or submit transactions.
- The business-model proposal is in [Pitch PDF](PITCH.pdf).

The Yaci devnet suite covers Settings authorization, the round flow, abort, claim, Close and two rounds of a third vault. It also checks that the builder refuses a deposit for a round beyond the end of the rotation.

### Cardano Preprod deployments (10–11 December 2026)

The frontend follows the **2-of-2 live demonstration vault**. Its S3-authorized Settings launched at threshold 2, and both members signed the round-0 payout. The two 5 tADA deposits and exact 10 tADA payout confirmed. The payout left the GAMEYA NFT and 1,827,440 lovelace at the vault, with round 1 and counters `[0, 0]`. No later payout ran on this vault.

A **separate 2-of-2 recovery vault** confirmed abort, individual claim and Close. Nothing ran on mainnet.

| Component | Live demonstration | Recovery |
| --- | --- | --- |
| Vault address | `addr_test1wr0mskww9jm36emfzxq5qzaytt8lfwesjq3c34yzpge556cm39mga` | `addr_test1wpx8z2enumwxy84q8rd9af8jenxfcaefkq3hppnj38387kskrvg7u` |
| Wallet script and GAMEYA NFT policy | `dfb859ce2cb71d67691181400ba45acff4bb30902388d4820a334a6b` | `4c712b33e6dc621ea038da5ea4f2cccc9c7729b02370867289e27f5a` |
| S1 | `176271902a155281107ddcfdbe07b679ddef1e88ebf64247dd3b5051` | `18c8ebec7ca9c4e5110c98140e72bd0e60de3d4430adb49215ab7030` |
| S2 | `27f36d186adf5cf87f70f232aacdc84d2a11082f24f9b7dd7b568fa1` | `d706e86992caa9d6b880cec01bd4f0cb2ab2a96b9b9e0666b916c366` |
| S3 | `a3d56b85192bed937e6321f0d97a6a911cbf6bbad82810f92fdcc344` | `a3d56b85192bed937e6321f0d97a6a911cbf6bbad82810f92fdcc344` |
| Settings address | `addr_test1wzlpc49z8wtju04hedrfxvjvp5923ls3u36tgr3d36u40zgdvph6s` | `addr_test1wq9ql3sck5tqvk9qk0rr9lvfurptqqqtprgnu8retswhspqjr7j94` |
| Settings script hash and NFT policy | `be1c54a23b972e3eb7cb4693324c0d0aa8fe11e474b40e2d8eb95789` | `0a0fc618b5160658a0b3c632fd89e0c2b0000b08d13e1c795c1d7804` |

GAMEYA asset name (hex): `47414d455941`. Settings asset name (hex): `73657474696e6773`.

| Action | Block | Confirmed transaction |
| --- | ---: | --- |
| Register shared S3 credential | 5,514,396 | `e601d236c1e1df7ebd0561b2c42ae37b21f7021b05525f29f1582f900ab179ce` |
| Recovery Settings launch | 5,514,397 | `7735dbf2acf61ef5220ba23891f80e90f07c535f3522d7350df86b0f333659aa` |
| Recovery reference scripts | 5,514,398 | `9778a7670e4300e150c4fe03a2ad6b3e48122d820a057396d11bc5b49f0b99d5` |
| Recovery create | 5,514,401 | `ef48ff0a1190afca2d6c219f8de18d872ca9881f3b9ecd3daa5e6d5a8b3b3e34` |
| Recovery deposit: member 1 | 5,514,403 | `00823fd7255032b531d403a9564d3d041f2450b3363aee64f0ac38e07bd8914e` |
| Recovery deposit: member 2 | 5,514,405 | `773b65181e4e0895184857644f2415d70b7782b7fa285004b4148a149ff0aef4` |
| Recovery abort | 5,514,409 | `a69c021bc51722bf85178ff7454a883c4ac87a86b928fcf44f48ae2adce4d6b3` |
| Recovery claim: member 1 | 5,514,411 | `4ba79c82c590dc1c7afb6e8378a8e34524093402df0ead6885f4838f485ec321` |
| Recovery Close and burn | 5,514,416 | `1f61be3c0c8992b1ce7139b9a41e89f0802f1f7540f6a9c4dedb4d9f525b3585` |
| Live Settings launch | 5,514,417 | `b323b1d962194d09608ea2b32d14ef445e88a2146188f489769dbafb4f651519` |
| Live reference scripts | 5,514,419 | `9c389efbf0baa1166da14d4efcc6979377c794d41f63212cac7b7e822c240146` |
| Live create | 5,514,421 | `ac89fd8c2c698daeeea74f35181062b5cd9beda1a7ddaa7e30eee2d6d69bddbd` |
| Live deposit: member 1 | 5,514,426 | `12428f7ae9dcb93cfeb633eea68771426d1d591693bc4a327d7bf35ee63023cc` |
| Live deposit: member 2 | 5,514,428 | `f63e5d4fb09a1b554b59cae6a73bc217d2cad78c36d4911a1fec6b5ab6b772a8` |
| Live round-0 payout | 5,514,429 | `e61c5dbb8976d2565ba22e01d319f258af93792d525a70456606d964a1a9bfb0` |

**Recovery Close.** Each member deposited 3 tADA. Abort moved no value, leaving 7,810,200 lovelace in the recovery vault. The first member claimed exactly 3,000,000. Close then burned the NFT and paid 2,982,760 lovelace to the only remaining claimant. The first member's single Close output held 5,014,970: the configured 1,827,440 reserve plus 4,000,000 in stake refunds, less the 812,470 transaction fee. The short-period recovery datum produced a 1,810,200-lovelace initial output, 17,240 below the configured reserve; that difference reduced the second member's Close share. This is a boundary of using one script parameter for differently sized outputs.

**The Close reserve difference, stated plainly.** In a Close sweep the amount reserved off the top is the `min_ada` value in the script parameter, not the minimum the output actually needs. In the recovery run those two numbers differed: the parameter is **1,827,440 lovelace**, while the short-period recovery output needed **1,810,200 lovelace**. The **17,240 lovelace (0.01724 ADA)** difference **stays with `order[0]`** inside its output. It is **not** a fee and it is not destroyed. It is deducted **once**, from the **last claimant's** share: on the recovery vault the last claimant received 2,982,760 lovelace instead of 3,000,000. The cause is one line, `circle_s3.ak` line 134, `let left = wallet_lovelace - min_ada`. The scheduled payout path is unaffected and pays exactly the pot; this difference appears only on the abort-then-Close sweep, and it is disclosed here rather than left to be found.

**Minimum lovelace.** Both newer instances set the S1/S3 parameter to **1,827,440 lovelace**. The live creation and payout output each serialized to 264 bytes (script address, inline datum and NFT). At 4,310 lovelace per byte in Preprod epoch 330, `(160 + 264) × 4,310 = 1,827,440`; both live outputs were accepted at that exact amount. This is specific to the live output shape and network parameters.

**Settings timing, earlier deployment.** A separate first Preprod run kept threshold 1 after a change and used a 2,000,000-lovelace parameter. That run proved the S3-authorized Settings propose/apply path. Its 180-second proposal validity window opened at 16:19:01 UTC on 10 December; the 180-second delay made apply eligible at 16:25:01. Apply `c1f131ea15cfb10ccdfa8038be29c2a3ee7a099760a2c9b7fcbace668faf6653` landed at 16:26:18 (block 5,513,276), 77 seconds after eligibility with a conservative wait. Neither newer 2-of-2 instance was lowered.

### Two more vaults on the same commit (11 December 2026)

A circle has one round per member: S2 refuses a deposit whose round is not below the member count. The two-member demonstration vault above therefore has exactly two rounds, and its round 1 window closed unpaid, which is why it stops after round 0. To show a rotation that keeps paying, two more vaults were deployed on the same commit with a short round, so several rounds fit inside their windows.

**The rotation, in one line.** Nine deposits across three rounds, three payouts inside their windows, 15 tADA each, one per member: `20229284def1a4bceafa60138d3f05dc232d2c5a2205b89218c55a889c0df458` paid member 0 in block 5,515,784, `ca98a77805584404a0b14c481c31acab739a22d16939e917762d703e6db7500a` paid member 1 in block 5,515,817, and `1dfbc8da2b6c718f29846bff20a0b631e896d6ebe9dbfa6a527fac3b0d5e358b` paid member 2 in block 5,515,863.

**Value preservation, from the transactions themselves.** After every payout the vault holds exactly 1,973,980 lovelace, its own min-ADA reserve, and the fee never comes out of the vault. In each of the three payouts the vault input is 16,973,980 and the vault output is 1,973,980, a debit of exactly the 15,000,000 pot, and the fee is the payer's input minus the payer's outputs. Round 2, transaction `1dfbc8da...`: the payer's input is 9,301,146,057, its change output is 9,300,321,247, and the difference is 824,810, which is the fee the transaction records. Rounds 0 and 1 have the same shape, at 825,754 and 824,580. So the payer pays the fee, the member receives exactly the pot, and the vault's balance is untouched.

**What this is, and what it is not.** It is a value-preservation check for this rotation on one vault: every deposit and every payout landed inside its round's window, each payout left the vault at its reserve, and the datum's round advanced past the last round when the rotation finished. It is not a proof that every path works. It does not show the abort, claim or Close path, and it says nothing about a vault whose round window lapses.

The three sets of evidence in this README are separate, and none of them borrows the others' credit:

| Evidence | What it shows | Where |
| --- | --- | --- |
| Rotation on one vault | nine deposits over three rounds and three payouts to three different members, inside their windows, with the vault's value preserved | this section |
| Refusal tests | 45 on-chain `test fail_*` cases of ours, one per invalid state, run by `aiken check`; every one is named in the attack table above | `on-chain/validators/` |
| Abort, claim and Close | the exit path, on the separate recovery vault, not on either rotation vault | the recovery table above |

Two members, two payouts. Round 10 minutes, grace 10 minutes.

| | |
| --- | --- |
| Vault address | `addr_test1wpgx3gcss84kqs2nr99l0x75r4gvqpu0az8zrjn57dqdepq4fn9t8` |
| Wallet script and GAMEYA NFT policy | `5068a31081eb604153194bf79bd41d50c0078fe88e21ca74f340dc84` |
| S1 / S2 / S3 | `ee9315ba81a4697807eda79eb32561c3f1b07abaf444cd8f6eb9dfe5` / `f71cfcafe46763b5322cd69d919ddfcc6946df1a857b0ad94281bd44` / `5e755da65034949062e2ac9bda03fb92df2854926e64441cdfe25955` |
| Create | `3be5810deeb45f347b80d60142c8cf37f1000f293ec8d2fcc1d1e6420d752130`, 1,827,440 lovelace |
| Round 0 | deposits `3558e2af8d6f98aea008e5ad2ab185704125b222588a1b0fc023f5876646d259`, `6c093ff661926513248080b4890cc355d744539e5f558688bd23a9bec7b61a6e`; payout to member 0 `f3cc81988591c7a64e27b8d363880a076ba33af4925a256967b32410edfa5882`, 10 tADA |
| Round 1 | deposits `3296c198c66355755c48e01b314a32130b00c4a2f9db16be680a0ba2d86c5732`, `67b8051b01aa1cd399fd6459640b55df9023879dad5187ca358a4281616013e4`; payout to member 1 `0b1db632edff0a82e93cadfb0f66fbd6889e9909476a8fe9bfc5cfbf18d4e0cb`, 10 tADA, block 5,515,720 |

Three members, three payouts. Round 15 minutes, grace 15 minutes. Each member took the pot once.

| | |
| --- | --- |
| Vault address | `addr_test1wr9kzhec2exuh2dqp4cwakzp4fdcn7976vcj44h8q2dm57cwg8wnf` |
| Wallet script and GAMEYA NFT policy | `cb615f38564dcba9a00d70eed841aa5b89f8bed3312ad6e7029bba7b` |
| S1 / S2 / S3 | `9c58dc85b282534c67623bfa086d83d528e33f7cb3406e5ef6b0d825` / `7717222fcbd30e116b157a657ee1c9287a7fbee12f9abdaeb5774156` / `3e9d1fe461a57ee3b977cacd07aacec6430d213832fb849aec612338` |
| Create | `5028a9055d25cf6a30254bc14481e2be227765f41337a047a6f81976affc458c`, 1,973,980 lovelace |
| Round 0 | deposits `1200517e8b6ee6ecd5aada17845afabf01eae28ea3cedb91ad052a25de2b874a`, `2562fa826cb807ce254891bedfff85d5a2c286f616190e092e802ad81b9857bc`, `fd8ff02ce3449ee4a6698afde3c0267048e7e8c4c5699676d49bc355acb87071`; payout to member 0 `20229284def1a4bceafa60138d3f05dc232d2c5a2205b89218c55a889c0df458`, 15 tADA, block 5,515,784 |
| Round 1 | deposits `7e09a271e55b04a842d032c50470dda6f340f70f2b8c42c781a20ac5bea8147f`, `458bb37808d3a79c18cf0a76b20344a64e206954478ed94ae68b9abbd7de9e7d`, `8e0107488680de2ece661a7691ef77c044a402501321c44774b6718806ea0030`; payout to member 1 `ca98a77805584404a0b14c481c31acab739a22d16939e917762d703e6db7500a`, 15 tADA, block 5,515,817 |
| Round 2 | deposits `0f8b789a8a42386b2dd33021252553740effe96e271d6f4c781bd62ac78f46c7`, `492296163b35e9e39e537bdef3ba34e703bb5ab5ac16093f9d33f291b71d8ea9`, `a15c7149d8a5c4849c514f357d7504b6dbed42f98675bf204a45ff10af0d01f3`; payout to member 2 `1dfbc8da2b6c718f29846bff20a0b631e896d6ebe9dbfa6a527fac3b0d5e358b`, 15 tADA, block 5,515,863 |

Chain evidence: Koios Preprod [transaction info](https://preprod.koios.rest/api/v1/tx_info), [transaction CBOR](https://preprod.koios.rest/api/v1/tx_cbor), and [epoch parameters](https://preprod.koios.rest/api/v1/epoch_params).

## Limits and threat model

Every attack on the money, what must happen instead, and the test that proves it. The tests are `test` blocks in `on-chain/validators/`, so `aiken check` runs all of them in one command; none of them needs a network. Refusals are cheap: the build or the evaluation fails, so nothing reaches the chain.

| Attack | What must happen | Proving test |
| --- | --- | --- |
| Deposit twice in the same round | Refused: that member's counter is already at this round | `circle_s2` `fail_paying_the_same_round_twice` |
| Deposit for a round that has not opened | Refused: the round must equal the circle's current round | `circle_s2` `fail_paying_in_advance` |
| Skip a round | Refused: no gap in the counters | `circle_s2` `fail_skipping_a_round` |
| Move another member's counter | Refused: only the depositor's own entry changes | `circle_s2` `fail_when_another_members_counter_moves` |
| Deposit after the circle's last round | Refused: one round per member, so the counter cannot pass it | `circle_s2` `fail_deposit_after_the_last_round` |
| Pay out before every member has paid | Refused: every counter must be at the round being paid | `circle_s1` `fail_payout_with_a_member_who_has_not_paid` |
| Move a counter during the payout | Refused: counters in, counters out | `circle_s1` `fail_payout_that_moves_a_counter` |
| Pay a round that is not the current one | Refused: the state's round must equal the redeemer's | `circle_s1` `fail_payout_that_skips_a_round` |
| Pay the wrong member | Refused: exactly one output pays `order[round]` | `circle_s1` `fail_payout_to_the_wrong_member` |
| Pay one lovelace short of the pot | Refused: the wallet's debit must equal installment times member count | `circle_s1` `fail_payout_one_lovelace_short` |
| Hide a short pot behind a change output | Refused: the debit is measured on the NFT-bearing input | `circle_s1` `fail_payout_with_a_change_output_but_a_short_pot` |
| Route a stray UTxO at the wallet to a member | Refused: what may leave is bounded by what enters outside the wallet | `circle_s1` `fail_payout_that_routes_a_stray_utxo_to_a_member` |
| Pay out before the window opens | Refused: the validity lower bound must be inside the window | `circle_s1` `fail_payout_before_the_window_opens` |
| Pay out after the window closes | Refused: the upper bound must be inside the window | `circle_s1` `fail_payout_after_the_window_closes` |
| Widen the validity range past one period | Refused: the range width is capped at one period | `circle_s1` `fail_payout_range_wider_than_a_period` |
| Pay a round that was aborted | Refused: the status must be Active | `circle_s1` `fail_payout_after_an_abort` |
| Take value out of the wallet with the pot | Refused: no output may leave the wallet except the pot | `circle_s1` `fail_payout_with_a_native_asset_leaving` |
| Add a native asset on the way in | Refused: native assets in equal native assets out | `circle_s2` `fail_with_a_native_asset_added` |
| Spend the wallet so that it gains value | Refused: a spend cannot increase the wallet | `wallet` `fail_spend_that_gains_value` |
| Close with one member missing | Refused: every member must sign | `circle_s3` `fail_close_with_one_member_missing` |
| Close and pay a non-member | Refused: payees are the member set | `circle_s3` `fail_close_pays_a_non_member` |
| Close one lovelace off | Refused: every share is exact | `circle_s3` `fail_close_off_by_one_lovelace` |
| Close and send the surplus to another member | Refused: the surplus can only join `order[0]` | `circle_s3` `fail_close_sends_the_surplus_to_another_member` |
| Close without burning the NFT | Refused: the wallet token is burned exactly once | `circle_s3` `fail_close_without_the_burn` |
| Close against a decoy datum | Refused: the member set comes from the parameter, not the datum | `circle_s3` `fail_close_when_the_datum_has_another_member_set` |
| Close everything to `order[0]` when the wallet covers everyone | Refused above the small-balance line | `circle_s3` `fail_close_all_to_order0_when_the_wallet_covers_every_member` |
| Close the wallet without the admin script | Refused: Close is an S3 withdrawal | `wallet` `fail_close_without_the_admin` |
| Spend below the configured threshold | Refused: the spend needs the M signatures | `wallet` `fail_spend_below_the_threshold` |
| Spend with the spender script silent | Refused: the spender must run in the same transaction | `wallet` `fail_spend_when_the_spender_did_not_run` |
| Sign a vault spend without every member | Refused: the signature check on the vault credential | `circle_s2` `fail_without_the_members_signature` |
| Sign a vault spend as a non-member | Refused: only key hashes in the member set count | `circle_s2` `fail_with_a_non_member_signing` |
| Publish a vault with another member set | Refused: the order must be exactly the member set | `circle_s1` `fail_publish_with_an_order_that_is_not_the_member_set` |
| Publish with too few counters | Refused: one counter per member | `circle_s1` `fail_publish_with_too_few_counters` |
| Claim twice, or claim while still Active | Refused: the claimed flag and the Aborted status are checked | `circle_s1` `fail_claim_twice`, `fail_claim_while_the_circle_is_active` |
| Claim below min-ADA, or the wrong amount | Refused: the entitlement is exact and must clear min-ADA | `circle_s1` `fail_claim_below_min_ada`, `fail_claim_with_the_wrong_amount` |
| Abort while the round can still be paid | Refused: abort opens only after the window closes | `circle_s1` `fail_abort_before_the_window_closes` |
| Abort and take lovelace, or move the round | Refused: an abort moves state and no value | `circle_s1` `fail_abort_that_takes_lovelace`, `fail_abort_that_also_changes_the_round` |

Who can do what:

| Actor | Holds | Can |
| --- | --- | --- |
| Member | one signing key per member | sign deposits, payouts, aborts, claims and Close |
| Payer | any wallet | pay the fee of any transaction, and so trigger any action the rules allow |
| Outsider | nothing | build transactions that must be refused |

The circle has no administrator, no owner key and no upgrade path. The Settings UTxO the wallet reads carries the M-of-N threshold, and this deployment authorizes that UTxO with S3, so raising the threshold needs every member.

One attack is not prevented and is worth naming: anyone can let a round's window lapse and abort, and the members then claim their contributions back instead of the scheduled payout arriving. It is a deliberate trade, because an abort moves no value, and the alternative needs a human to judge fairness.

The limits this design accepts: no pause, no key recovery, no expulsion, a per-deployment minimum-ADA parameter, no third-party audit, a round window that lives in the datum so a late round can only be aborted, and a member address that creation does not check for script-address types.

## Implementation notes

[SPEC.md](SPEC.md) documents the implementation with section numbers used in the validator comments. The points below explain a few important limits.

- **12.2 — the depositor list is exactly `[S2]`.** Only the depositor script may add money to the vault. The two Preprod deposits used this library path; the Preprod run did not test every invalid deposit shape.
- **15.2 — the state split.** The circle state is S1's entry in the wallet datum's `spenders` map and the per-member counters are S2's entry in its `depositors` map. 15.2(b) records that S2 cannot read S1's status; how that is settled is under [Two points the spec left open](#two-points-the-spec-left-open-and-how-they-are-settled).
- **18.2 — exactness.** A payout is exactly the pot to `order[r]`, and nothing else leaves the wallet. At Close, shares are computed from what the wallet holds after its own min-ADA is reserved; a share below min-ADA is never paid as an output but merges into `order[0]`'s; if everything left is below N × min-ADA it all goes to `order[0]`; a claim whose entitlement is below min-ADA fails and the money waits for the Close sweep. The consequence is recorded too: an installment below min-ADA makes every payout fail, so creation rejects it.
- **19.4 — a deposit after an abort is accepted.** S2 cannot see the circle's status, so the deposit lands; the wallet's value rises by exactly the installment, so the vault stays solvent; and that member's entitlement rises by one installment. It is not a second claim: the claimed flag is one-time, and a deposit after that member has claimed goes to the Close sweep.
- **19.5 — Close while the circle is Active.** The library's close path does not constrain where the money goes in that case. Accepted, because Close needs every member's signature: the protection there is the signatures, not the code.
- **24.6 — where the counters live.** The counters are S2's entry in the wallet datum's `depositors` map, and S1 reads them from the wallet **input** datum on payout, abort and claim, never from the output.
- **25.2 — the wallet's own min-ADA is reserved off the top.** `left` is the wallet input's lovelace minus the wallet's own min-ADA, and that reserve joins `order[0]`'s output along with the merged shares, so `order[0]`'s output stays valid even when its own share is zero. The measured live minimum, configured reserve and different recovery output value are reported above.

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
- **Close reserves the configured `min_ada`, not the output's real minimum.** `circle_s3` computes the sweep as `wallet_lovelace - min_ada` (`circle_s3.ak` line 134), so when the Close output needs less than the configured figure, the surplus stays with `order[0]`. On the recovery vault that was **17,240 lovelace (0.01724 ADA)**: the parameter is 1,827,440, the short-period output needed 1,810,200, the last claimant received 2,982,760 instead of 3,000,000, and the difference stayed in `order[0]`'s output. It is not a fee, it happens once per Close, and the scheduled payout path is not affected.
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

## A fix for the expiring payout — written, tested, not deployed (14 December 2026)

The `abort-fix` branch changes one thing in `circle_s1`: **a payout no longer
expires.** The window still opens at `start + r*P` and the validity range is
still no wider than one period, but the closing bound is gone. It was not
protecting anything: a payout already requires every member to have paid
through the round, so all the closing time did was let anyone stop a fully
funded round from paying by waiting, and then ask the members to abort. Abort
keeps its own closing bound and still needs the members' signatures.

`aiken check` on that branch reports **71 checks, 0 errors, 4 warnings**: the
refusal `fail_payout_after_the_window_closes` becomes
`payout_after_the_old_window_closes_still_pays`, and a new
`fail_payout_a_year_late_with_a_range_wider_than_a_period` keeps the range rule
honest.

**This is not on the chain.** The deployed circles above still run the validator
at `9fb39cd`, and the expiring payout is still their rule. Shipping the fix
means a new parameterised contract, a new circle and new Preprod evidence, which
needs a funded Preprod wallet this repository does not have. Until that happens,
the limit above stands as written.
