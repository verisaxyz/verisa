// Run probes against any OpenAI-compatible endpoint and a reference, then compare.
// Keys are passed in by the caller and only ever sent to the URL they belong to.
import { randomBytes } from 'node:crypto';
import { generateProbes } from './probes.mjs';
import { evaluate, PARAMS } from './stats.mjs';

export const OPENROUTER = 'https://openrouter.ai/api/v1';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** side: { url, key, model, provider? }  (provider pins an OpenRouter endpoint, no fallback) */
export async function ask(side, prompt, { timeoutMs = 120000, retries = 3 } = {}) {
  const body = { model: side.model, messages: [{ role: 'user', content: prompt }], temperature: 0, top_p: 1, max_tokens: 1024 };
  if (side.provider) body.provider = { only: [side.provider], allow_fallbacks: false };
  if (new URL(side.url).hostname === 'openrouter.ai') body.reasoning = { effort: 'low', exclude: true };
  for (let i = 0; ; i++) {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), timeoutMs); let error, status = 0;
    try {
      const r = await fetch(side.url.replace(/\/+$/, '') + '/chat/completions', { method: 'POST', signal: ctl.signal, headers: { 'content-type': 'application/json', ...(side.key ? { authorization: `Bearer ${side.key}` } : {}) }, body: JSON.stringify(body) });
      status = r.status; const raw = await r.text(); let j = null; try { j = JSON.parse(raw); } catch { /* not JSON */ }
      const text = j?.choices?.[0]?.message?.content?.replace(/<think>[\s\S]*?<\/think>/g, '').trim();
      if (r.ok && text) return { ok: true, text };
      error = r.ok ? 'empty answer' : (j?.error?.message || `HTTP ${status}`);
    } catch (e) { error = e.name === 'AbortError' ? 'timed out' : (e.cause?.code || e.message); } finally { clearTimeout(t); }
    if (i >= retries || !(status === 0 || status === 429 || status >= 500)) return { ok: false, error: String(error).slice(0, 200) };
    await sleep((status === 429 ? 5000 : 1500) * 2 ** i);
  }
}

/** Plain reading of a local run. This is your own measurement, not a published Verisa verdict. */
export function reading(ev) {
  if (ev.n < PARAMS.minProbesForVerdict) return 'pending';
  if (ev.p < PARAMS.pMismatch && ev.n >= PARAMS.minProbesToFlag) return 'different';
  if (ev.p < PARAMS.pInconclusive) return 'inconclusive';
  return 'match';
}

/** Ask the target once and the reference twice per probe, at the same time. */
export async function check({ target, reference, probes = 60, seed = randomBytes(16).toString('hex'), concurrency = 3, onProgress } = {}) {
  if (!target?.url || !target?.model || !reference?.url || !reference?.model) throw new Error('target and reference need a url and a model');
  const set = generateProbes(seed, probes), rows = new Array(set.length), errors = []; let next = 0, done = 0;
  await Promise.all(Array.from({ length: Math.min(concurrency, set.length) }, async () => {
    while (next < set.length) {
      const k = next++, p = set[k], [t, a, b] = await Promise.all([ask(target, p.prompt), ask(reference, p.prompt), ask(reference, p.prompt)]);
      for (const [role, x] of [['target', t], ['reference', a], ['reference', b]]) if (!x.ok) errors.push(`${role}: ${x.error}`);
      const side = (x) => (x.ok ? { text: x.text } : null);
      rows[k] = { probeId: p.id, prompt: p.prompt, expected: p.expected, target: side(t), ref1: side(a), ref2: side(b) };
      onProgress?.(++done, set.length);
    }
  }));
  const ev = evaluate(rows, { seed }); return { seed, reading: reading(ev), result: ev, rows, errors };
}
