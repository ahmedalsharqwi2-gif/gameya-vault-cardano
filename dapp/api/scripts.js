// Applied Plutus V3 script code for one deployed circle, read from chain.
//
// The browser needs the *applied* scripts to build a transaction. They are
// published on chain as reference scripts, so Koios will hand back the exact
// bytes that are already securing the vault — no re-derivation, no chance of a
// parameter mismatch.

const KOIOS = "https://preprod.koios.rest/api/v1";

const SCRIPTS = {
  rotation3: {
    wallet: "cb615f38564dcba9a00d70eed841aa5b89f8bed3312ad6e7029bba7b",
    s1: "9c58dc85b282534c67623bfa086d83d528e33f7cb3406e5ef6b0d825",
    s2: "7717222fcbd30e116b157a657ee1c9287a7fbee12f9abdaeb5774156",
    s3: "3e9d1fe461a57ee3b977cacd07aacec6430d213832fb849aec612338",
  },
  live2: {
    wallet: "dfb859ce2cb71d67691181400ba45acff4bb30902388d4820a334a6b",
    s1: "176271902a155281107ddcfdbe07b679ddef1e88ebf64247dd3b5051",
    s2: "27f36d186adf5cf87f70f232aacdc84d2a11082f24f9b7dd7b568fa1",
    s3: "a3d56b85192bed937e6321f0d97a6a911cbf6bbad82810f92fdcc344",
  },
  recovery: {
    wallet: "4c712b33e6dc621ea038da5ea4f2cccc9c7729b02370867289e27f5a",
    s1: "18c8ebec7ca9c4e5110c98140e72bd0e60de3d4430adb49215ab7030",
    s2: "d706e86992caa9d6b880cec01bd4f0cb2ab2a96b9b9e0666b916c366",
    s3: "a3d56b85192bed937e6321f0d97a6a911cbf6bbad82810f92fdcc344",
  },
};

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "public, s-maxage=3600, stale-while-revalidate=86400");
  const key = String(req.query?.key ?? "");
  const set = SCRIPTS[key];
  if (!set) {
    res.status(404).json({ message: "unknown circle" });
    return;
  }
  try {
    const apiKey = (process.env.KOIOS_API_KEY || "").trim();
    const response = await fetch(`${KOIOS}/script_info`, {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
        ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify({ _script_hashes: Object.values(set) }),
      signal: AbortSignal.timeout(9000),
    });
    if (!response.ok) throw new Error(`Koios ${response.status}`);
    const rows = await response.json();
    if (!Array.isArray(rows)) throw new Error("shape");
    const byHash = new Map(rows.map((r) => [r.script_hash, r.bytes]));
    const out = {};
    for (const [name, hash] of Object.entries(set)) {
      const bytes = byHash.get(hash);
      if (typeof bytes !== "string" || !/^[0-9a-f]+$/.test(bytes)) throw new Error(`missing ${name}`);
      out[name] = bytes;
    }
    res.status(200).json({ key, scripts: out });
  } catch (error) {
    res.status(502).json({ message: "Scripts unavailable just now.", detail: String(error?.message ?? error).slice(0, 160) });
  }
}
