// File layout
//   data/epochs/current.json              open epoch (seed, hash, revealAfter)   private
//   data/epochs/<id>/probes.json          the probe set                          private until reveal
//   data/epochs/<id>/targets.json         endpoint snapshot at opening           private
//   data/epochs/<id>/raw.jsonl            every call, append-only                private until reveal
//   data/public/epochs/<id>/...           published after the epoch: probes, raw, results, trees, claims
//   data/status.json                      what the web status board reads
import { mkdir, readFile, writeFile, appendFile, copyFile, rename } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { DATA } from './config.mjs';

export const P = {
  epochs: () => join(DATA, 'epochs'),
  current: () => join(DATA, 'epochs', 'current.json'),
  epoch: id => join(DATA, 'epochs', String(id)),
  probes: id => join(DATA, 'epochs', String(id), 'probes.json'),
  targets: id => join(DATA, 'epochs', String(id), 'targets.json'),
  raw: id => join(DATA, 'epochs', String(id), 'raw.jsonl'),
  final: id => join(DATA, 'epochs', String(id), 'raw.final.jsonl'),   // the calls the verdicts were computed from
  meta: id => join(DATA, 'epochs', String(id), 'epoch.json'),         // public facts: id, hash, times
  pub: id => join(DATA, 'public', 'epochs', String(id)),
  status: () => join(DATA, 'status.json'),
  scans: () => join(DATA, 'scans.json'),
};

export async function readJson(f, fallback = null) {
  // only a missing file means "nothing yet". A damaged file must stop the caller: treating it as
  // empty would reopen epoch 1 over real data or forget today's spend.
  try { return JSON.parse(await readFile(f, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return fallback; throw e; }
}
/** Written beside the target, then renamed, so the web process and the keeper never read half a file. */
export async function writeText(f, text) {
  await mkdir(join(f, '..'), { recursive: true });
  const tmp = `${f}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  await writeFile(tmp, text, { mode: 0o600 });
  for (let i = 0; ; i++) {
    try { return await rename(tmp, f); }
    catch (e) { if (i >= 8 || !['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) throw e; await new Promise(r => setTimeout(r, 25 * (i + 1))); }   // Windows: target briefly open
  }
}
export async function writeJson(f, v) {
  await writeText(f, JSON.stringify(v, null, 2));
}
export async function appendRaw(id, records) {
  await mkdir(P.epoch(id), { recursive: true });
  await appendFile(P.raw(id), records.map(r => JSON.stringify(r)).join('\n') + '\n');
}
/** Lines cut short by a crash are skipped, never fatal. A closed epoch reads its frozen copy. */
export async function readRaw(id, file = existsSync(P.final(id)) ? P.final(id) : P.raw(id)) {
  if (!existsSync(file)) return [];
  const out = [];
  for (const l of (await readFile(file, 'utf8')).split('\n')) if (l) try { out.push(JSON.parse(l)); } catch { /* partial line */ }
  return out;
}
export async function publish(id, files) {
  await mkdir(P.pub(id), { recursive: true });
  for (const [src, name] of files) if (existsSync(src)) await copyFile(src, join(P.pub(id), name));
}
