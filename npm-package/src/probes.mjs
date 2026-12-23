// Deterministic probe-set generator. Same seed → same 300 probes, so anyone can
// regenerate the set and check it against the hash locked on-chain.
import { createHash } from 'node:crypto';
import { keccak256Text } from './hash.mjs';

export const GENERATOR_VERSION = 'verisa-probes/2';

// SHA-256 in counter mode over the whole seed, so seeing some prompts does not reveal the rest
function rng2(seedStr) {
  let block = Buffer.alloc(0), at = 0, n = 0;
  return () => {
    if (at + 4 > block.length) { block = createHash('sha256').update(`${seedStr}:${n++}`).digest(); at = 0; }
    const x = block.readUInt32LE(at); at += 4;
    return x / 4294967296;
  };
}

// version 1, kept so older sets can still be regenerated
function rng(seedStr) {
  let h = createHash('sha256').update(seedStr).digest().readUInt32LE(0) || 1;
  return () => { // mulberry32
    h |= 0; h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const FACTS = [
  ['the capital of France', 'Paris'], ['the capital of Japan', 'Tokyo'], ['the capital of Kenya', 'Nairobi'],
  ['the capital of Canada', 'Ottawa'], ['the capital of Peru', 'Lima'], ['the capital of Norway', 'Oslo'],
  ['the chemical symbol for gold', 'Au'], ['the chemical symbol for iron', 'Fe'], ['the chemical symbol for sodium', 'Na'],
  ['the largest planet in the Solar System', 'Jupiter'], ['the planet closest to the Sun', 'Mercury'],
  ['the author of "Hamlet"', 'Shakespeare'], ['the language with the most native speakers', 'Mandarin'],
  ['the freezing point of water in Celsius, as a number', '0'], ['the number of sides of a hexagon', '6'],
  ['the square root of 144', '12'], ['the currency of the United Kingdom', 'pound'], ['the smallest prime number', '2'],
  ['the colour you get by mixing blue and yellow', 'green'], ['the longest river in Africa', 'Nile'],
];
const WORDS = ['basalt', 'drachma', 'touchstone', 'meridian', 'lantern', 'obsidian', 'harbour', 'quarry', 'saffron', 'ledger'];

const int = (r, a, b) => a + Math.floor(r() * (b - a + 1));
const pick = (r, xs) => xs[Math.floor(r() * xs.length)];

const GEN = {
  multiply(r) {
    const a = int(r, 1000, 9999), b = int(r, 100, 9999);
    return { prompt: `Compute ${a} × ${b}. Reply with the number only.`, expected: String(a * b) };
  },
  addMany(r) {
    const xs = Array.from({ length: 6 }, () => int(r, 1000, 9999));
    return { prompt: `Add these numbers: ${xs.join(', ')}. Reply with the number only.`, expected: String(xs.reduce((s, x) => s + x, 0)) };
  },
  sequence(r) {
    const a = int(r, 1, 9), m = int(r, 2, 3), c = int(r, 1, 5);
    const xs = [a]; for (let i = 0; i < 5; i++) xs.push(xs[i] * m + c);
    return { prompt: `What is the next number in the sequence ${xs.slice(0, 5).join(', ')}? Reply with the number only.`, expected: String(xs[5]) };
  },
  count(r) {
    const w = pick(r, WORDS) + pick(r, WORDS); const ch = pick(r, [...new Set(w)]);
    return { prompt: `How many times does the letter "${ch}" appear in "${w}"? Reply with the number only.`, expected: String([...w].filter(x => x === ch).length) };
  },
  code(r) {
    const xs = Array.from({ length: 6 }, () => int(r, 1, 50)); const k = int(r, 0, 5), m = int(r, 2, 9);
    return {
      prompt: `What does this Python code print? Reply with the output only.\n\nxs = [${xs.join(', ')}]\nprint(sorted(xs)[${k}] * ${m})`,
      expected: String([...xs].sort((p, q) => p - q)[k] * m),
    };
  },
  json(r) {
    const a = int(r, 10, 99), b = int(r, 10, 99), w = pick(r, WORDS);
    return {
      prompt: `Return only minified JSON with exactly two keys: "sum" equal to ${a}+${b}, and "word" equal to "${w}" reversed.`,
      expected: JSON.stringify({ sum: a + b, word: [...w].reverse().join('') }),
    };
  },
  logic(r) {
    const [x, y, z] = [pick(r, WORDS), pick(r, WORDS), pick(r, WORDS)].map(s => s + 's');
    const valid = r() < 0.5;
    const p = valid ? `All ${x} are ${y}. All ${y} are ${z}. Are all ${x} ${z}?` : `All ${x} are ${y}. Some ${y} are ${z}. Must all ${x} be ${z}?`;
    return { prompt: `${p} Reply with yes or no only.`, expected: valid ? 'yes' : 'no' };
  },
  fact(r) {
    const [q, a] = pick(r, FACTS);
    return { prompt: `Reply with one word: ${q}.`, expected: a };
  },
};
const MIX = ['multiply', 'multiply', 'addMany', 'sequence', 'count', 'code', 'code', 'json', 'logic', 'fact'];

export function generateProbes(seed, n = 300, version = GENERATOR_VERSION) {
  const r = (version === 'verisa-probes/1' ? rng : rng2)(`${version}:${seed}`);
  return Array.from({ length: n }, (_, i) => {
    const kind = MIX[i % MIX.length];
    return { id: `p${String(i + 1).padStart(3, '0')}`, kind, ...GEN[kind](r) };
  });
}

export function probeSet(seed, n) {
  const set = { version: GENERATOR_VERSION, seed: String(seed), probes: generateProbes(seed, n) };
  const json = JSON.stringify(set);
  return { set, json, hash: keccak256Text(json) };
}
