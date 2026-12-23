#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { readFileSync, writeFileSync } from 'node:fs';
import { check, evaluate, reading, status, proof, verify, OPENROUTER, SITE } from '../src/index.mjs';

const VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
const HELP = `verisa ${VERSION}: is the model behind an AI API the one you pay for?

  verisa check --model <id> --url <base> --ref-url <base>   compare an endpoint with the maker's own API
  verisa check --model <id> --provider <tag> --ref-provider <tag>   same, both sides through OpenRouter
  verisa compare <file.jsonl>     recompute a saved run (from --out)
  verisa status                   the live board on verisa.xyz
  verisa proof                    how and when Verisa last tested
  verisa verify <epoch>           download a closed epoch and recompute every result

check options
  --url, --ref-url         OpenAI-compatible base URLs, e.g. https://api.example.com/v1 (default: OpenRouter)
  --ref-model              model name on the reference side, if it differs
  --provider, --ref-provider   pin an OpenRouter provider, no fallback
  -n, --probes             how many prompts (default 60; 30 minimum for a reading, 200 to call it different)
  --concurrency            prompts at the same time (default 3)
  --out <file.jsonl>       save every prompt and answer
  --json                   print JSON

Keys come from the environment, never from flags:
  VERISA_KEY       the endpoint you test
  VERISA_REF_KEY   the reference
  OPENROUTER_API_KEY   used for any side that goes through OpenRouter
Each prompt makes 3 calls (1 target, 2 reference) on your own accounts.`;

