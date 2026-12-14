// The threshold is the most load-bearing number on the page, so it is read one
// way and tested: the exact out reference the circle named, and a datum that
// matches the wallet config shape. Anything else is `null`, which the page shows
// as unavailable rather than as a number.
//
//   node --test dapp/test/

import { test } from "node:test";
import assert from "node:assert/strict";

import { readSettingsDatum, settingsReference } from "../api/state.js";

const TOKEN = "73657474696e6773";
const key = (n) => n.repeat(56).slice(0, 56);

const datum = (members, threshold) => ({
  value: { fields: [{ fields: [{ list: members.map((m) => ({ bytes: m })) }, { int: threshold }] }] },
});

const utxo = (txHash, index, members, threshold) => ({
  tx_hash: txHash,
  tx_index: index,
  inline_datum: datum(members, threshold),
});

test("reads the exact out reference the circle named, not the first UTxO", () => {
  const addressRow = {
    utxo_set: [
      utxo("aa".repeat(32), 0, [key("1"), key("2"), key("3")], 3),
      utxo("bb".repeat(32), 1, [key("1"), key("2"), key("3")], 1),
    ],
  };
  const got = readSettingsDatum(addressRow, `${"bb".repeat(32)}#1`);
  assert.equal(got?.threshold, 1);
  assert.equal(got?.members.length, 3);
  assert.equal(got?.utxo, `${"bb".repeat(32)}#1`);
});

test("a reference that is not among the address's UTxOs is unavailable, not guessed", () => {
  const addressRow = { utxo_set: [utxo("aa".repeat(32), 0, [key("1"), key("2")], 2)] };
  assert.equal(readSettingsDatum(addressRow, `${"cc".repeat(32)}#0`), null);
});

test("a datum that is not a wallet config is refused", () => {
  const noDatum = { utxo_set: [{ tx_hash: "aa".repeat(32), tx_index: 0, inline_datum: null }] };
  assert.equal(readSettingsDatum(noDatum, `${"aa".repeat(32)}#0`), null);

  const shortKeys = { utxo_set: [utxo("aa".repeat(32), 0, ["ab", "cd"], 1)] };
  assert.equal(readSettingsDatum(shortKeys, `${"aa".repeat(32)}#0`), null);

  const thresholdAboveMembers = { utxo_set: [utxo("aa".repeat(32), 0, [key("1"), key("2")], 3)] };
  assert.equal(readSettingsDatum(thresholdAboveMembers, `${"aa".repeat(32)}#0`), null);

  const zeroThreshold = { utxo_set: [utxo("aa".repeat(32), 0, [key("1"), key("2")], 0)] };
  assert.equal(readSettingsDatum(zeroThreshold, `${"aa".repeat(32)}#0`), null);
});

test("the reference must be one the circle named, carrying the settings token", () => {
  const vault = {
    address: "addr_test1vault",
    steps: [
      { kind: "payout", hash: "payout1" },
      { kind: "deposit", hash: "deposit1" },
    ],
  };
  const probeTxs = new Map([
    [
      "payout1",
      {
        reference_inputs: [
          { tx_hash: "vaulttx", tx_index: 0, payment_addr: { bech32: "addr_test1vault" }, asset_list: [] },
          { tx_hash: "other", tx_index: 0, payment_addr: { bech32: "addr_test1other" }, asset_list: [] },
          {
            tx_hash: "settings",
            tx_index: 0,
            payment_addr: { bech32: "addr_test1settings" },
            asset_list: [{ policy_id: "be1c54a2", asset_name: TOKEN, quantity: "1" }],
          },
        ],
      },
    ],
  ]);
  assert.deepEqual(settingsReference(vault, probeTxs), {
    address: "addr_test1settings",
    utxo: "settings#0",
  });
});

test("no settings reference at all is null", () => {
  const vault = { address: "addr_test1vault", steps: [{ kind: "payout", hash: "payout1" }] };
  const probeTxs = new Map([
    ["payout1", { reference_inputs: [{ tx_hash: "other", tx_index: 0, payment_addr: { bech32: "addr_test1other" }, asset_list: [] }] }],
  ]);
  assert.equal(settingsReference(vault, probeTxs), null);
});
