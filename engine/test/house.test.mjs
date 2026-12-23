// House runs: one probe goes to every endpoint of a model at once and the official answers are bought once.
import test from 'node:test'; import assert from 'node:assert/strict'; import http from 'node:http';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join } from 'node:path';

const calls = []; const mock = http.createServer((q, s) => { let b = ''; q.on('data', c => (b += c)); q.on('end', () => {
  const r = JSON.parse(b), tag = r.provider.only[0], prompt = r.messages[0].content; calls.push({ model: r.model, tag, prompt });
  s.setHeader('content-type', 'application/json'); s.end(JSON.stringify({ id: `g${calls.length}`, provider: tag, model: r.model, choices: [{ message: { content: tag === 'bad' ? `x${calls.length}` : `a${prompt.length}` }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1, cost: 0.01 } }));
}); });
await new Promise(r => mock.listen(0, '127.0.0.1', r));
const tmp = mkdtempSync(join(tmpdir(), 'verisa-house-'));
Object.assign(process.env, { VERISA_DATA: tmp, OPENROUTER_BASE: `http://127.0.0.1:${mock.address().port}`, OPENROUTER_API_KEY: 'test-only', CHAIN_ID: '1', DAILY_BUDGET_USD: '1000' });
const E = await import('../lib/epoch.mjs'), { spentToday } = await import('../lib/budget.mjs');
test.after(() => { mock.close(); rmSync(tmp, { recursive: true, force: true }); });
const T = (model, tag) => ({ model, label: model === 'moonshotai/kimi-k3' ? 'Kimi K3' : 'MiniMax M3', tag, provider: tag, quantization: 'fp8', logprobs: false, seed: false });
const raw = () => readFileSync(join(tmp, 'epochs', '1', 'raw.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l));

test('shared official answers, complete rows per endpoint, real spend, no probe twice', async () => {
  await E.openEpoch({ targets: [T('moonshotai/kimi-k3', 'one'), T('moonshotai/kimi-k3', 'two'), T('moonshotai/kimi-k3', 'bad'), T('minimax/minimax-m3', 'solo')] });
  assert.equal(await E.houseRun(2), 8);
  assert.equal(calls.length, 2 * (3 + 2) + 2 * (1 + 2), 'two official calls per probe and model, not per endpoint');
  assert.ok(Math.abs(await spentToday() - calls.length * 0.01) < 1e-9, 'every real call is counted once');
  assert.equal(raw().length, 8 * 3, 'each endpoint has its own target, ref1 and ref2 rows');
  await E.houseRun(2);
  const seen = raw().filter(r => r.role === 'target').map(r => `${r.target}|${r.probeId}`);
  assert.equal(new Set(seen).size, seen.length);
});

test('a budget stop leaves the models equally covered, and verdicts still tell the bad endpoint apart', async () => {
  process.env.DAILY_BUDGET_USD = String((await spentToday()) / 0.6 + 0.2);
  await E.houseRun(50);
  const per = m => raw().filter(r => r.role === 'target' && r.model === m).length / (m.startsWith('moon') ? 3 : 1);
  assert.ok(Math.abs(per('moonshotai/kimi-k3') - per('minimax/minimax-m3')) <= 1);
  process.env.DAILY_BUDGET_USD = '1000'; await E.houseRun(45);
  const res = await E.aggregate(1), of = t => res.find(r => r.tag === t).status;
  assert.equal(of('one'), 'match'); assert.equal(of('two'), 'match'); assert.notEqual(of('bad'), 'match');
});
