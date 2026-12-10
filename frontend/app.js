const statusText = document.querySelector('#status');
const refresh = document.querySelector('#refresh');
const view = document.querySelector('#view');
const formatNumber = (v) => new Intl.NumberFormat('en-US').format(v);
const time = (unix) => `${new Date(unix * 1000).toISOString().replace('T', ' ').slice(0, 19)} UTC`;
const ada = (l) => {
  const n = BigInt(l);
  const frac = String(n % 1000000n).padStart(6, '0').replace(/0+$/, '');
  return `${formatNumber(n / 1000000n)}${frac ? `.${frac}` : ''} tADA`;
};
function e(tag, text, cls) {
  const n = document.createElement(tag);
  if (text !== undefined) n.textContent = text;
  if (cls) n.className = cls;
  return n;
}
function pair(label, value, mono = false) {
  const box = e('div');
  box.append(e('dt', label), e('dd', value, mono ? 'mono' : undefined));
  return box;
}
function draw(data) {
  const v = data.vault;
  document.querySelector('#stats').replaceChildren(
    pair('Vault balance', ada(v.balance)), pair('Current round', `${v.round} · ${v.status}`),
    pair('Per member', ada(v.installment)), pair('Spend threshold', `${v.threshold} of ${v.members.length}`),
  );
  document.querySelector('#members').replaceChildren(...v.members.map((m, i) => {
    const item = e('div', undefined, 'member');
    item.append(e('strong', `Member ${i + 1}`), e('code', `${m.key.slice(0, 8)}…${m.key.slice(-6)}`),
      e('span', m.counter < 0 ? 'No contribution yet' : `Paid through round ${m.counter}`));
    item.querySelector('code').title = m.key;
    return item;
  }));
  document.querySelector('#timeline').replaceChildren(...data.timeline.map((t, i) => {
    const item = e('details');
    const summary = e('summary');
    summary.append(e('span', String(i + 1).padStart(2, '0'), 'step'), e('span', t.label), e('strong', ada(t.balance)));
    const evidence = e('dl', undefined, 'evidence');
    evidence.append(pair('Block', formatNumber(t.block)), pair('Confirmed', time(t.time)), pair('Transaction', t.hash, true));
    if (t.payout) evidence.append(pair('Paid to member 1', ada(t.payout)));
    item.append(summary, evidence);
    return item;
  }));
  document.querySelector('#ids').replaceChildren(pair('Vault address', v.address, true), pair('GAMEYA NFT policy', v.policy, true),
    pair('Settings address', v.settings, true), pair('Unspent vault output', v.utxo, true));
  view.hidden = false;
  statusText.textContent = `Koios tip: block ${formatNumber(data.tip.block)} · ${time(data.tip.time)}`;
}
async function load() {
  refresh.disabled = true;
  statusText.textContent = 'Reading Preprod via Koios…';
  try {
    const response = await fetch('/api/proof');
    const data = await response.json();
    if (!response.ok) throw new Error(data.message);
    draw(data);
  } catch {
    view.hidden = true;
    statusText.textContent = 'Could not verify the Preprod data. Check your connection or Koios token, then retry.';
  } finally { refresh.disabled = false; }
}
refresh.addEventListener('click', load);
load();
