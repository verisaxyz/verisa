// End-to-end on a local Hardhat chain with a mock OpenAI-compatible API.
// TEST ONLY: everything lives in a temp data dir and a local chain; nothing here is real data.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const CHAIN = join(ROOT, 'chain');
const PORT_RPC = 8599, PORT_MOCK = 8598;
const tmp = mkdtempSync(join(tmpdir(), 'verisa-e2e-'));
const DEPLOY_FILE = join(CHAIN, 'deploy-31337.json');

process.env.VERISA_DATA = tmp;
process.env.OPENROUTER_BASE = `http://127.0.0.1:${PORT_MOCK}`;
process.env.OPENROUTER_API_KEY = 'test-only';
process.env.CHAIN_ID = '31337';
process.env.RPC_URL = `http://127.0.0.1:${PORT_RPC}`;
process.env.PUBLIC_BASE_URL = 'http://localhost';

// ---------------------------------------------------------------- mock API
let expectedByPrompt = new Map();
let calls = 0;
const mock = http.createServer((req, res) => {
  let b = ''; req.on('data', c => (b += c)); req.on('end', () => {
    const body = JSON.parse(b); calls++;
    const prompt = body.messages[0].content;
    const tag = body.provider?.only?.[0] || 'auto';
    const exp = expectedByPrompt.get(prompt) ?? 'unknown';
    const h = [...(prompt + tag + calls)].reduce((s, c) => (s * 31 + c.charCodeAt(0)) >>> 0, 7);
    let text = exp;
    if (tag === 'moonshotai' || tag === 'honest/fp8') { if (h % 10 === 0) text = `The answer is ${exp}`; }   // natural variation
    if (tag === 'shady/fp4' && h % 100 < 45) text = `${exp}${exp}`.slice(0, 6) + ' maybe';                 // degraded copy
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ id: `gen-${calls}`, provider: tag, model: body.model, choices: [{ message: { content: text }, finish_reason: 'stop' }] }));
  });
});

let node;
test.before(async () => {
  await new Promise(r => mock.listen(PORT_MOCK, '127.0.0.1', r));
  node = spawn(process.execPath, [join(CHAIN, 'node_modules/hardhat/internal/cli/bootstrap.js'), 'node', '--port', String(PORT_RPC)], { cwd: CHAIN, stdio: ['ignore', 'pipe', 'pipe'] });
  await new Promise((ok, bad) => {
    const t = setTimeout(() => bad(new Error('hardhat node did not start')), 60_000);
    node.stdout.on('data', d => { if (String(d).includes('Started HTTP')) { clearTimeout(t); ok(); } });
  });
});
test.after(() => {
  node?.kill(); mock.close();
  if (existsSync(DEPLOY_FILE)) rmSync(DEPLOY_FILE);
  rmSync(tmp, { recursive: true, force: true });
});

