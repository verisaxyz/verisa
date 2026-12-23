// What a buyer depends on: the CA and the buy link come from the owner's panel, and stay up when the panel or the chain does not answer.
import { test, after } from 'node:test'; import assert from 'node:assert/strict'; import http from 'node:http';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join } from 'node:path';
const dir = mkdtempSync(join(tmpdir(), 'verisa-token-')), CA = '0x6a98B5A1c85F4621656686CA22D54646d39765A2', T1 = '0x' + '1'.repeat(64), T2 = '0x' + '2'.repeat(64), T3 = '0x' + '3'.repeat(64);
let answer = { live: false, symbol: 'VERISA', x: 'verisaxyz' }, up = true;
const studio = http.createServer((q, r) => (up ? r.end(JSON.stringify(answer)) : r.destroy())); await new Promise(ok => studio.listen(0, '127.0.0.1', ok));
process.env.VERISA_DATA = dir; process.env.STUDIO_URL = `http://127.0.0.1:${studio.address().port}`;
after(() => { studio.close(); rmSync(dir, { recursive: true, force: true }); });
const fresh = n => import(`../lib/token.mjs?${n}`);

test('before launch there is no CA and no buy link, only the social links', async () => {
  const v = await (await fresh(1)).publicView();
  assert.equal(v.live, false); assert.equal(v.ca, null); assert.equal(v.buy, null); assert.equal(v.links.x, 'https://x.com/verisaxyz');
});
test('after launch the CA, buy link, supply and every burn are shown', async () => {
  answer = { live: true, ca: CA, symbol: 'VERISA', x: 'verisaxyz', buy: `https://example.org/${CA}`, explorer: 'https://e.example', supply: '1000', deadBalance: '15', totals: { bought: '10', burned: '10' },
    burns: [{ t: '2026-12-24T00:00:00Z', kind: 'buyback', burned: '10', buyTx: T1, burnTx: T2 }], burned: { total: '15', supply: '1000', pctOfSupply: 1.5, txs: [{ tx: T2, t: '2026-12-24T00:00:01Z', amount: '10' }, { tx: T3, t: '2026-12-25T00:00:00Z', amount: '5' }] } };
  const T = await fresh(2), v = await T.publicView();
  assert.equal(v.ca, CA); assert.equal(v.buy, `https://example.org/${CA}`); assert.equal(v.supply.burnedPct, 1.5); assert.equal((await T.config()).ca, CA);
  assert.deepEqual(v.buybackBurn.entries.map(e => [e.kind, e.tx]), [['burn', T3], ['burn', T2], ['buyback', T1]]);      // newest first, no burn listed twice
  assert.equal(v.buybackBurn.burned, 15); assert.equal(v.buybackBurn.bought, 10);
});
test('the CA stays up after a restart while the panel is down', async () => {
  up = false; assert.equal(JSON.parse(readFileSync(join(dir, 'token-view.json'), 'utf8')).ca, CA);
  const v = await (await fresh(3)).publicView(); assert.equal(v.live, true); assert.equal(v.buy, `https://example.org/${CA}`);
});
