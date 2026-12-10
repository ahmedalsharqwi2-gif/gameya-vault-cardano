import { readFileSync } from 'node:fs';

const { scripts, ref, txs } = JSON.parse(readFileSync(new URL('deployment.json', import.meta.url), 'utf8'));
const settingsAddress = 'addr_test1wqqn22d34554454f8zkrahgkx0ln0vakt720uf4tgj8ng2ca9xz8z';
const koios = 'https://preprod.koios.rest/api/v1';
const rows = [
  ['Vault created', txs.create],
  ['First contribution', txs.deposit0],
  ['Second contribution', txs.deposit1],
  ['Round 0 payout', txs.payout],
];

function nftOutput(table, address, policy, name) {
  const wallet = table.find((r) => r.address === address);
  const match = wallet?.utxo_set?.filter((u) => u.asset_list?.some(
    (a) => a.policy_id === policy && a.asset_name === name && a.quantity === '1',
  ));
  if (match?.length !== 1) throw new Error('Expected exactly one live NFT output');
  return match[0];
}

function fieldFor(map, hash) {
  return map?.map?.find((entry) => entry.k?.bytes === hash)?.v?.fields;
}

export function readView(addressInfo, history, tip) {
  const vault = nftOutput(addressInfo, scripts.vaultAddress, scripts.walletHash, '47414d455941');
  const settings = nftOutput(addressInfo, settingsAddress, ref.policyId, ref.tokenName);
  const datum = vault.inline_datum?.value?.fields;
  const circle = fieldFor(datum?.[0], scripts.s1Hash);
  const counters = fieldFor(datum?.[1], scripts.s2Hash)?.[0]?.list?.map((x) => x.int);
  const current = settings.inline_datum?.value?.fields?.[0]?.fields;
  const members = circle?.[1]?.list?.map((x) => x.bytes);
  const round = circle?.[0]?.int;
  const installment = circle?.[2]?.int;
  const status = ['Active', 'Aborted', 'Closed'][circle?.[6]?.constructor];
  const threshold = current?.[1]?.int;
  if (!Number.isSafeInteger(round) || round < 0 || !Array.isArray(members) || !members.length ||
      !counters || members.length !== counters.length || !members.every((x) => /^[0-9a-f]{56}$/.test(x)) ||
      !counters.every((x) => Number.isSafeInteger(x)) || !Number.isSafeInteger(installment) || installment < 1 ||
      !status || !Number.isSafeInteger(threshold) || threshold < 1 || threshold > members.length ||
      typeof vault.value !== 'string' || !/^\d+$/.test(vault.value) ||
      !Number.isSafeInteger(tip?.block_no) || !Number.isSafeInteger(tip?.block_time)) {
    throw new Error('Unexpected Preprod data shape');
  }
  const timeline = rows.map(([label, hash], i) => {
    const tx = history.find((r) => r.tx_hash === hash);
    if (!Number.isSafeInteger(tx?.block_height) || !Number.isSafeInteger(tx?.tx_timestamp)) {
      throw new Error('Expected deployment transaction not yet available');
    }
    const out = tx.outputs?.filter((o) => o.payment_addr?.bech32 === scripts.vaultAddress);
    if (out?.length !== 1 || typeof out[0].value !== 'string' || !/^\d+$/.test(out[0].value)) {
      throw new Error('Expected vault output in deployment transaction');
    }
    const value = BigInt(out[0].value);
    const payout = i === 3 && tx.outputs?.find((o) => o.payment_addr?.cred === members[0] && o.value === '10000000');
    if (i === 3 && !payout) throw new Error('Expected payout not found');
    return { label, hash, block: tx.block_height, time: tx.tx_timestamp, balance: value.toString(), payout: payout ? payout.value : null };
  });
  return {
    network: 'Cardano Preprod', observedAt: new Date().toISOString(),
    tip: { block: tip.block_no, time: tip.block_time },
    vault: { address: scripts.vaultAddress, policy: scripts.walletHash, settings: settingsAddress,
      utxo: `${vault.tx_hash}#${vault.tx_index}`, round, installment, status,
      threshold, balance: vault.value, members: members.map((key, i) => ({ key, counter: counters[i] })) },
    timeline,
  };
}

export async function loadView(apiKey) {
  async function query(path, payload) {
    const response = await fetch(`${koios}/${path}`, {
      method: payload ? 'POST' : 'GET',
      redirect: 'error',
      headers: { accept: 'application/json', ...(payload ? { 'content-type': 'application/json' } : {}),
        ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) },
      body: payload ? JSON.stringify(payload) : undefined,
      signal: AbortSignal.timeout(9000),
    });
    if (!response.ok) throw new Error(`Koios ${response.status}`);
    const data = await response.json();
    if (!Array.isArray(data)) throw new Error('Unexpected provider response');
    return data;
  }
  const [addresses, history, tips] = await Promise.all([
    query('address_info', { _addresses: [scripts.vaultAddress, settingsAddress] }),
    query('tx_info', { _tx_hashes: rows.map(([, hash]) => hash), _inputs: true }),
    query('tip'),
  ]);
  return readView(addresses, history, tips[0]);
}
