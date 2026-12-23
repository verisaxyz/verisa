// Verisa studio: the owner's settings for what the site shows about the token (CA, ticker, buy and chart links,
// X and GitHub links) plus a buyback & burn log. Server only. Nothing here holds a wallet key or sends a transaction:
// every buyback or burn is a transaction the owner already sent; the studio only records its hash, and the server
// reads the receipt from Robinhood Chain to fill in the real amount, so the log cannot claim more than happened.
//
// Files in DATA: token.json (settings + log), secrets.json (0600, the studio key).
// The studio key is generated on first use; the owner reads it on the server:  cat /opt/verisa/data/secrets.json
import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';
import { JsonRpcProvider, Contract, Interface, getAddress, isAddress, formatUnits, id as topicId } from 'ethers';
import { DATA, chainConfig } from './config.mjs';

const TOKEN = join(DATA, 'token.json');
const SECRETS = join(DATA, 'secrets.json');
const DEAD = ['0x000000000000000000000000000000000000dEaD', '0x0000000000000000000000000000000000000000'];
const DEFAULTS = { ca: '', symbol: '', buy: '', chart: '', x: '', github: '', entries: [] };

const read = async (f, d) => { try { return JSON.parse(await readFile(f, 'utf8')); } catch { return d; } };
async function write(f, v, mode = 0o600) {
  await mkdir(DATA, { recursive: true, mode: 0o700 });
  const tmp = `${f}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(v, null, 1), { mode }); await rename(tmp, f);
}

export class StudioError extends Error { constructor(msg, status = 400) { super(msg); this.status = status; } }

// ---------------------------------------------------------------- the gate
let KEY = '';
async function studioKey() {
  if (KEY) return KEY;
  if (process.env.STUDIO_KEY) return (KEY = process.env.STUDIO_KEY.trim());
  const s = await read(SECRETS, {});
  if (!s.studioKey) { s.studioKey = randomBytes(24).toString('hex'); await write(SECRETS, s); }
  return (KEY = s.studioKey);
}
const misses = new Map();
const digest = x => createHash('sha256').update(String(x)).digest();
/** 10 wrong keys from one address lock it out for 10 minutes. Origin must be the site itself. */
export async function gate(req) {
  const origin = req.headers.origin;
  const site = (process.env.PUBLIC_BASE_URL || 'https://verisa.xyz').replace(/\/$/, '');
  if (origin && origin !== site && !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)) throw new StudioError('Forbidden.', 403);
  const who = String(req.headers['x-forwarded-for'] || 'local').split(',')[0].trim(), now = Date.now();
  const m = (misses.get(who) || []).filter(t => now - t < 600_000);
  if (m.length >= 10) throw new StudioError('Too many wrong keys. Wait 10 minutes.', 429);
  if (!timingSafeEqual(digest(req.headers['x-studio-key'] || ''), digest(await studioKey()))) {
    misses.set(who, [...m, now]); if (misses.size > 5000) misses.clear();
    throw new StudioError('Wrong studio key.', 401);
  }
}

// ---------------------------------------------------------------- settings
export const config = async () => ({ ...DEFAULTS, ...(await read(TOKEN, {})) });
const link = (v, label) => {
  const s = String(v ?? '').trim();
  if (s && !/^https:\/\/[^\s"'<>]{4,300}$/.test(s)) throw new StudioError(`${label}: an https:// address, or leave it empty to hide it.`);
  return s;
};
export async function saveConfig(b) {
  const out = await config();
  if (b.ca !== undefined) {
    const c = String(b.ca).trim();
    if (c && !isAddress(c)) throw new StudioError('That is not a contract address (0x followed by 40 hex characters).');
    if (c && getAddress(c) !== out.ca) {                                   // a new CA must really be a token on the chain
      try { await tokenRead(() => erc20(getAddress(c)).totalSupply()); }
      catch (e) { throw NOT_A_TOKEN(e) ? new StudioError('No token found at that address on Robinhood Chain.') : new StudioError('Robinhood Chain did not answer, so the CA could not be checked. Nothing was saved. Try again in a moment.', 503); }
    }
    out.ca = c ? getAddress(c) : '';
  }
  if (b.symbol !== undefined) {
    const s = String(b.symbol).trim().replace(/^\$/, '').toUpperCase();
    if (s && !/^[A-Z0-9]{1,12}$/.test(s)) throw new StudioError('Ticker: 1 to 12 letters or digits.');
    out.symbol = s;
  }
  for (const [k, label] of [['buy', 'Buy link'], ['chart', 'Chart link'], ['x', 'X link'], ['github', 'GitHub link']])
    if (b[k] !== undefined) out[k] = link(b[k], label);
  // a buy link that names some other contract would send buyers to the wrong token
  const named = out.buy.match(/0x[0-9a-fA-F]{40}(?![0-9a-fA-F])/g) || [];
  if (out.ca && named.length && !named.some(a => a.toLowerCase() === out.ca.toLowerCase())) throw new StudioError('The buy link points to a different contract than the CA. Check both.');
  await write(TOKEN, out); cache = null;
  return out;
}

