// Verisa — web + API.
// Run: node server.mjs   (PORT env, default 5995; reads verisa/.env)
import http from 'node:http';
import { readFile, writeFile, mkdir, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { randomBytes } from 'node:crypto';
import { verifyMessage, getAddress } from 'ethers';
import { loadEnv, ROOT, DATA, PARAMS, MODELS, chainConfig } from './engine/lib/config.mjs';
loadEnv();
const E = await import('./engine/lib/epoch.mjs');
const T = await import('./engine/lib/token.mjs');
const L = await import('./engine/lib/levels.mjs');

const PUB = join(ROOT, 'public');
const PUBLIC_DATA = join(DATA, 'public');           // only published epoch data is ever served
const WAITLIST = join(DATA, 'waitlist.json');
const SCANS = join(DATA, 'scans.json');
const SCAN_LOG = join(DATA, 'scan-log.json');   // hunter address → their own scans, shown only to that wallet
const PORT = Number(process.env.PORT || 5995);
const HOST = process.env.HOST || '127.0.0.1';

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json',
  '.jsonl': 'application/x-ndjson', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml',
};

const readJson = async (f, d) => { try { return JSON.parse(await readFile(f, 'utf8')); } catch { return d; } };
const writeJson = async (f, v) => { await mkdir(join(f, '..'), { recursive: true }); await writeFile(f, JSON.stringify(v, null, 2)); };

function send(res, code, body, type = 'application/json') {
  res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store' });
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
}
function readBody(req, limit = 10_000) {
  return new Promise((ok, bad) => {
    let b = '';
    req.on('data', c => { b += c; if (b.length > limit) { bad(new Error('too large')); req.destroy(); } });
    req.on('end', () => ok(b));
    req.on('error', bad);
  });
}
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,24}$/;
const ADDR = /^0x[0-9a-fA-F]{40}$/;

// ---------------------------------------------------------------- scan (hunters)
// 1) POST /api/scan/challenge {address} → message to sign (single use, 5 min)
// 2) POST /api/scan {address, signature} → server verifies and runs the probes itself
//    (hunters never submit answers, so they cannot fake them)
const challenges = new Map();
const scanMessage = (addr, nonce, epoch) => `Verisa Scan\n\nI ask Verisa to run my assigned probes for epoch ${epoch}.\nThis is not a transaction and costs nothing.\n\nAddress: ${addr}\nNonce: ${nonce}`;
let scanBusy = 0;
const historyMessage = (addr, nonce) => `Verisa scan history\n\nShow me my own scans.\nThis is not a transaction and costs nothing.\n\nAddress: ${addr}\nNonce: ${nonce}`;
const histories = new Map();
const today = () => new Date().toISOString().slice(0, 10);
const levelNow = async addr => L.levelOf((await T.config()).ca, addr);

/** POST /api/me/challenge {address} → message · POST /api/me {address, signature} → level, today's use, own scans */
async function handleMe(req, res, path) {
  let body; try { body = JSON.parse(await readBody(req)); } catch { return send(res, 400, { error: 'Invalid request.' }); }
  if (!ADDR.test(body.address || '')) return send(res, 422, { error: 'Invalid address.' });
  const addr = getAddress(body.address);
  if (path === '/api/me/challenge') {
    if (histories.size > 5000) histories.clear();
    const nonce = randomBytes(12).toString('hex'); histories.set(addr, { nonce, exp: Date.now() + 5 * 60_000 });
    return send(res, 200, { message: historyMessage(addr, nonce) });
  }
  const c = histories.get(addr); histories.delete(addr);
  if (!c || c.exp < Date.now()) return send(res, 400, { error: 'Challenge expired. Try again.' });
  let signer; try { signer = verifyMessage(historyMessage(addr, c.nonce), body.signature || ''); } catch { signer = null; }
  if (signer !== addr) return send(res, 401, { error: 'Signature does not match the address.' });
  const used = (await readJson(SCANS, {}))[`${today()}:${addr}`] || 0;
  return send(res, 200, { address: addr, ...(await levelNow(addr)), usedToday: used, scans: (await readJson(SCAN_LOG, {}))[addr] || [] });
}

