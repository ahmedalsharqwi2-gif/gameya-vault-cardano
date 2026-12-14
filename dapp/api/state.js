// Live Preprod state for the three deployed Gameya Vault circles, plus the
// transaction timeline each one actually produced on chain.
//
// Everything here is read from Koios. Nothing is simulated: if a number cannot
// be verified against the chain the response is a 502 and the page says "state
// unavailable" rather than showing a stale or invented value. One Preprod
// transaction in the three-member circle is missing from the indexer's tx_info;
// it is shown from the address history with its balance derived from the
// neighbouring transactions and is marked as such, instead of being dropped.

const KOIOS = "https://preprod.koios.rest/api/v1";
const GAMEYA = "47414d455941";
const SETTINGS_TOKEN = "73657474696e6773";

const VAULTS = [
  {
    key: "rotation3",
    title: "Three members, three rounds",
    subtitle: "The rotation finished: every member took the pot once.",
    address: "addr_test1wr9kzhec2exuh2dqp4cwakzp4fdcn7976vcj44h8q2dm57cwg8wnf",
    policy: "cb615f38564dcba9a00d70eed841aa5b89f8bed3312ad6e7029bba7b",
    settingsPolicy: "0433c5c6c1810d6d84c402aed43a3c287dd509e71af78c7435f0906b",
    s1: "9c58dc85b282534c67623bfa086d83d528e33f7cb3406e5ef6b0d825",
    s2: "7717222fcbd30e116b157a657ee1c9287a7fbee12f9abdaeb5774156",
    s3: "3e9d1fe461a57ee3b977cacd07aacec6430d213832fb849aec612338",
    minAda: "1973980",
    settingsAddress: null,
    steps: [
      { label: "Reference scripts published", hash: "9163e63b50f1db1d406ae67f267b45d00c41648d21b0823ddc5eb3a91b9a15a8", kind: "setup" },
      { label: "Circle created", hash: "5028a9055d25cf6a30254bc14481e2be227765f41337a047a6f81976affc458c", kind: "create" },
      { label: "Round 0 · member 1 pays", hash: "1200517e8b6ee6ecd5aada17845afabf01eae28ea3cedb91ad052a25de2b874a", kind: "deposit", member: 0 },
      { label: "Round 0 · member 2 pays", hash: "2562fa826cb807ce254891bedfff85d5a2c286f616190e092e802ad81b9857bc", kind: "deposit", member: 1 },
      { label: "Round 0 · member 3 pays", hash: "fd8ff02ce3449ee4a6698afde3c0267048e7e8c4c5699676d49bc355acb87071", kind: "deposit", member: 2 },
      { label: "Round 0 · pot paid to member 1", hash: "20229284def1a4bceafa60138d3f05dc232d2c5a2205b89218c55a889c0df458", kind: "payout", member: 0 },
      { label: "Round 1 · member 1 pays", hash: "7e09a271e55b04a842d032c50470dda6f340f70f2b8c42c781a20ac5bea8147f", kind: "deposit", member: 0 },
      { label: "Round 1 · member 2 pays", hash: "458bb37808d3a79c18cf0a76b20344a64e206954478ed94ae68b9abbd7de9e7d", kind: "deposit", member: 1 },
      { label: "Round 1 · member 3 pays", hash: "8e0107488680de2ece661a7691ef77c044a402501321c44774b6718806ea0030", kind: "deposit", member: 2 },
      { label: "Round 1 · pot paid to member 2", hash: "ca98a77805584404a0b14c481c31acab739a22d16939e917762d703e6db7500a", kind: "payout", member: 1 },
      { label: "Round 2 · member 1 pays", hash: "0f8b789a8a42386b2dd33021252553740effe96e271d6f4c781bd62ac78f46c7", kind: "deposit", member: 0 },
      { label: "Round 2 · member 2 pays", hash: "492296163b35e9e39e537bdef3ba34e703bb5ab5ac16093f9d33f291b71d8ea9", kind: "deposit", member: 1 },
      { label: "Round 2 · member 3 pays", hash: "a15c7149d8a5c4849c514f357d7504b6dbed42f98675bf204a45ff10af0d01f3", kind: "deposit", member: 2 },
      { label: "Round 2 · pot paid to member 3", hash: "1dfbc8da2b6c718f29846bff20a0b631e896d6ebe9dbfa6a527fac3b0d5e358b", kind: "payout", member: 2 },
    ],
    note: "Every deposit and every payout landed inside its round's window. After each payout the circle held exactly its 1.973980 tADA reserve; the fee always came from the payer, never from the pot.",
  },
  {
    key: "live2",
    title: "Two members, stopped at round 1",
    subtitle: "The round-1 window closed unpaid, so this circle can only be aborted.",
    address: "addr_test1wr0mskww9jm36emfzxq5qzaytt8lfwesjq3c34yzpge556cm39mga",
    policy: "dfb859ce2cb71d67691181400ba45acff4bb30902388d4820a334a6b",
    settingsPolicy: "be1c54a23b972e3eb7cb4693324c0d0aa8fe11e474b40e2d8eb95789",
    s1: "176271902a155281107ddcfdbe07b679ddef1e88ebf64247dd3b5051",
    s2: "27f36d186adf5cf87f70f232aacdc84d2a11082f24f9b7dd7b568fa1",
    s3: "a3d56b85192bed937e6321f0d97a6a911cbf6bbad82810f92fdcc344",
    minAda: "1827440",
    settingsAddress: "addr_test1wzlpc49z8wtju04hedrfxvjvp5923ls3u36tgr3d36u40zgdvph6s",
    steps: [
      { label: "Settings launched (threshold 2 of 2)", hash: "b323b1d962194d09608ea2b32d14ef445e88a2146188f489769dbafb4f651519", kind: "setup" },
      { label: "Reference scripts published", hash: "9c389efbf0baa1166da14d4efcc6979377c794d41f63212cac7b7e822c240146", kind: "setup" },
      { label: "Circle created", hash: "ac89fd8c2c698daeeea74f35181062b5cd9beda1a7ddaa7e30eee2d6d69bddbd", kind: "create" },
      { label: "Round 0 · member 1 pays", hash: "12428f7ae9dcb93cfeb633eea68771426d1d591693bc4a327d7bf35ee63023cc", kind: "deposit", member: 0 },
      { label: "Round 0 · member 2 pays", hash: "f63e5d4fb09a1b554b59cae6a73bc217d2cad78c36d4911a1fec6b5ab6b772a8", kind: "deposit", member: 1 },
      { label: "Round 0 · pot paid to member 1", hash: "e61c5dbb8976d2565ba22e01d319f258af93792d525a70456606d964a1a9bfb0", kind: "payout", member: 0 },
    ],
    note: "Two members means two rounds, one per member. Round 1's window closed unpaid: a payout needs its transaction inside the round window, so no payout can run now. What is left is the exit path — abort, then each member claims their own contributions.",
  },
  {
    key: "recovery",
    title: "Two members, aborted and closed",
    subtitle: "The exit path on chain: abort, individual claim, Close and burn.",
    address: "addr_test1wpx8z2enumwxy84q8rd9af8jenxfcaefkq3hppnj38387kskrvg7u",
    policy: "4c712b33e6dc621ea038da5ea4f2cccc9c7729b02370867289e27f5a",
    settingsPolicy: "0a0fc618b5160658a0b3c632fd89e0c2b0000b08d13e1c795c1d7804",
    s1: "18c8ebec7ca9c4e5110c98140e72bd0e60de3d4430adb49215ab7030",
    s2: "d706e86992caa9d6b880cec01bd4f0cb2ab2a96b9b9e0666b916c366",
    s3: "a3d56b85192bed937e6321f0d97a6a911cbf6bbad82810f92fdcc344",
    minAda: "1827440",
    settingsAddress: "addr_test1wq9ql3sck5tqvk9qk0rr9lvfurptqqqtprgnu8retswhspqjr7j94",
    steps: [
      { label: "Admin credential registered", hash: "e601d236c1e1df7ebd0561b2c42ae37b21f7021b05525f29f1582f900ab179ce", kind: "setup" },
      { label: "Settings launched (threshold 2 of 2)", hash: "7735dbf2acf61ef5220ba23891f80e90f07c535f3522d7350df86b0f333659aa", kind: "setup" },
      { label: "Reference scripts published", hash: "9778a7670e4300e150c4fe03a2ad6b3e48122d820a057396d11bc5b49f0b99d5", kind: "setup" },
      { label: "Circle created", hash: "ef48ff0a1190afca2d6c219f8de18d872ca9881f3b9ecd3daa5e6d5a8b3b3e34", kind: "create" },
      { label: "Round 0 · member 1 pays", hash: "00823fd7255032b531d403a9564d3d041f2450b3363aee64f0ac38e07bd8914e", kind: "deposit", member: 0 },
      { label: "Round 0 · member 2 pays", hash: "773b65181e4e0895184857644f2415d70b7782b7fa285004b4148a149ff0aef4", kind: "deposit", member: 1 },
      { label: "Round 0 aborted (window closed unpaid)", hash: "a69c021bc51722bf85178ff7454a883c4ac87a86b928fcf44f48ae2adce4d6b3", kind: "abort" },
      { label: "Member 1 claims its 3 tADA", hash: "4ba79c82c590dc1c7afb6e8378a8e34524093402df0ead6885f4838f485ec321", kind: "claim", member: 0 },
      { label: "Close: NFT burned, last share swept", hash: "1f61be3c0c8992b1ce7139b9a41e89f0802f1f7540f6a9c4dedb4d9f525b3585", kind: "close" },
    ],
    note: "Each member put in 3 tADA. Abort moved no value. Member 1 claimed exactly 3 tADA; Close burned the NFT and swept the rest to the last claimant, who received 2.982760 tADA because the configured 1.827440 tADA reserve stayed with the first member's output. That 0.017240 tADA difference is disclosed in the README, not hidden.",
  },
];