// ---------------------------------------------------------------- chain reads (read-only)
let provider;
const rpc = () => (provider ||= new JsonRpcProvider(chainConfig().rpc, 4663, { staticNetwork: true, batchMaxCount: 1 }));
const ERC20 = ['function totalSupply() view returns (uint256)', 'function decimals() view returns (uint8)', 'function balanceOf(address) view returns (uint256)', 'event Transfer(address indexed from, address indexed to, uint256 value)'];
const erc20 = ca => new Contract(ca, ERC20, rpc());
const TRANSFER = topicId('Transfer(address,address,uint256)');
const iface = new Interface(ERC20);
async function retry(fn, n = 4) { for (let i = 0; ; i++) { try { return await fn(); } catch (e) { if (i >= n) throw e; await new Promise(r => setTimeout(r, 1200 * (i + 1))); } } }

// "there is no such token" is an answer; a timeout or a busy node is not, so only the second is tried again
const NOT_A_TOKEN = e => e?.code === 'BAD_DATA' || e?.code === 'CALL_EXCEPTION';
async function tokenRead(fn, tries = 4) {
  for (let i = 1; ; i++) {
    try { return await Promise.race([fn(), new Promise((_, no) => setTimeout(() => no(new Error('timeout')), 6000))]); }
    catch (e) { if (NOT_A_TOKEN(e) || i >= tries) throw e; await new Promise(r => setTimeout(r, 500 * i)); }
  }
}

/** Reads a buyback or burn transaction and returns the token amount it actually moved. */
async function readTx(ca, hash, kind) {
  const [rc, tx] = await Promise.all([retry(() => rpc().getTransactionReceipt(hash)), retry(() => rpc().getTransaction(hash))]);
  if (!rc || !tx) throw new StudioError('Transaction not found on Robinhood Chain yet. Wait for it to confirm and try again.');
  if (rc.status !== 1) throw new StudioError('That transaction failed on-chain, so it is not recorded.');
  const dec = Number(await retry(() => erc20(ca).decimals()).catch(() => 18));
  const moves = rc.logs.filter(l => l.address.toLowerCase() === ca.toLowerCase() && l.topics[0] === TRANSFER).map(l => iface.parseLog(l).args);
  const dead = new Set(DEAD.map(a => a.toLowerCase()));
  let raw = 0n;
  if (kind === 'burn') for (const m of moves) { if (dead.has(m.to.toLowerCase())) raw += m.value; }
  else for (const m of moves) { if (m.to.toLowerCase() === tx.from.toLowerCase()) raw += m.value; }   // tokens the buyer received
  if (raw === 0n) throw new StudioError(kind === 'burn'
    ? 'No transfer of the token to a burn address in that transaction.'
    : 'That transaction did not deliver the token to its sender, so it does not look like a buyback.');
  const block = await retry(() => rpc().getBlock(rc.blockNumber));
  return { amount: formatUnits(raw, dec), from: tx.from, block: rc.blockNumber, at: new Date(Number(block.timestamp) * 1000).toISOString() };
}

