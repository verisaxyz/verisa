import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const dir = mkdtempSync(join(tmpdir(), 'verisa-web-')), port = 5800 + Math.floor(Math.random() * 90);
process.env.VERISA_DATA = dir;
const S = await import('../lib/store.mjs'), B = await import('../lib/budget.mjs');
const raw = path => new Promise((ok, bad) => http.get({ host: '127.0.0.1', port, path }, r => { let b = ''; r.on('data', c => (b += c)); r.on('end', () => ok({ status: r.statusCode, headers: r.headers, body: b })); }).on('error', bad));
let p;
test.before(async () => {
  mkdirSync(join(dir, 'epochs', '1'), { recursive: true });
  writeFileSync(join(dir, 'epochs', 'current.json'), JSON.stringify({ id: 1, state: 'open', hash: '0x1', revealAfter: 9e9, seed: 'SECRET-SEED' }));
  writeFileSync(join(dir, 'epochs', '1', 'raw.jsonl'), '{"role":"target","ok":true,"model":"m","target":"t","ts":"1"}\n{"broken');
  p = spawn(process.execPath, ['server.mjs'], { cwd: fileURLToPath(new URL('../../', import.meta.url)), env: { ...process.env, PORT: port, HOST: '127.0.0.1' }, stdio: 'ignore' });
  for (let i = 0; i < 100; i++) { try { if ((await raw('/api/health')).status === 200) break; } catch { await new Promise(r => setTimeout(r, 100)); } }
});
test.after(() => { p.kill(); rmSync(dir, { recursive: true, force: true }); });

test('bad addresses and damaged files never stop the site', async () => {
  for (const x of ['//', '///x', '/%zz', '/%', '/api/result?epoch=../..&tag=x', '/api/result?epoch=1&tag=x', '/api/claims/zzz', '//evil.example/x']) assert.ok((await raw(x)).status < 500, x);
  assert.equal(JSON.parse((await raw('/api/proof')).body).activity.apiCallsThisEpoch, 1);
  writeFileSync(join(dir, 'status.json'), '{"half');
  assert.equal((await raw('/api/status')).status, 500);
  rmSync(join(dir, 'status.json'));
  assert.equal((await raw('/api/status')).status, 200);
});
test('private data is never served; unknown pages are 404', async () => {
  for (const x of ['/data/epochs/current.json', '/data/../epochs/current.json', '/data/%2e%2e/epochs/current.json', '/data/..%2fepochs/current.json', '/server.mjs', '/.env', '/../data/epochs/current.json']) { const r = await raw(x); assert.equal(r.status, 404, x); assert.ok(!r.body.includes('SECRET-SEED')); }
});
test('pages carry a policy that allows exactly their own scripts', async () => {
  for (const x of ['/', '/providers.html', '/result.html', '/studio.html']) {
    const r = await raw(x), csp = r.headers['content-security-policy'];
    assert.ok(csp.includes("frame-ancestors 'none'") && !/script-src[^;]*unsafe/.test(csp));
    for (const m of r.body.replace(/\r\n/g, '\n').matchAll(/<script type="module">([\s\S]*?)<\/script>/g)) assert.ok(csp.includes(createHash('sha256').update(m[1]).digest('base64')), x);
    assert.ok(!/src="https?:/.test(r.body.match(/<script[^>]*>/g).join('')));
  }
});
test('the waitlist does not reveal who is on it, and has a limit', async () => {
  const post = () => fetch(`http://127.0.0.1:${port}/api/waitlist`, { method: 'POST', body: JSON.stringify({ email: 'a@example.com' }) }).then(async r => [r.status, await r.text()]);
  const a = await post(), b = await post(); assert.deepEqual(a, b); assert.equal(a[0], 201);
  let last; for (let i = 0; i < 5; i++) last = await post(); assert.equal(last[0], 429);
  assert.equal((await S.readJson(join(dir, 'waitlist.json'))).length, 1);
});
test('a damaged file stops the engine instead of reading as empty; spend adds up; house leaves room', async () => {
  writeFileSync(join(dir, 'x.json'), '{"a'); await assert.rejects(S.readJson(join(dir, 'x.json'), {})); assert.equal(await S.readJson(join(dir, 'none.json'), 7), 7);
  process.env.DAILY_BUDGET_USD = '1';
  await Promise.all(Array.from({ length: 70 }, () => B.addSpend([{ usage: { cost: 0.01 } }])));
  assert.ok(Math.abs(await B.spentToday() - 0.7) < 1e-9); assert.equal(await B.budgetLeft(B.HOUSE_SHARE), 0); assert.ok(await B.budgetLeft() > 0.29);
});