async function handleScan(req, res, path) {
  let body; try { body = JSON.parse(await readBody(req)); } catch { return send(res, 400, { error: 'Invalid request.' }); }
  if (!ADDR.test(body.address || '')) return send(res, 422, { error: 'Invalid address.' });
  const addr = getAddress(body.address);
  const epoch = await E.currentEpoch();
  if (!epoch || epoch.state !== 'open' || !process.env.OPENROUTER_API_KEY) return send(res, 503, { error: 'Scan opens with the next epoch.' });

  if (path === '/api/scan/challenge') {
    const nonce = randomBytes(12).toString('hex');
    challenges.set(addr, { nonce, exp: Date.now() + 5 * 60_000, epoch: epoch.id });
    return send(res, 200, { message: scanMessage(addr, nonce, epoch.id) });
  }

  const c = challenges.get(addr);
  challenges.delete(addr);
  if (!c || c.exp < Date.now() || c.epoch !== epoch.id) return send(res, 400, { error: 'Challenge expired. Try again.' });
  let signer; try { signer = verifyMessage(scanMessage(addr, c.nonce, c.epoch), body.signature || ''); } catch { signer = null; }
  if (signer !== addr) return send(res, 401, { error: 'Signature does not match the address.' });

  const lvl = await levelNow(addr);
  const scans = await readJson(SCANS, {});
  const k = `${today()}:${addr}`;
  if ((scans[k] || 0) >= lvl.scansPerDay) return send(res, 429, { error: `Daily limit reached (${lvl.scansPerDay} scan${lvl.scansPerDay === 1 ? '' : 's'} at level ${lvl.label}).` });
  if (scanBusy >= (lvl.priority ? 4 : 2)) return send(res, 503, { error: 'Busy. Try again in a minute.' });
  scans[k] = (scans[k] || 0) + 1; await writeJson(SCANS, scans);

  scanBusy++;
  try {
    const done = await E.scan(addr.toLowerCase());
    const all = await readJson(SCAN_LOG, {});
    all[addr] = [{ at: new Date().toISOString(), ...done }, ...(all[addr] || [])].slice(0, 1000); await writeJson(SCAN_LOG, all);
    return send(res, 200, { ok: true, level: lvl.label, left: lvl.scansPerDay - scans[k], ...done });
  }
  catch (e) { return send(res, 500, { error: e.message }); }
  finally { scanBusy--; }
}

// ---------------------------------------------------------------- claims
async function handleClaims(res, address) {
  if (!ADDR.test(address)) return send(res, 422, { error: 'Invalid address.' });
  const a = address.toLowerCase();
  const out = [];
  const cur = await E.currentEpoch();
  for (let id = 1; id <= (cur?.id || 0); id++) {
    const c = await readJson(join(PUBLIC_DATA, 'epochs', String(id), 'claims.json'), null);
    const mine = c?.proofs?.[a];
    if (mine && mine.amount !== '0') out.push({ epoch: id, amount: mine.amount, proof: mine.proof });
  }
  return send(res, 200, { claims: out });
}

// ---------------------------------------------------------------- result detail
// Closed epochs only expose published data. While an epoch is open only progress is shown,
// so prompts and answers stay private until the reveal.
async function handleResult(res, q) {
  const epoch = Number(q.get('epoch')), tag = q.get('tag') || '', model = q.get('model') || '';
  if (!epoch || !tag) return send(res, 422, { error: 'epoch and tag are required' });
  const pubDir = join(PUBLIC_DATA, 'epochs', String(epoch));
  const results = await readJson(join(pubDir, 'results.json'), null);
  if (!results) {
    const s = await readJson(join(DATA, 'status.json'), {});
    const row = (s.results || []).find(r => r.tag === tag && (!model || r.model === model));
    return send(res, row ? 200 : 404, row ? { epoch, open: true, result: row } : { error: 'Not found' });
  }
  const r = results.find(x => x.tag === tag && (!model || x.model === model || x.label === model));
  if (!r) return send(res, 404, { error: 'Not found' });
  const { tree, ...summary } = r;
  // sample of raw rows for this (model, target): grouped per probe run
  let sample = [];
  try {
    const lines = (await readFile(join(pubDir, 'raw.jsonl'), 'utf8')).split('\n').filter(Boolean);
    const mine = lines.map(l => JSON.parse(l)).filter(x => x.model === r.model && x.target === r.tag);
    const runs = new Map();
    for (const x of mine) { const k = `${x.runId}:${x.probeId}`; if (!runs.has(k)) runs.set(k, { probeId: x.probeId, hunter: x.hunter }); runs.get(k)[x.role] = x.ok ? x.text : `⚠ ${x.error}`; }
    sample = [...runs.values()].slice(0, Number(q.get('limit') || 40));
  } catch { /* no raw published */ }
  const probes = await readJson(join(pubDir, 'probes.json'), null);
  const byId = new Map((probes?.probes || []).map(p => [p.id, p]));
  for (const s of sample) { const p = byId.get(s.probeId); if (p) { s.prompt = p.prompt; s.expected = p.expected; } }
  return send(res, 200, { epoch, open: false, result: summary, sample, files: ['probes.json', 'raw.jsonl', 'results.json', 'targets.json'].map(f => `/data/epochs/${epoch}/${f}`) });
}