export async function addEntry(b) {
  const c = await config();
  if (!c.ca) throw new StudioError('Set the CA first.');
  const kind = b.kind === 'burn' ? 'burn' : b.kind === 'buyback' ? 'buyback' : null;
  if (!kind) throw new StudioError('Kind must be buyback or burn.');
  const hash = String(b.tx || '').trim();
  if (!/^0x[0-9a-fA-F]{64}$/.test(hash)) throw new StudioError('Paste the transaction hash (0x followed by 64 hex characters).');
  if (c.entries.some(e => e.tx.toLowerCase() === hash.toLowerCase() && e.kind === kind)) throw new StudioError('That transaction is already in the log.');
  const r = await readTx(c.ca, hash, kind);
  const note = String(b.note || '').trim().slice(0, 140);
  c.entries.unshift({ id: randomBytes(6).toString('hex'), kind, tx: hash, amount: r.amount, from: r.from, block: r.block, at: r.at, note });
  await write(TOKEN, c); cache = null;
  return c.entries[0];
}
export async function removeEntry(id) {
  const c = await config();
  const n = c.entries.length; c.entries = c.entries.filter(e => e.id !== id);
  if (c.entries.length === n) throw new StudioError('Entry not found.', 404);
  await write(TOKEN, c); cache = null;
}

// ---------------------------------------------------------------- public view
let cache = null, lastSupply = null, reading = null;
async function readSupply(ca) {
  const t = erc20(ca);
  const [total, dec, ...dead] = await Promise.all([t.totalSupply(), t.decimals().catch(() => 18), ...DEAD.map(a => t.balanceOf(a).catch(() => 0n))]);
  const burned = dead.reduce((a, x) => a + x, 0n);
  lastSupply = { ca, supply: { total: formatUnits(total, dec), burnedAtDead: formatUnits(burned, dec), burnedPct: total > 0n ? Number((burned * 1_000_000n) / total) / 10_000 : 0 } };
}
const sum = (xs, k) => xs.filter(e => e.kind === k).reduce((a, e) => a + Number(e.amount), 0);
export async function publicView() {
  if (cache && Date.now() - cache.at < 30_000) return cache.v;
  await studioKey();                         // first request creates the key, so the owner can read it right after deploy
  const c = await config();
  const explorer = chainConfig().explorer || 'https://robinhoodchain.blockscout.com';
  let supply = null;
  if (c.ca) {
    // the CA and the buy link never wait for a slow node: after 1.2 s the last known supply is shown instead
    reading ||= readSupply(c.ca).catch(() => {}).finally(() => { reading = null; });
    await Promise.race([reading, new Promise(r => setTimeout(r, 1200))]);
    if (lastSupply?.ca === c.ca) supply = lastSupply.supply;
  }
  const v = {
    live: !!c.ca, ca: c.ca || null, symbol: c.symbol || null,
    buy: c.ca && c.buy ? c.buy : null, chart: c.ca && c.chart ? c.chart : null,
    links: { x: c.x || null, github: c.github || null },
    explorer, tokenUrl: c.ca ? `${explorer}/token/${c.ca}` : null,
    supply,
    buybackBurn: {
      bought: sum(c.entries, 'buyback'), burned: sum(c.entries, 'burn'), count: c.entries.length,
      entries: c.entries.slice(0, 30).map(e => ({ kind: e.kind, amount: e.amount, at: e.at, note: e.note, tx: e.tx, url: `${explorer}/tx/${e.tx}` })),
    },
  };
  cache = { at: c.ca && !supply ? Date.now() - 25_000 : Date.now(), v }; return v;      // supply still missing: look again in 5 s
}
export async function status() { return { config: await config(), public: await publicView() }; }