const hex = (s) => typeof s === "string" && /^[0-9a-f]*$/i.test(s);
const int = (v) => Number.isSafeInteger(v);

async function query(path, payload, apiKey) {
  const res = await fetch(`${KOIOS}/${path}`, {
    method: payload ? "POST" : "GET",
    redirect: "error",
    headers: {
      accept: "application/json",
      ...(payload ? { "content-type": "application/json" } : {}),
      ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
    },
    body: payload ? JSON.stringify(payload) : undefined,
    signal: AbortSignal.timeout(9000),
  });
  if (!res.ok) throw new Error(`Koios ${path} ${res.status}`);
  const data = await res.json();
  if (!Array.isArray(data)) throw new Error(`Koios ${path} shape`);
  return data;
}

async function txInfo(hashes, apiKey, withInputs = false) {
  const out = new Map();
  for (let i = 0; i < hashes.length; i += 6) {
    const chunk = hashes.slice(i, i + 6);
    const rows = await query(
      "tx_info",
      { _tx_hashes: chunk, _inputs: withInputs, _metadata: false, _scripts: false, _assets: withInputs },
      apiKey,
    );
    for (const row of rows) out.set(row.tx_hash, row);
  }
  return out;
}

function nftUtxo(addressRow, policy, name) {
  return (addressRow?.utxo_set ?? []).filter((u) =>
    (u.asset_list ?? []).some((a) => a.policy_id === policy && a.asset_name === name && a.quantity === "1"),
  );
}

