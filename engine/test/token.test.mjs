// What a buyer depends on: the CA and the buy link are right, and they show even when the chain does not answer.
import { test } from 'node:test'; import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join } from 'node:path';
const dir = mkdtempSync(join(tmpdir(), 'verisa-token-'));
process.env.VERISA_DATA = dir; process.env.RPC_URL = 'http://127.0.0.1:9';      // nothing listens here
const CA = '0x6a98B5A1c85F4621656686CA22D54646d39765A2', OTHER = '0x1111111111111111111111111111111111111111';
writeFileSync(join(dir, 'token.json'), JSON.stringify({ ca: CA, symbol: 'VERISA', buy: `https://example.org/launchpad/${CA}` }));
const T = await import('../lib/token.mjs');

test('the CA and buy link are served quickly while the chain is down', async () => {
  const t0 = Date.now(), v = await T.publicView();
  assert.ok(Date.now() - t0 < 3000); assert.equal(v.live, true); assert.equal(v.ca, CA); assert.equal(v.buy, `https://example.org/launchpad/${CA}`); assert.equal(v.supply, null);
});
test('a buy link that names another contract is refused', async () => {
  await assert.rejects(T.saveConfig({ buy: `https://example.org/launchpad/${OTHER}` }), /different contract/);
  assert.equal((await T.config()).buy, `https://example.org/launchpad/${CA}`);
  await T.saveConfig({ buy: `https://example.org/launchpad/${CA.toLowerCase()}` });
});
test('a chain that does not answer is not reported as a missing token', async () => {
  await assert.rejects(T.saveConfig({ ca: OTHER }), e => e.status === 503 && /did not answer/.test(e.message));
  assert.equal((await T.config()).ca, CA);
});