const fail = (m) => { console.error(`verisa: ${m}`); process.exit(1); };
const pct = (x) => (x == null ? '-' : `${(100 * x).toFixed(1)}%`);
const SAY = { pending: 'PENDING: too few answers to say anything', match: 'MATCH: no difference found from the reference', inconclusive: 'INCONCLUSIVE: some difference, run more probes', different: 'DIFFERENT: does not match the reference' };
function show(ev, r) {
  console.log(`\n${SAY[r]}\n`);
  for (const [k, v] of [['probes used', ev.n], ['p-value', ev.p.toPrecision(3)], ['same answer, target vs reference', pct(ev.exactTargetVsRef)], ['same answer, reference vs itself', pct(ev.exactRefVsRef)], ['correct, target', pct(ev.accuracyTarget)], ['correct, reference', pct(ev.accuracyRef)]]) console.log(`  ${k.padEnd(34)}${v}`);
  console.log('\nThis is your own measurement, not a published Verisa verdict. A difference can also come from other settings or a quantized copy.');
}
let a; try {
  a = parseArgs({ allowPositionals: true, options: { model: { type: 'string' }, url: { type: 'string' }, 'ref-url': { type: 'string' }, 'ref-model': { type: 'string' }, provider: { type: 'string' }, 'ref-provider': { type: 'string' }, probes: { type: 'string', short: 'n' }, concurrency: { type: 'string' }, out: { type: 'string' }, json: { type: 'boolean' }, site: { type: 'string' }, hash: { type: 'string' }, help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' } } });
} catch (e) { fail(e.message); }
const o = a.values, [cmd, arg] = a.positionals, site = (o.site || SITE).replace(/\/+$/, '');
const int = (v, d, lo, hi, name) => { const n = v === undefined ? d : Number(v); if (!Number.isInteger(n) || n < lo || n > hi) fail(`${name} must be a whole number from ${lo} to ${hi}`); return n; };
try {
  if (o.version) console.log(VERSION);
  else if (!cmd || o.help) console.log(HELP);
  else if (cmd === 'check') {
    if (!o.model) fail('--model is required (see verisa --help)');
    const side = (url, model, provider, env, name) => {
      url ||= OPENROUTER; let u; try { u = new URL(url); } catch { fail(`${name}: not a valid URL`); }
      if (u.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)) fail(`${name}: use https, your key travels with the request`);
      const or = u.hostname === 'openrouter.ai'; if (provider && !or) fail(`${name}: a pinned provider only works through OpenRouter`);
      if (or && !provider) fail(`${name}: give a URL, or pin an OpenRouter provider`);
      const key = or ? process.env.OPENROUTER_API_KEY : process.env[env]; if (!key && u.protocol === 'https:') fail(`${name}: set ${or ? 'OPENROUTER_API_KEY' : env} first`);
      return { url, model, provider, key };
    };
    const target = side(o.url, o.model, o.provider, 'VERISA_KEY', 'target'), reference = side(o['ref-url'], o['ref-model'] || o.model, o['ref-provider'], 'VERISA_REF_KEY', 'reference');
    const n = int(o.probes, 60, 1, 2000, '--probes'), concurrency = int(o.concurrency, 3, 1, 20, '--concurrency');
    if (!o.json) console.log(`${n} prompts, ${n * 3} calls on your accounts`);
    const r = await check({ target, reference, probes: n, concurrency, onProgress: o.json || !process.stderr.isTTY ? undefined : (d, t) => process.stderr.write(`\r  ${d}/${t} `) });
    if (o.out) writeFileSync(o.out, r.rows.map((x) => JSON.stringify({ seed: r.seed, ...x })).join('\n') + '\n');
    if (o.json) console.log(JSON.stringify({ reading: r.reading, seed: r.seed, errors: r.errors.length, ...r.result, status: undefined, flagged: undefined, nHunters: undefined }, null, 2)); else show(r.result, r.reading);
    if (r.errors.length) { const m = new Map(); r.errors.forEach((e) => m.set(e, (m.get(e) || 0) + 1)); console.error(`\n${r.errors.length} calls failed:`); [...m].slice(0, 5).forEach(([e, c]) => console.error(`  ${c}x ${e}`)); }
    if (!r.result.n) process.exitCode = 1;
  } else if (cmd === 'compare') {
    if (!arg) fail('usage: verisa compare <file.jsonl>');
    const rows = readFileSync(arg, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)), ev = evaluate(rows, { seed: rows[0]?.seed });
    if (o.json) console.log(JSON.stringify({ reading: reading(ev), ...ev, status: undefined, flagged: undefined, nHunters: undefined }, null, 2)); else show(ev, reading(ev));
  } else if (cmd === 'status') {
    const s = await status(site); if (o.json) console.log(JSON.stringify(s, null, 2));
    else if (!s?.epoch) console.log('No epoch is open yet, so there are no results. Test an endpoint yourself with: verisa check');
    else { console.log(`Epoch ${s.epoch.id} · ${s.epoch.state ?? 'open'}`); for (const r of s.results || []) console.log(`  ${String(r.status).padEnd(13)} ${r.label || r.model}  ${r.provider || r.tag}  probes=${r.probes ?? 0}`); }
  } else if (cmd === 'proof') console.log(JSON.stringify(await proof(site), null, 2));
  else if (cmd === 'verify') {
    const r = await verify(arg ?? '', { site, hash: o.hash }); if (o.json) console.log(JSON.stringify(r, null, 2));
    else { console.log(`Epoch ${r.epoch}\n  probe set hash   ${r.probeSetHash}${r.hashOk === null ? '  (pass --hash to compare with the one locked before the test)' : r.hashOk ? '  matches' : '  DOES NOT MATCH'}\n  prompts rebuilt from seed   ${r.probesFromSeed ? 'yes' : 'NO'}`); for (const x of r.results) console.log(`  ${x.statsOk && x.rootOk ? 'ok  ' : 'FAIL'} ${x.model} @ ${x.tag}: ${x.published}, recomputed ${x.recomputed}${x.rootOk ? '' : ', data root differs'}`); console.log(r.ok ? 'Everything recomputes.' : 'Something does not recompute.'); }
    if (!r.ok) process.exitCode = 1;
  } else fail(`unknown command "${cmd}". Try verisa --help`);
} catch (e) { fail(e.message); }