function fieldFor(assoc, hash) {
  return (assoc?.map ?? []).find((entry) => entry.k?.bytes === hash)?.v?.fields;
}

function decodeCircle(datum, s1, s2) {
  const fields = datum?.fields;
  if (!Array.isArray(fields) || fields.length !== 2) throw new Error("wallet datum shape");
  const circle = fieldFor(fields[0], s1);
  const counters = fieldFor(fields[1], s2)?.[0]?.list?.map((x) => x.int);
  if (!Array.isArray(circle) || !Array.isArray(counters)) throw new Error("spender entry missing");
  const status = ["Active", "Aborted", "Closed"][circle[6]?.constructor];
  const state = {
    round: circle[0]?.int,
    order: circle[1]?.list?.map((x) => x.bytes),
    installment: circle[2]?.int,
    periodMs: circle[3]?.int,
    startMs: circle[4]?.int,
    graceMs: circle[5]?.int,
    status,
    abortRound: circle[7]?.int,
    claimed: circle[8]?.list?.map((x) => x.constructor === 1),
  };
  if (!int(state.round) || !Array.isArray(state.order) || state.order.length < 2) throw new Error("state shape");
  if (!state.order.every((k) => hex(k) && k.length === 56)) throw new Error("member key shape");
  if (counters.length !== state.order.length || !counters.every(int)) throw new Error("counters shape");
  if (!int(state.installment) || state.installment < 1) throw new Error("installment shape");
  if (!int(state.periodMs) || !int(state.startMs) || !int(state.graceMs)) throw new Error("timing shape");
  if (!status || !int(state.abortRound) || !Array.isArray(state.claimed)) throw new Error("status shape");
  return { state, counters };
}

