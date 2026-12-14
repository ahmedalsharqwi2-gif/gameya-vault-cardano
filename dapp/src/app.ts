// Gameya Vault — the browser side.
//
// Two things live here and they are deliberately different:
//
//   1. The replay. Every step is a transaction that is already on Preprod; the
//      page reads them back from /api/state and plays them in order. Nothing is
//      simulated: if a transaction cannot be read the whole state request fails
//      and the page says so instead of showing a number it cannot back.
//   2. The wallet panel. It builds the real transaction for the circle you are
//      looking at, with the same builders the CLI and the CI suite use, then
//      hands it to your extension to sign. The builder bundle is loaded only
//      when you actually connect, so reading the page costs nothing.

const EXPLORER = "https://preprod.cexplorer.io";

let data: any = null;
let current: any = null;
let walletModule: any = null;
let walletKeys: string[] = [];
let playTimer: number | null = null;
let cursor = 0;

const $ = (id: string) => document.getElementById(id)!;
const el = (tag: string, cls?: string, text?: string) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
};

const ada = (lovelace: string | number | bigint) => {
  const value = BigInt(lovelace ?? 0);
  const whole = value / 1_000_000n;
  const frac = (value % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : `${whole}`;
};
const short = (hash: string, head = 8, tail = 6) => (hash ? `${hash.slice(0, head)}…${hash.slice(-tail)}` : "");
const stamp = (ms: number) => new Date(ms).toISOString().replace("T", " ").slice(0, 16) + " UTC";

function tabStatus(v: any) {
  if (!v.state) return v.closed ? "Closed" : "—";
  if (v.state.status !== "Active") return v.state.status;
  const w = windowFor(v);
  if (v.state.round >= v.members.length) return "Complete";
  return w && w.closed ? "Active · window lapsed" : "Active";
}

function windowFor(v: any) {
  const s = v.state;
  if (!s) return null;
  const open = s.startMs + s.round * s.periodMs;
  const close = s.startMs + (s.round + 1) * s.periodMs + s.graceMs;
  return { open, close, closed: Date.now() > close, notYet: Date.now() < open };
}

async function walletApi() {
  if (!walletModule) walletModule = await import("./wallet.js");
  return walletModule;
}

/* ---------------------------------------------------------------- rendering */

function renderTabs() {
  const box = $("tabs");
  box.innerHTML = "";
  for (const vault of data.vaults) {
    const status = tabStatus(vault);
    const button = el("button", `tab${vault.key === current.key ? " active" : ""}`) as HTMLButtonElement;
    button.innerHTML = `<strong>${vault.title}</strong><span>${vault.members.length || ""} members · ${status}</span>`;
    button.onclick = () => {
      current = vault;
      stopPlay();
      cursor = 0;
      renderAll();
    };
    box.appendChild(button);
  }
}

function renderState() {
  const card = $("stateCard");
  const v = current;
  card.innerHTML = "";
  const head = el("div", "stateHead");
  const left = el("div");
  left.appendChild(el("h2", "stateTitle", v.title));
  left.appendChild(el("p", "muted", v.subtitle));
  head.appendChild(left);
  const badge = tabStatus(v);
  const badgeClass = badge.includes("lapsed") ? "aborted" : badge.startsWith("Active") ? "active" : badge.toLowerCase();
  head.appendChild(el("span", `status ${badgeClass}`, badge));
  card.appendChild(head);

  if (!v.state) {
    card.appendChild(
      el(
        "p",
        "muted",
        "This circle is closed: the NFT was burned and its vault UTxO no longer exists. The transactions below are what closed it.",
      ),
    );
  } else {
    const s = v.state;
    const pot = BigInt(s.installment) * BigInt(v.members.length);
    const kpis = el("div", "kpis");
    const kpi = (value: string, label: string) => {
      const box = el("div", "kpi");
      box.appendChild(el("b", undefined, value));
      box.appendChild(el("span", undefined, label));
      return box;
    };
    const complete = s.round >= v.members.length && s.status === "Active";
    const where =
      s.status === "Closed"
        ? `Closed at round ${s.round + 1}`
        : s.status === "Aborted"
          ? `Stopped at round ${s.round + 1}`
          : complete
            ? "Complete"
            : `Round ${s.round + 1} / ${v.members.length}`;
    kpis.appendChild(kpi(where, complete ? "every member has taken the pot" : "position in the rotation"));
    kpis.appendChild(kpi(`${ada(s.installment)} tADA`, "instalment each"));
    kpis.appendChild(kpi(`${ada(pot)} tADA`, "the pot"));
    kpis.appendChild(
      kpi(v.utxo ? `${ada(v.utxo.lovelace)} tADA` : "spent", v.utxo ? "in the vault now" : "the vault UTxO is gone"),
    );
    card.appendChild(kpis);

    const table = el("table", "members");
    table.innerHTML = "<thead><tr><th>#</th><th>member key</th><th>paid up to round</th><th>this round</th></tr></thead>";
    const body = el("tbody");
    v.members.forEach((m: any, i: number) => {
      const tr = el("tr");
      const mine = walletKeys.includes(m.key);
      tr.appendChild(el("td", mine ? "you" : "", `${i + 1}${mine ? " (you)" : ""}`));
      const keyCell = el("td", mine ? "you" : "", short(m.key, 10, 8));
      keyCell.title = m.key;
      tr.appendChild(keyCell);
      const paid = m.counter;
      const rounds = paid === null ? "—" : paid < 0 ? "nothing yet" : `round ${paid}`;
      tr.appendChild(el("td", paid !== null && paid >= s.round ? "paid" : "unpaid", rounds));
      tr.appendChild(
        el("td", s.status === "Active" && i === s.round ? "paid" : "", s.status === "Active" && i === s.round ? "takes the pot" : "—"),
      );
      body.appendChild(tr);
    });
    table.appendChild(body);
    card.appendChild(table);

    const w = windowFor(v);
    const win = el("div", "window");
    if (w) {
      const line = complete
        ? `The rotation is <b>complete</b>: all ${v.members.length} members took the pot once. Nothing is owed, and the vault's reserve stays there until the members Close it.`
        : s.status !== "Active"
          ? `The circle is <b>${s.status}</b>; no round is running.`
          : w.closed
            ? `This round's window <b>closed</b> at ${stamp(w.close)}. A payout can no longer run; the exit path is abort, then each member claims.`
            : w.notYet
              ? `This round's window opens at <b>${stamp(w.open)}</b> and closes at ${stamp(w.close)}.`
              : `This round's window is <b>open</b> until ${stamp(w.close)}.`;
      win.innerHTML = `${line}<br />Window rule: opens at start + round × period, closes at start + (round + 1) × period + grace (period ${Math.round(
        s.periodMs / 60000,
      )} min, grace ${Math.round(s.graceMs / 60000)} min).`;
    }
    card.appendChild(win);
  }

  const last = v.timeline[v.timeline.length - 1];
  if (last) {
    const when = new Date(last.time * 1000).toISOString().replace("T", " ").slice(0, 16);
    card.appendChild(
      el(
        "p",
        "muted",
        `Last transaction in this circle: block ${last.block.toLocaleString("en-US")}, confirmed ${when} UTC.`,
      ),
    );
  }

  const links = el("div", "window");
  links.innerHTML =
    `vault address <span class="addr">${v.address}</span><br />` +
    `NFT policy <span class="addr">${v.policy}</span><br />` +
    `S1 <span class="addr">${short(v.scripts.s1, 10, 6)}</span> · S2 <span class="addr">${short(v.scripts.s2, 10, 6)}</span> · S3 <span class="addr">${short(
      v.scripts.s3,
      10,
      6,
    )}</span><br />` +
    (v.threshold
      ? `Settings threshold: <b>${v.threshold} of ${v.settingsMembers?.length ?? v.members.length}</b> signatures, read from the Settings UTxO ${v.settingsUtxo ? `<span class="addr">${v.settingsUtxo}</span>` : ""}`
      : "Settings threshold: not read for this circle") +
    ` · <a href="${EXPLORER}/address/${v.address}" target="_blank" rel="noreferrer">address on the explorer ↗</a>`;
  card.appendChild(links);
  card.appendChild(el("p", "muted", v.note));
}

function renderTimeline() {
  const box = $("timeline");
  box.innerHTML = "";
  current.timeline.forEach((tx: any, i: number) => {
    const row = el("div", `tx${i < cursor ? " done" : ""}${i === cursor - 1 ? " now" : ""}`);
    row.appendChild(el("span", "idx", String(i + 1).padStart(2, "0")));
    const label = el("span");
    label.appendChild(el("span", `kind ${tx.kind}`, tx.kind));
    label.appendChild(document.createTextNode("  " + tx.label));
    row.appendChild(label);
    const bal = el("span", "bal");
    bal.innerHTML = tx.balanceAfter === null ? "no vault output" : `vault <b>${ada(tx.balanceAfter)}</b> tADA`;
    row.appendChild(bal);
    const link = el("a", undefined, `block ${tx.block} ↗`) as HTMLAnchorElement;
    link.href = `${EXPLORER}/tx/${tx.hash}`;
    link.target = "_blank";
    link.rel = "noreferrer";
    row.appendChild(link);
    box.appendChild(row);
  });
  $("barFill").style.width = `${(cursor / current.timeline.length) * 100}%`;
}

function narrate(index: number) {
  const node = $("narrator");
  const tx = current.timeline[index];
  if (!tx) {
    node.textContent =
      index < 0 ? "Pick a circle, then play its cycle." : "That is the whole cycle, read back from Preprod.";
    return;
  }
  if (tx.balanceAfter === null) {
    node.textContent = `${tx.label} — block ${tx.block}. A setup transaction: it published scripts or launched the Settings instance and never touched the circle's own vault.`;
    return;
  }
  const before = index === 0 ? 0n : BigInt(current.timeline[index - 1]?.balanceAfter ?? 0);
  const after = BigInt(tx.balanceAfter);
  const delta = after - before;
  const money =
    delta > 0n
      ? `a member paid ${ada(delta)} tADA in`
      : delta < 0n
        ? `${ada(-delta)} tADA left the vault`
        : "the state moved and no value did";
  const fee = tx.fee ? ` Fee ${ada(tx.fee)} tADA, paid by the sender and never by the pot.` : "";
  const gap = tx.derived ? " The indexer has no detail for this transaction, so its balance is placed from its neighbours." : "";
  node.textContent = `${tx.label} — block ${tx.block}: ${money}. Vault ${ada(before)} → ${ada(after)} tADA.${fee}${gap}`;
}

function renderAll() {
  renderTabs();
  renderState();
  renderTimeline();
  narrate(cursor - 1);
  renderWallet();
}

/* ------------------------------------------------------------------- replay */

function stopPlay() {
  if (playTimer !== null) {
    window.clearInterval(playTimer);
    playTimer = null;
  }
  ($("play") as HTMLButtonElement).textContent = "▶ Play the cycle";
}

function stepOnce() {
  if (!current) return;
  if (cursor >= current.timeline.length) {
    stopPlay();
    return;
  }
  cursor += 1;
  renderTimeline();
  narrate(cursor - 1);
}

function startPlay() {
  if (!current) return;
  if (cursor >= current.timeline.length) cursor = 0;
  ($("play") as HTMLButtonElement).textContent = "⏸ Pause";
  playTimer = window.setInterval(() => {
    if (cursor >= current!.timeline.length) {
      stopPlay();
      return;
    }
    stepOnce();
  }, 1100);
  stepOnce();
}

/* ------------------------------------------------------------------- wallet */

function logLine(text: string, tone?: "ok" | "err") {
  const box = $("log");
  if (!box) return;
  box.appendChild(el("div", tone, text));
  box.scrollTop = box.scrollHeight;
}

function detectedWallets(): string[] {
  const cardano = (window as any).cardano;
  if (!cardano) return [];
  return Object.keys(cardano).filter((key) => key !== "__proto__" && typeof cardano[key]?.enable === "function");
}

async function buildAndSend(kind: "deposit" | "payout" | "abort" | "claim", memberIndex: number) {
  const log = (text: string, tone?: "ok" | "err") => logLine(text, tone);
  try {
    const api = await walletApi();
    await api.send(kind, memberIndex, current, log);
    await load();
  } catch (error: any) {
    log(`Failed: ${error?.message ?? error}`, "err");
  }
}

function renderWallet() {
  const box = $("walletBox");
  box.innerHTML = "";
  const v = current;

  if (!walletKeys.length) {
    const wallets = detectedWallets();
    box.appendChild(
      el(
        "p",
        "muted",
        wallets.length
          ? "Wallet extensions detected in this browser:"
          : "No Cardano wallet extension in this browser. Everything else on this page still works: the state and the whole cycle are read from the chain, no wallet needed.",
      ),
    );
    if (wallets.length) {
      const row = el("div", "walletRow");
      for (const name of wallets) {
        const button = el("button", "primary", name) as HTMLButtonElement;
        button.onclick = async () => {
          try {
            const api = await walletApi();
            walletKeys = await api.connect(name);
            renderAll();
          } catch (error: any) {
            alert(error?.message ?? String(error));
          }
        };
        row.appendChild(button);
      }
      box.appendChild(row);
    }
    box.appendChild(
      el(
        "p",
        "muted",
        "The wallet only signs. This page builds the transaction with the project's own builders, shows you the fee and every output first, and never sees a seed phrase.",
      ),
    );
    return;
  }

  const addr = el("p", "addr", `your payment key ${walletKeys[0]}`);
  box.appendChild(addr);
  const disconnect = el("button", "ghost", "Disconnect") as HTMLButtonElement;
  disconnect.onclick = async () => {
    const api = await walletApi();
    api.disconnect();
    walletKeys = [];
    renderAll();
  };
  box.appendChild(disconnect);

  const mine = v.members.findIndex((m: any) => walletKeys.includes(m.key));
  const me = el("div", `me ${mine >= 0 ? "good" : "warn"}`);
  me.textContent =
    mine >= 0
      ? `You are member ${mine + 1} of this circle.`
      : "This wallet's key is not a member of this circle, so the contract would refuse its signature. Switch circle or switch wallet.";
  box.appendChild(me);

  const actions = el("div");
  const log = el("div", "log");
  log.id = "log";

  if (v.state) {
    const s = v.state;
    const w = windowFor(v);
    if (mine >= 0) {
      const paidUpTo = v.counters[mine];
      const canDeposit = s.status === "Active" && s.round < v.members.length && paidUpTo < s.round && !(w && w.closed);
      const deposit = el("button", "primary wide", `Pay my instalment · ${ada(s.installment)} tADA`) as HTMLButtonElement;
      deposit.disabled = !canDeposit;
      deposit.onclick = () => buildAndSend("deposit", mine);
      actions.appendChild(deposit);
      if (!canDeposit) {
        actions.appendChild(
          el(
            "p",
            "muted",
            paidUpTo >= s.round
              ? "You have already paid this round."
              : w?.closed
                ? "This round's window has closed, so a payment now would only have to be claimed back after an abort."
                : "Nothing to pay in this circle right now.",
          ),
        );
      }
      if (s.status === "Aborted" && !s.claimed[mine]) {
        const owed = BigInt(v.counters[mine] - s.abortRound + 1 > 0 ? (v.counters[mine] - s.abortRound + 1) * s.installment : 0);
        const claim = el("button", "primary wide", `Claim my ${ada(owed)} tADA`) as HTMLButtonElement;
        claim.disabled = owed <= 0n;
        claim.onclick = () => buildAndSend("claim", mine);
        actions.appendChild(claim);
      }
    }

    const everyonePaid = v.counters.every((c: number) => c >= s.round);
    if (s.status === "Active" && everyonePaid && s.round < v.members.length && w && !w.closed && !w.notYet) {
      const pot = BigInt(s.installment) * BigInt(v.members.length);
      const need = v.threshold ?? 1;
      const payout = el("button", "primary wide", `Pay round ${s.round + 1}'s pot · ${ada(pot)} tADA`) as HTMLButtonElement;
      payout.disabled = need > 1;
      payout.onclick = () => buildAndSend("payout", mine);
      actions.appendChild(payout);
      if (need > 1) {
        actions.appendChild(
          el(
            "p",
            "muted",
            `This circle's Settings threshold is ${need} of ${v.members.length}: the payout needs ${need} signatures, so it is built and co-signed with the CLI. One wallet cannot produce them alone, and this page will not pretend otherwise.`,
          ),
        );
      }
    }

    if (s.status === "Active" && w?.closed) {
      const need = v.threshold ?? 1;
      const abort = el("button", "wide", "Abort the round") as HTMLButtonElement;
      abort.disabled = need > 1;
      abort.onclick = () => buildAndSend("abort", mine);
      actions.appendChild(abort);
      actions.appendChild(
        el(
          "p",
          "muted",
          need > 1
            ? `Abort also needs ${need} signatures on this circle, so it runs from the CLI with the members present.`
            : "Abort moves the state and no value. After it, each member claims their own contributions.",
        ),
      );
    }
  } else {
    actions.appendChild(el("p", "muted", "This circle is closed; there is nothing left to do in it."));
  }

  box.appendChild(actions);
  box.appendChild(log);
}

/* --------------------------------------------------------------------- boot */

async function load() {
  const forced = new URLSearchParams(location.search).has("snapshot");
  let body = null;
  let live = false;
  if (!forced) {
    try {
      const res = await fetch("/api/state");
      if (res.ok) {
        body = await res.json();
        live = true;
      }
    } catch {
      body = null;
    }
  }
  if (!live) {
    try {
      const res = await fetch("/snapshot.json");
      if (res.ok) body = await res.json();
    } catch {
      body = null;
    }
  }
  if (!body) {
    $("stateCard").innerHTML = "";
    $("stateCard").appendChild(el("h2", undefined, "State unavailable"));
    $("stateCard").appendChild(
      el(
        "p",
        "muted",
        "The chain could not be read just now, and no snapshot is available. Nothing is shown rather than a stale number.",
      ),
    );
    $("tip").textContent = "chain read failed";
    return;
  }
  data = body;
  $("tip").textContent = live
    ? `tip block ${data.tip.block.toLocaleString("en-US")}`
    : `snapshot · block ${data.tip.block.toLocaleString("en-US")}`;
  $("network").textContent = data.network;
  const stamp = new Date(data.observedAt).toISOString().replace("T", " ").slice(0, 19);
  $("observed").textContent = live ? `live read at ${stamp} UTC` : `snapshot captured at ${stamp} UTC`;
  const banner = $("banner");
  if (live) {
    banner.hidden = true;
  } else {
    banner.hidden = false;
    banner.textContent =
      `Live chain read unavailable just now. What you see is a snapshot captured at block ${data.tip.block.toLocaleString("en-US")} (${stamp} UTC). ` +
      "Every transaction and balance in it is real; the balance is as of that block, not now.";
  }
  const keep = current ? current.key : null;
  current = data.vaults.find((v) => v.key === keep) ?? data.vaults[0];
  renderAll();
}

$("play").addEventListener("click", () => {
  if (playTimer !== null) stopPlay();
  else startPlay();
});
$("step").addEventListener("click", () => {
  stopPlay();
  stepOnce();
});
$("reset").addEventListener("click", () => {
  stopPlay();
  cursor = 0;
  renderTimeline();
  narrate(-1);
});

load().catch((error) => {
  $("stateCard").innerHTML = "";
  $("stateCard").appendChild(el("h2", undefined, "State unavailable"));
  $("stateCard").appendChild(el("p", "muted", String(error?.message ?? error)));
});
