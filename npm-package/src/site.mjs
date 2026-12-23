// Read verisa.xyz and recompute a published epoch from its raw data.
import { StandardMerkleTree } from '@openzeppelin/merkle-tree';
import { generateProbes } from './probes.mjs';
import { evaluate } from './stats.mjs';
import { keccak256Text } from './hash.mjs';

export const SITE = 'https://verisa.xyz';
async function get(url) { const r = await fetch(url, { signal: AbortSignal.timeout(60000) }); if (r.status === 404) return null; if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`); return r.text(); }
const json = async (url) => { const t = await get(url); return t == null ? null : JSON.parse(t); };
export const status = (site = SITE) => json(`${site}/api/status`);
export const proof = (site = SITE) => json(`${site}/api/proof`);

/** Same leaves as the engine: one per raw call. */
export function dataRoot(records) {
  const leaves = records.map((r) => [r.runId, r.probeId, r.role, r.endpoint, keccak256Text(JSON.stringify({ text: r.text ?? null, error: r.error ?? null, ts: r.ts }))]).sort((a, b) => (a.join('|') < b.join('|') ? -1 : 1));
  return leaves.length ? StandardMerkleTree.of(leaves, ['string', 'string', 'string', 'string', 'bytes32']).root : null;
}
export function rowsFor(records, probesById) {
  const runs = new Map();
  for (const r of records) { const k = `${r.runId}:${r.probeId}`; if (!runs.has(k)) runs.set(k, { probeId: r.probeId, expected: probesById.get(r.probeId)?.expected ?? null }); runs.get(k)[r.role] = r.ok ? { text: r.text, logprobs: r.logprobs, hunter: r.hunter } : null; }
  return [...runs.values()];
}
/** Pure check of one epoch's files. set = probes.json, raw = parsed raw.jsonl, results = results.json */
export function verifyEpoch(id, { set, raw, results }, expectedHash = null) {
  const probeSetHash = keccak256Text(JSON.stringify(set));
  const generated = JSON.stringify(generateProbes(set.seed, set.probes.length, set.version)) === JSON.stringify(set.probes);
  const byId = new Map(set.probes.map((p) => [p.id, p]));
  const rows = results.map((r) => {
    const recs = raw.filter((x) => x.model === r.model && x.target === r.tag), ev = evaluate(rowsFor(recs, byId), { seed: `${id}:${r.model}:${r.tag}`, version: r.version });
    return { model: r.model, tag: r.tag, published: r.status, recomputed: ev.status, p: ev.p, n: ev.n, statsOk: ev.status === r.status && ev.n === r.n && Math.abs(ev.p - r.p) < 1e-12 && ev.scoreE6 === r.scoreE6, rootOk: dataRoot(recs) === r.dataRoot };
  });
  const hashOk = expectedHash ? expectedHash.toLowerCase() === probeSetHash : null;
  return { epoch: Number(id), probeSetHash, hashOk, probesFromSeed: generated, results: rows, ok: generated && hashOk !== false && rows.length > 0 && rows.every((r) => r.statsOk && r.rootOk) };
}
export async function verify(id, { site = SITE, hash = null } = {}) {
  if (!/^\d+$/.test(String(id))) throw new Error('epoch must be a number');
  const base = `${site}/data/epochs/${id}`, [set, rawText, results] = await Promise.all([json(`${base}/probes.json`), get(`${base}/raw.jsonl`), json(`${base}/results.json`)]);
  if (!set || rawText == null || !results) throw new Error(`epoch ${id} is not published yet`);
  if (!hash) { const s = await status(site).catch(() => null); for (const e of [s?.epoch, s?.previous?.epoch]) if (e?.hash && String(e.id) === String(id)) hash = e.hash; }
  return verifyEpoch(id, { set, raw: rawText.split('\n').filter(Boolean).map((l) => JSON.parse(l)), results }, hash);
}
