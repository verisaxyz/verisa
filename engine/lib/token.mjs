// What the site shows about the token. The owner's panel (/studio) is a separate service with its own user, because it can
// hold a buyback wallet; this process never sees that wallet or the studio key. It only reads the panel's public view over
// localhost and keeps the last copy on disk, so a panel restart never hides the contract address.
import { join } from 'node:path';
import { DATA } from './config.mjs';
import { readJson, writeJson } from './store.mjs';

const STUDIO = (process.env.STUDIO_URL || 'http://127.0.0.1:3621').replace(/\/$/, '');
const COPY = join(DATA, 'token-view.json'), FRESH = 15_000;
let last = null, at = 0, asking = null;

async function ask() {
  const r = await fetch(`${STUDIO}/api/token`, { signal: AbortSignal.timeout(2500) });
  if (!r.ok) throw new Error(`studio ${r.status}`);
  const v = await r.json();
  if (typeof v?.live !== 'boolean') throw new Error('unexpected answer');
  if (JSON.stringify(v) !== JSON.stringify(last)) { last = v; await writeJson(COPY, v).catch(() => {}); }
}
async function view() {
  last ??= await readJson(COPY, null).catch(() => null);
  if (Date.now() - at >= FRESH) {
    asking ||= ask().catch(() => {}).finally(() => { at = Date.now(); asking = null; });
    await asking;
  }
  return last || { live: false };
}
/** the contract address, for the holder levels */
export const config = async () => { const v = await view(); return { ca: v.live ? v.ca : '' }; };

export async function publicView() {
  const v = await view(), live = !!(v.live && v.ca), explorer = v.explorer || 'https://robinhoodchain.blockscout.com';
  const url = tx => `${explorer}/tx/${tx}`, runs = v.burns || [], chain = v.burned?.txs || [];
  const entries = !live ? [] : [
    ...runs.filter(b => b.kind === 'buyback' && b.buyTx).map(b => ({ kind: 'buyback', amount: b.burned, at: b.t, tx: b.buyTx, url: url(b.buyTx) })),
    ...chain.map(b => ({ kind: 'burn', amount: b.amount, at: b.t, tx: b.tx, url: url(b.tx) })),
    ...runs.filter(b => b.burnTx && !chain.some(c => c.tx === b.burnTx)).map(b => ({ kind: 'burn', amount: b.burned, at: b.t, tx: b.burnTx, url: url(b.burnTx) })),
  ].sort((a, b) => (a.at < b.at ? 1 : -1));
  const total = v.supply || v.burned?.supply, dead = v.deadBalance ?? v.burned?.total ?? 0;
  return {
    live, ca: live ? v.ca : null, symbol: v.symbol || null,
    buy: live && v.buy ? v.buy : null, chart: live && v.chart ? v.chart : null,
    links: { x: v.x ? `https://x.com/${v.x}` : null, github: v.github || null },
    explorer, tokenUrl: live ? `${explorer}/token/${v.ca}` : null,
    supply: live && total ? { total, burnedAtDead: String(dead), burnedPct: +((Number(dead) / Number(total)) * 100).toFixed(4) } : null,
    buybackBurn: { bought: live ? Number(v.totals?.bought || 0) : 0, burned: live ? Math.max(Number(v.burned?.total || 0), Number(v.totals?.burned || 0)) : 0, count: entries.length, entries: entries.slice(0, 30) },
  };
}
