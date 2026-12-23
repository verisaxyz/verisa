#!/usr/bin/env node
// Keeper loop for the VPS. Every cycle:
//   - no epoch, or the last one is closed  → open a new epoch
//   - epoch open and past revealAfter       → close it (aggregate, post, reveal, publish)
//   - epoch open                            → small operator coverage run (house), throttled
//   - always                                → settle flagged results (slash after 24h / rejected dispute), hunter roots
// Run under systemd (deploy/verisa-keeper.service). Requires OPENROUTER_API_KEY.
import { loadEnv } from './lib/config.mjs';
loadEnv();
const E = await import('./lib/epoch.mjs');

const CYCLE_MS = Number(process.env.KEEPER_CYCLE_MS || 60 * 60 * 1000);
const HOUSE_PER_CYCLE = Number(process.env.HOUSE_PROBES || 2);
const AUTO_OPEN = process.env.KEEPER_AUTO_OPEN !== '0';

// No public verdicts before the detector is validated (brief §8): reference-vs-reference = match and the
// different-model control detected. Epochs only include models that passed; the others are tried again
// before each new epoch, at most once a day per model.
async function validateMissing() {
  const { DATA, MODELS } = await import('./lib/config.mjs');
  const { readJson } = await import('./lib/store.mjs');
  const { join } = await import('node:path');
  const { validate } = await import('./validate.mjs');
  const passed = await E.validatedModels();
  const last = new Map(((await readJson(join(DATA, 'validation.json')))?.results || []).map(r => [r.model, Date.parse(r.at) || 0]));
  for (const m of MODELS) if (!passed.includes(m.id) && Date.now() - (last.get(m.label) || 0) > 24 * 3600_000) await validate(40, m.id).catch(e => console.error('[keeper] validate', m.label, e.message));
  return (await E.validatedModels()).length > 0;
}

async function cycle() {
  if (!process.env.OPENROUTER_API_KEY) { console.log('[keeper] OPENROUTER_API_KEY missing; idle'); return; }
  await E.settle().catch(e => console.error('[keeper] settle', e.message)); // slashes + hunter roots for past epochs
  const cur = await E.currentEpoch();
  const now = Math.floor(Date.now() / 1000);
  if (cur?.state === 'open' && now >= cur.revealAfter) { await E.closeEpoch(); return; }
  if ((!cur || cur.state === 'closed') && AUTO_OPEN) {
    if (!(await validateMissing())) { console.log('[keeper] no model has passed detector validation yet; trying again within a day'); return; }
    await E.openEpoch();
    await E.houseRun(HOUSE_PER_CYCLE); return; // first answers right away, not one cycle later
  }
  if (cur?.state === 'open') await E.houseRun(HOUSE_PER_CYCLE);
}

for (;;) {
  try { await cycle(); } catch (e) { console.error('[keeper]', e.message); }
  await new Promise(r => setTimeout(r, CYCLE_MS));
}
