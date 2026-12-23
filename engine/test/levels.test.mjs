import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Wallet } from 'ethers';
import { levelFor, heldFor24h, levelOf, readHeld } from '../lib/levels.mjs';
import { MODELS } from '../lib/config.mjs';

const E18 = 10n ** 18n, CA = '0x' + '1'.repeat(40), A = '0x' + '2'.repeat(40);
test('levels follow the tokens held for 24h, not the balance', async () => {
  assert.equal(levelFor(999_999).key, 'observer'); assert.equal(levelFor(1_000_000).key, 'hunter'); assert.equal(levelFor(10_000_000).key, 'archon');
  assert.equal(heldFor24h(12_000_000n * E18, 11_500_000n * E18, 18), 500_000);        // bought today: does not count yet
  assert.equal(heldFor24h(5n * E18, 9n * E18, 18), 0);                                  // received and sent on
  assert.equal((await levelOf(null, A)).level, 'open');
  assert.equal((await levelOf(CA, A, async () => { throw new Error('rpc down'); })).level, 'observer');
  assert.equal((await levelOf(CA, A, async () => 10_000_000)).scansPerDay, 50);          // a failed read is not cached
});
test('every model has its maker as reference and named providers', () => { for (const m of MODELS) { assert.equal(m.reference.via, 'openrouter'); assert.ok(m.tested.length && !m.tested.includes(m.reference.tag)); } });

test('scan history needs the wallet owner\'s signature, once', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'verisa-me-')), w = Wallet.createRandom(), other = Wallet.createRandom(), port = 5900 + Math.floor(Math.random() * 60);
  writeFileSync(join(dir, 'scan-log.json'), JSON.stringify({ [w.address]: [{ at: 'x', epoch: 1, model: 'Kimi K3', endpoint: 'together', probes: 5, valid: 5 }] }));
  const p = spawn(process.execPath, ['server.mjs'], { cwd: fileURLToPath(new URL('../../', import.meta.url)), env: { ...process.env, PORT: port, HOST: '127.0.0.1', VERISA_DATA: dir }, stdio: 'ignore' });
  const U = `http://127.0.0.1:${port}`, post = async (path, body) => { const r = await fetch(U + path, { method: 'POST', body: JSON.stringify(body) }); return [r.status, await r.json()]; };
  try {
    for (let i = 0; i < 80; i++) { try { if ((await fetch(U + '/api/health')).ok) break; } catch { await new Promise(r => setTimeout(r, 150)); } }
    const [, c] = await post('/api/me/challenge', { address: w.address }), signature = await w.signMessage(c.message);
    const nonce = c.nonce, [s1, me] = await post('/api/me', { address: w.address, signature, nonce }); assert.equal(s1, 200); assert.equal(me.scans.length, 1); assert.equal(me.scansPerDay, 3);
    assert.equal((await post('/api/me', { address: w.address, signature, nonce }))[0], 400);
    const [, c2] = await post('/api/me/challenge', { address: w.address });
    assert.equal((await post('/api/me', { address: w.address, signature: await other.signMessage(c2.message), nonce: c2.nonce }))[0], 401);
    assert.equal((await (await fetch(`${U}/api/level/${w.address}`)).json()).level, 'open');
    for (const f of ['/data/scan-log.json', '/data/../scan-log.json', '/data/%2e%2e/scan-log.json']) assert.ok(!(await (await fetch(U + f)).text()).includes(w.address)); // never served publicly
  } finally { p.kill(); rmSync(dir, { recursive: true, force: true }); }
});