test('full epoch: open → scans by 3 hunters → close → post → slash → hunter claim', { timeout: 300_000 }, async () => {
  const { JsonRpcProvider, ContractFactory, Contract, parseUnits, id } = await import('ethers');
  const art = n => JSON.parse(readFileSync(join(CHAIN, `artifacts/contracts/${n === 'MockUSDG' ? 'test/' : ''}${n}.sol/${n}.json`), 'utf8'));
  const provider = new JsonRpcProvider(process.env.RPC_URL, 31337, { staticNetwork: true });
  const [owner, aggregator, arbiter, treasury, shady, h1, h2, h3] = await Promise.all([0, 1, 2, 3, 4, 5, 6, 7].map(i => provider.getSigner(i)));
  const dep = async (n, s, ...a) => { const f = new ContractFactory(art(n).abi, art(n).bytecode, s); const c = await f.deploy(...a); await c.waitForDeployment(); return c; };

  const usdg = await dep('MockUSDG', owner);
  const registry = await dep('ProviderRegistry', owner, await usdg.getAddress(), parseUnits('500', 6), owner.address);
  const book = await dep('EpochBook', owner, owner.address, aggregator.address);
  const verdicts = await dep('Verdicts', owner, await usdg.getAddress(), await registry.getAddress(), await book.getAddress(), owner.address, aggregator.address, arbiter.address, treasury.address);
  await (await registry.setVerdicts(await verdicts.getAddress())).wait();
  writeFileSync(DEPLOY_FILE, JSON.stringify({ chainId: 31337, providerRegistry: await registry.getAddress(), epochBook: await book.getAddress(), verdicts: await verdicts.getAddress() }));

  // the shady provider stakes 1000 USDG for Kimi K3 and declares its endpoint
  const MODEL = 'moonshotai/kimi-k3';
  await (await usdg.mint(shady.address, parseUnits('1000', 6))).wait();
  await (await usdg.connect(shady).approve(await registry.getAddress(), parseUnits('1000', 6))).wait();
  await (await registry.connect(shady).register(id(MODEL), 'shady/fp4', parseUnits('1000', 6))).wait();
  // no providers.json: the engine must find the stake from the Registered event alone

  const chain = await import('../lib/chain.mjs');
  chain.useSigner(aggregator);
  const E = await import('../lib/epoch.mjs');
  const { runBatch } = await import('../lib/runner.mjs');

  const targets = [
    { model: MODEL, label: 'Kimi K3', tag: 'honest/fp8', provider: 'Honest', quantization: 'fp8', logprobs: false, seed: false },
    { model: MODEL, label: 'Kimi K3', tag: 'shady/fp4', provider: 'Shady', quantization: 'fp4', logprobs: false, seed: false },
  ];
  const ep = await E.openEpoch({ days: 20 / 86400, targets });
  assert.equal(ep.onchain, true);
  assert.equal((await book.epoch(ep.id)).probeSetHash, ep.hash);

  const probes = JSON.parse(readFileSync(join(tmp, 'epochs', String(ep.id), 'probes.json'), 'utf8')).probes;
  expectedByPrompt = new Map(probes.map(p => [p.prompt, p.expected]));
  const hunters = [h1, h2, h3].map(s => s.address.toLowerCase());
  for (const t of targets) for (let k = 0; k < 3; k++)
    await runBatch({ epochId: ep.id, modelId: MODEL, target: t, probes: probes.slice(k * 100, k * 100 + 100), hunter: hunters[k], concurrency: 8 });

  await E.writeStatus();
  const live = JSON.parse(readFileSync(join(tmp, 'status.json'), 'utf8'));
  assert.equal(live.results.every(r => r.status === 'pending'), true, 'no verdicts while the epoch is open');

  await assert.rejects(E.closeEpoch(), /not ended/);
  await new Promise(r => setTimeout(r, Math.max(0, ep.revealAfter * 1000 - Date.now()) + 1100));
  await assert.rejects(E.scan(hunters[0]), /ended/, 'no Scan is taken after the end');
  await provider.send('evm_increaseTime', [30]); await provider.send('evm_mine', []);
  const results = await E.closeEpoch();
  const honest = results.find(r => r.tag === 'honest/fp8'), bad = results.find(r => r.tag === 'shady/fp4');
  assert.equal(honest.status, 'match', `honest p=${honest.p}`);
  assert.equal(bad.status, 'mismatch', `shady p=${bad.p}`);
  assert.equal(bad.registered, true);
  assert.equal(honest.registered, false, 'unstaked endpoints are posted as independent checks');
  assert.equal((await registry.badge(shady.address, id(MODEL)))[0], 2n); // Flagged

  const pub = join(tmp, 'public', 'epochs', String(ep.id));
  const { keccak256 } = await import('ethers');
  assert.equal(keccak256(readFileSync(join(pub, 'probes.json'))), ep.hash, 'the published file itself hashes to the committed value');

  // an interrupted close is finished later without posting twice; a late answer changes nothing
  const { writeJson, appendRaw, P } = await import('../lib/store.mjs');
  const cur = JSON.parse(readFileSync(join(tmp, 'epochs', 'current.json'), 'utf8'));
  await writeJson(P.current(), { ...cur, state: 'open' });
  await appendRaw(ep.id, [{ model: MODEL, target: 'honest/fp8', role: 'target', ok: true, text: 'late', runId: 'late', probeId: 'p001', endpoint: 'honest/fp8', hunter: hunters[0], ts: 'x' }]);
  const again = await E.closeEpoch();
  assert.equal(await verdicts.resultCount(), 2n);
  assert.deepEqual(again.map(r => [r.tag, r.resultId, r.dataRoot, r.status]), results.map(r => [r.tag, r.resultId, r.dataRoot, r.status]));
  assert.ok(existsSync(join(pub, 'probes.json')) && existsSync(join(pub, 'raw.jsonl')));
  assert.equal((await book.epoch(ep.id)).revealUri, `http://localhost/data/epochs/${ep.id}/probes.json`);

  // keeper settle: nothing to do inside the 24h window, slash + hunter root after it
  assert.deepEqual(await E.settle(), []);
  await provider.send('evm_increaseTime', [24 * 3600 + 5]); await provider.send('evm_mine', []);
  assert.deepEqual(await E.settle(), [ep.id]);
  assert.equal(await verdicts.hunterPool(ep.id), parseUnits('100', 6));
  assert.equal((await registry.badge(shady.address, id(MODEL)))[0], 3n); // Slashed
  assert.deepEqual(await E.settle(), [], 'settle is idempotent');

  const claims = JSON.parse(readFileSync(join(pub, 'claims.json'), 'utf8'));
  assert.equal(claims.root, await verdicts.hunterRoot(ep.id));
  const mine = claims.proofs[h2.address.toLowerCase()];
  const v2 = new Contract(await verdicts.getAddress(), art('Verdicts').abi, h2);
  await (await v2.claim(ep.id, mine.amount, mine.proof)).wait();
  assert.equal((await usdg.balanceOf(h2.address)).toString(), mine.amount);
  assert.ok(BigInt(mine.amount) > 0n);

  const final = JSON.parse(readFileSync(join(tmp, 'status.json'), 'utf8'));
  assert.equal(final.epoch.state, 'closed');
  assert.equal(final.results.find(r => r.tag === 'shady/fp4').status, 'mismatch');
  assert.ok(final.results.find(r => r.tag === 'honest/fp8').running.exactVsOfficial > 0.7);
});