// ---------------------------------------------------------------- proof
// Everything a visitor or an agent needs to check that the engine is real and running.
async function handleProof(res) {
  const cur = await E.currentEpoch();
  const c = chainConfig();
  const status = await readJson(join(DATA, 'status.json'), {});
  const v = await readJson(join(DATA, 'validation.json'), null);
  let lastCall = null, calls = 0, providers = 0;
  if (cur) {
    const { readRaw } = await import('./engine/lib/store.mjs');
    const raw = await readRaw(cur.id);
    calls = raw.length;
    lastCall = raw.length ? raw[raw.length - 1].ts : null;
    providers = new Set(raw.filter(r => r.role === 'target' && r.ok).map(r => r.target)).size;
  }
  const targets = cur ? (await readJson(join(DATA, 'epochs', String(cur.id), 'targets.json'), [])) : [];
  return send(res, 200, {
    what: 'Verisa checks whether the model behind a third-party AI API is the one you pay for: same prompts to the provider and to the model maker\'s own API, compared statistically.',
    epoch: cur ? { id: cur.id, state: cur.state, probeSetHash: cur.hash, openedAt: cur.openedAt, revealAfter: cur.revealAfter, onchain: !!cur.onchain, tx: cur.tx || null } : null,
    targets: targets.map(t => ({ model: t.label, provider: t.provider, endpoint: t.tag, declaredQuantization: t.quantization })),
    activity: { apiCallsThisEpoch: calls, endpointsAnsweredThisEpoch: providers, lastCallAt: lastCall },
    detectorValidation: v ? { at: v.at, results: v.results } : null,
    contracts: c.deployed ? { chainId: c.chainId, providerRegistry: c.providerRegistry, epochBook: c.epochBook, verdicts: c.verdicts, explorer: c.explorer } : 'not deployed yet: epochs run as independent checks, results still published with raw data',
    verify: {
      probeSet: 'After revealAfter, /data/epochs/<id>/probes.json is published; keccak256 of that file must equal probeSetHash.',
      results: '/data/epochs/<id>/raw.jsonl holds every raw answer; anyone can recompute the scores with the open scripts.',
      status: '/api/status',
    },
    statusUpdatedAt: status.updatedAt || null,
  });
}

// ---------------------------------------------------------------- studio (owner only, key in data/secrets.json)
// GET  /api/studio                 settings + public view
// POST /api/studio                 {ca?, symbol?, buy?, chart?, x?, github?}
// POST /api/studio/entry           {kind: buyback|burn, tx, note?}  → amount read from the receipt on-chain
// POST /api/studio/entry/delete    {id}
async function handleStudio(req, res, path) {
  try {
    await T.gate(req);
    if (req.method === 'GET' && path === '/api/studio') return send(res, 200, await T.status());
    if (req.method !== 'POST') return send(res, 405, { error: 'Method not allowed.' });
    let body; try { body = JSON.parse(await readBody(req)); } catch { return send(res, 400, { error: 'Invalid request.' }); }
    if (path === '/api/studio') { await T.saveConfig(body); return send(res, 200, await T.status()); }
    if (path === '/api/studio/entry') { const e = await T.addEntry(body); return send(res, 201, { entry: e, ...(await T.status()) }); }
    if (path === '/api/studio/entry/delete') { await T.removeEntry(String(body.id || '')); return send(res, 200, await T.status()); }
    return send(res, 404, { error: 'Not found' });
  } catch (e) {
    return send(res, e.status || 500, { error: e.status ? e.message : 'Server error' });
  }
}

