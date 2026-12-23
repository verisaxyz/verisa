// Verisa engine configuration. Secrets come only from environment variables
// (loaded from verisa/.env by loadEnv). Nothing here holds a key.
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = fileURLToPath(new URL('../../', import.meta.url));
// VERISA_DATA is only overridden by the test suite (temp dir), so tests never touch real data.
export const DATA = process.env.VERISA_DATA || join(ROOT, 'data');

/** Minimal .env loader (KEY=VALUE lines). Never prints values. */
export function loadEnv(file = join(ROOT, '.env')) {
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m || process.env[m[1]] !== undefined) continue;
    process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
}

export const PARAMS = {
  epochDays: 7,
  probesPerEpoch: 300,
  minProbesToFlag: 200,
  minHuntersToFlag: 3,
  pInconclusive: 0.01,
  pMismatch: 0.001,
  minProbesForVerdict: 30,
  permutations: 20000,
  maxTokens: 1024,       // room for short reasoning on reasoning models; answers themselves are short
  scanProbes: 5,          // probes per hunter Scan
  scansPerDay: 3,         // per hunter address
};

/**
 * Models in scope. `reference` is the model maker's own API:
 *  - { via: 'openrouter', tag } pins OpenRouter to the maker's endpoint
 *  - { via: 'direct', baseUrl, model, keyEnv } calls the maker directly
 * Targets are discovered live from OpenRouter's public endpoint list.
 */
export const MODELS = [
  { id: 'moonshotai/kimi-k3', label: 'Kimi K3', reference: { via: 'openrouter', tag: 'moonshotai' } },
  { id: 'minimax/minimax-m3', label: 'MiniMax M3', reference: { via: 'openrouter', tag: 'minimax' } },
  { id: 'z-ai/glm-4.7', label: 'GLM 4.7',
    reference: { via: 'direct', baseUrl: 'https://api.z.ai/api/paas/v4', model: 'glm-4.7', keyEnv: 'ZAI_API_KEY' } },
  { id: 'deepseek/deepseek-chat-v3-0324', label: 'DeepSeek V3',
    reference: { via: 'direct', baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat', keyEnv: 'DEEPSEEK_API_KEY' } },
];

// OPENROUTER_BASE is only overridden by the test suite (local mock).
export const OPENROUTER = process.env.OPENROUTER_BASE || 'https://openrouter.ai/api/v1';

/** Contract addresses: chain/deploy-4663.json written by chain/scripts/deploy.js */
export function chainConfig() {
  const file = join(ROOT, 'chain', `deploy-${process.env.CHAIN_ID || 4663}.json`);
  const dep = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
  return {
    rpc: process.env.RPC_URL || 'https://rpc.mainnet.chain.robinhood.com',
    chainId: Number(process.env.CHAIN_ID || 4663),
    explorer: 'https://robinhoodchain.blockscout.com',
    deployed: !!dep,
    ...(dep || {}),
  };
}