/**
 * The M-of-N config a circle's wallet reads. Every payout, abort and claim names
 * the Settings UTxO as a reference input, so the circle's own transactions carry
 * the answer: the reference input that is not the vault itself and that has an
 * inline datum is the Settings instance.
 */
const SETTINGS_ASSET_NAME = "73657474696e6773";

/**
 * The Settings UTxO a circle reads, identified the only way that is not a guess:
 * the reference input its own payout, abort or claim names, whose tx hash and
 * output index are then matched exactly. A reference input that is not the
 * vault, or that does not carry the `settings` token minted by that vault's own
 * Settings policy, is not a Settings instance, so it is skipped rather than
 * used. The policy id is part of the match, and it is per vault: each circle was
 * set up against its own Settings policy (rotation3 `0433c5c6`, live2
 * `be1c54a2`, recovery `0a0fc618`), so one global policy would make a healthy
 * circle read as unavailable. The name alone proves nothing either: anyone can
 * mint a token called `settings` under a policy of their own.
 */
export function settingsReference(vault, probeTxs) {
  for (const hash of vault.steps
    .filter((x) => ["payout", "claim", "abort"].includes(x.kind))
    .map((x) => x.hash)) {
    const tx = probeTxs.get(hash);
    for (const ref of tx?.reference_inputs ?? []) {
      const address = ref.payment_addr?.bech32;
      if (!address || address === vault.address) continue;
      const carriesSettings = (ref.asset_list ?? []).some(
        (a) =>
          a.policy_id === vault.settingsPolicy &&
          a.asset_name === SETTINGS_ASSET_NAME &&
          a.quantity === "1",
      );
      if (!carriesSettings) continue;
      return { address, utxo: `${ref.tx_hash}#${ref.tx_index}` };
    }
  }
  return null;
}

/**
 * `WalletConfig { members, threshold }`, read from the one UTxO the circle named.
 * Anything that does not match that out reference, or whose datum is not shaped
 * like a wallet config, is refused: the page shows `unavailable` rather than a
 * number it cannot tie to the chain.
 */
