import test from 'node:test';
import assert from 'node:assert/strict';
import { loadView } from './chain.mjs';

// Live smoke test is opt-in: CI's devnet tests must not depend on a public API.
test('Preprod proof: exact pot, retained NFT output and decoded circle state', {
  skip: process.env.GAMEYA_PREPROD_SMOKE !== '1',
}, async () => {
  const view = await loadView(process.env.KOIOS_API_KEY);
  assert.equal(view.network, 'Cardano Preprod');
  assert.equal(view.vault.round, 1);
  assert.equal(view.vault.threshold, 2);
  assert.deepEqual(view.vault.members.map((m) => m.counter), [0, 0]);
  assert.deepEqual(view.timeline.map((row) => row.balance), ['1827440', '6827440', '11827440', '1827440']);
  assert.equal(view.timeline.at(-1).payout, '10000000');
  assert.equal(view.vault.utxo, `${view.timeline.at(-1).hash}#1`);
});

test('provider token is sent only to Preprod and only as an Authorization header', async (t) => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (...args) => { calls.push(args); return new Response('[]'); });
  await assert.rejects(loadView('test-fixture-not-a-secret'), /exactly one live NFT/);
  assert.deepEqual(calls.map(([url]) => new URL(url).pathname).sort(), ['/api/v1/address_info', '/api/v1/tip', '/api/v1/tx_info']);
  for (const [url, opts] of calls) {
    assert.equal(new URL(url).origin, 'https://preprod.koios.rest');
    assert.equal(opts.redirect, 'error');
    assert.equal(opts.headers.authorization, 'Bearer test-fixture-not-a-secret');
    assert.ok(!JSON.stringify({ url, body: opts.body }).includes('test-fixture-not-a-secret'));
  }
});