// ---------------------------------------------------------------- server
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const path = url.pathname;
  try {
    if (path === '/api/health') return send(res, 200, { ok: true });
    if (path === '/api/status') {
      const s = await readJson(join(DATA, 'status.json'), null);
      const c = chainConfig();
      const v = await readJson(join(DATA, 'validation.json'), null);
      const chain = c.deployed ? { chainId: c.chainId, explorer: c.explorer, epochBook: c.epochBook, providerRegistry: c.providerRegistry, verdicts: c.verdicts } : null;
      const validation = v ? v.results.map(r => ({ model: r.model, passed: r.negative.got === 'match' && ['inconclusive', 'mismatch'].includes(r.positive.got) })) : [];
      return send(res, 200, s ? { epoch: s.epoch ?? null, results: s.results ?? [], scanOpen: !!s.scanOpen, updatedAt: s.updatedAt, chain, validation } : { epoch: null, results: [], scanOpen: false, chain, validation });
    }
    if (path === '/api/config') {
      const c = chainConfig();
      const { id } = await import('ethers');
      return send(res, 200, {
        chainId: c.chainId, explorer: c.explorer, deployed: c.deployed,
        verdicts: c.verdicts || null, registry: c.providerRegistry || null, epochBook: c.epochBook || null,
        usdg: c.usdg || '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168', minStake: c.minStake || '500000000',
        models: MODELS.map(m => ({ id: m.id, label: m.label, modelId: id(m.id) })),
      });
    }
    if (path === '/api/result') return handleResult(res, url.searchParams);
    if (path === '/api/validation') {
      const v = await readJson(join(DATA, 'validation.json'), null);
      return send(res, v ? 200 : 404, v || { error: 'Detector not validated yet' });
    }
    if (path === '/api/proof') return handleProof(res);
    if ((path === '/api/scan' || path === '/api/scan/challenge') && req.method === 'POST') return handleScan(req, res, path);
    if ((path === '/api/me' || path === '/api/me/challenge') && req.method === 'POST') return handleMe(req, res, path);
    if (path.startsWith('/api/level/')) {
      const a = path.split('/').pop(); if (!ADDR.test(a)) return send(res, 422, { error: 'Invalid address.' });
      return send(res, 200, await levelNow(a));
    }
    if (path.startsWith('/api/claims/')) return handleClaims(res, path.split('/').pop());
    if (path === '/api/stats') return send(res, 200, { waitlist: (await readJson(WAITLIST, [])).length });
    if (path === '/api/waitlist' && req.method === 'POST') {
      let body; try { body = JSON.parse(await readBody(req)); } catch { return send(res, 400, { error: 'Invalid request.' }); }
      const email = String(body.email || '').trim().toLowerCase();
      if (!EMAIL.test(email)) return send(res, 422, { error: 'Enter a valid email address.' });
      const list = await readJson(WAITLIST, []);
      if (list.some(e => e.email === email)) return send(res, 200, { ok: true, already: true });
      list.push({ email, at: new Date().toISOString() }); await writeJson(WAITLIST, list);
      return send(res, 201, { ok: true });
    }
    if (path === '/api/token') return send(res, 200, await T.publicView());
    if (path.startsWith('/api/studio')) return handleStudio(req, res, path);
    if (path.startsWith('/api/')) return send(res, 404, { error: 'Not found' });

    // published epoch data: /data/epochs/<id>/<file>  → data/public/epochs/<id>/<file>
    let base = PUB, p = normalize(decodeURIComponent(path)).replace(/^(\.\.[/\\])+/, '');
    if (p.startsWith('/data/')) { base = PUBLIC_DATA; p = p.slice(5); }
    if (p.endsWith('/')) p += 'index.html';
    let file = join(base, p);
    if (!file.startsWith(base)) return send(res, 403, 'Forbidden', 'text/plain');
    try { if ((await stat(file)).isDirectory()) file = join(file, 'index.html'); }
    catch { if (base === PUBLIC_DATA) return send(res, 404, 'Not found', 'text/plain'); file = join(PUB, 'index.html'); }
    const buf = await readFile(file);
    res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream', 'cache-control': /\.(webp|png|jpg|svg)$/.test(file) ? 'public, max-age=86400' : 'no-cache' });
    res.end(buf);
  } catch (e) {
    send(res, 500, { error: 'Server error' });
  }
});

server.listen(PORT, HOST, () => console.log(`Verisa → http://localhost:${PORT}`));