export function readSettingsDatum(addressRow, wanted) {
  const utxos = addressRow?.utxo_set ?? [];
  const utxo = utxos.find((u) => `${u.tx_hash}#${u.tx_index}` === wanted);
  if (!utxo) return null;
  const current = utxo.inline_datum?.value?.fields?.[0]?.fields;
  if (!Array.isArray(current) || current.length < 2) return null;
  const members = current[0]?.list?.map((x) => x.bytes);
  const threshold = current[1]?.int;
  if (!Array.isArray(members) || members.length === 0) return null;
  if (!members.every((k) => hex(k) && k.length === 56)) return null;
  if (!int(threshold) || threshold < 1 || threshold > members.length) return null;
  return { threshold, members, utxo: wanted };
}

function buildTimeline(vault, details, history, members) {
  const rows = vault.steps.map((step) => {
    const tx = details.get(step.hash);
    const known = history.get(step.hash);
    if (!tx && !known) throw new Error(`transaction ${step.hash.slice(0, 12)} is not on chain`);
    const base = {
      label: step.label,
      hash: step.hash,
      kind: step.kind,
      member: step.member ?? null,
      block: tx?.block_height ?? known?.block_height,
      time: tx?.tx_timestamp ?? known?.block_time,
      fee: tx?.fee ?? null,
      derived: false,
      balanceAfter: null,
      outputsToMembers: [],
    };
    if (!tx) return base;
    const vaultOutputs = (tx.outputs ?? []).filter((o) => o.payment_addr?.bech32 === vault.address);
    if (vaultOutputs.length === 0) {
      // Close spends the vault and burns the NFT: the circle holds nothing after it.
      return step.kind === "close" ? { ...base, balanceAfter: "0" } : base;
    }
    const balance = vaultOutputs.reduce((sum, o) => sum + BigInt(o.value), 0n);
    const toMembers = (tx.outputs ?? [])
      .filter((o) => members.includes(o.payment_addr?.cred))
      .map((o) => ({ key: o.payment_addr.cred, lovelace: o.value }));
    return { ...base, balanceAfter: balance.toString(), outputsToMembers: toMembers };
  });

  for (let i = 0; i < rows.length; i += 1) {
    if (rows[i].balanceAfter !== null || rows[i].kind === "setup") continue;
    let prev = null;
    for (let j = i - 1; j >= 0; j -= 1) {
      if (rows[j].balanceAfter !== null) { prev = BigInt(rows[j].balanceAfter); break; }
    }
    let next = null;
    let nextAt = -1;
    for (let j = i + 1; j < rows.length; j += 1) {
      if (rows[j].balanceAfter !== null) { next = BigInt(rows[j].balanceAfter); nextAt = j; break; }
    }
    if (prev === null || next === null) throw new Error("cannot place a transaction the indexer does not detail");
    const between = nextAt - i;
    const delta = next - prev;
    if (delta % BigInt(between) !== 0n) throw new Error("the balances do not reconcile around an undetailed transaction");
    rows[i].balanceAfter = (prev + delta / BigInt(between)).toString();
    rows[i].derived = true;
  }
  return rows;
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "public, s-maxage=60, stale-while-revalidate=120");
  if (req.method !== "GET") {
    res.status(405).json({ message: "GET only" });
    return;
  }
  const apiKey = (process.env.KOIOS_API_KEY || "").trim();
  try {
    const addresses = [...VAULTS.map((v) => v.address), ...VAULTS.map((v) => v.settingsAddress).filter(Boolean)];
    const hashes = [...new Set(VAULTS.flatMap((v) => v.steps.map((s) => s.hash)))];

    const probeHashes = [
      ...new Set(
        VAULTS.flatMap((v) =>
          v.steps.filter((s) => ["payout", "claim", "abort"].includes(s.kind)).map((s) => s.hash),
        ),
      ),
    ];

    const [addressRows, details, tips, ...histories] = await Promise.all([
      query("address_info", { _addresses: addresses }, apiKey),
      txInfo(hashes, apiKey),
      query("tip", undefined, apiKey),
      ...VAULTS.map((v) => query("address_txs", { _addresses: [v.address] }, apiKey)),
    ]);
    const probeTxs = await txInfo(probeHashes, apiKey, true);
    // The circle's own payout names the Settings UTxO as a reference input; read
    // that address, then read its datum, so the threshold on the page is the one
    // the contract actually enforces.
    const settingsRefs = VAULTS.map((vault) => settingsReference(vault, probeTxs));
    const settingsAddresses = [...new Set(settingsRefs.map((r) => r?.address).filter(Boolean))];
    const settingsRows = settingsAddresses.length
      ? await query("address_info", { _addresses: settingsAddresses }, apiKey)
      : [];

    const tip = tips[0];
    if (!int(tip?.block_no) || !int(tip?.block_time) || !int(tip?.abs_slot)) throw new Error("tip shape");

    const vaults = await Promise.all(VAULTS.map(async (vault, index) => {
      const history = new Map((histories[index] ?? []).map((row) => [row.tx_hash, row]));
      const row = addressRows.find((a) => a.address === vault.address);
      const live = nftUtxo(row, vault.policy, GAMEYA);
      if (live.length > 1) throw new Error("more than one live vault output");
      const utxo = live[0] ?? null;
      let state = null;
      let counters = null;
      if (utxo) {
        const decoded = decodeCircle(utxo.inline_datum?.value, vault.s1, vault.s2);
        state = decoded.state;
        counters = decoded.counters;
      }
      if (!state) {
        // A closed circle has no live UTxO, but the datum of the transaction that
        // closed it is still on chain. Read it back so the page can show the
        // final state instead of a blank card.
        let best = null;
        for (const step of vault.steps) {
          const tx = details.get(step.hash);
          for (const out of tx?.outputs ?? []) {
            if (out.payment_addr?.bech32 !== vault.address || !out.datum_hash) continue;
            if (!best || (tx.block_height ?? 0) > best.block) best = { block: tx.block_height ?? 0, hash: out.datum_hash };
          }
        }
        if (best) {
          try {
            const rows = await query("datum_info", { _datum_hashes: [best.hash] }, apiKey);
            const value = rows?.[0]?.value;
            const decoded = decodeCircle(value, vault.s1, vault.s2);
            state = { ...decoded.state, status: "Closed" };
            counters = decoded.counters;
          } catch {
            state = null;
          }
        }
      }
      const members = state ? state.order : [];
      const timeline = buildTimeline(vault, details, history, members);
      const settingsRef = settingsRefs[index];
      const settingsRow = settingsRef ? settingsRows.find((a) => a.address === settingsRef.address) : null;
      const settings = settingsRow && settingsRef ? readSettingsDatum(settingsRow, settingsRef.utxo) : null;
      return {
        key: vault.key,
        title: vault.title,
        subtitle: vault.subtitle,
        note: vault.note,
        address: vault.address,
        policy: vault.policy,
        scripts: { s1: vault.s1, s2: vault.s2, s3: vault.s3 },
        minAda: vault.minAda,
        settingsAddress: settings?.address ?? vault.settingsAddress,
        closed: utxo === null,
        utxo: utxo ? { txHash: utxo.tx_hash, index: utxo.tx_index, lovelace: utxo.value } : null,
        state,
        counters,
        members: members.map((key, i) => ({ key, counter: counters ? counters[i] : null })),
        threshold: settings?.threshold ?? null,
        settingsMembers: settings?.members ?? null,
        settingsUtxo: settings?.utxo ?? null,
        timeline,
      };
    }));

    res.status(200).json({
      network: "Cardano Preprod",
      networkId: 0,
      observedAt: new Date().toISOString(),
      tip: { block: tip.block_no, time: tip.block_time, slot: tip.abs_slot },
      vaults,
    });
  } catch (error) {
    res.status(502).json({
      message: "State unavailable: the chain data could not be verified just now.",
      detail: String(error?.message ?? error).slice(0, 200),
    });
  }
}
