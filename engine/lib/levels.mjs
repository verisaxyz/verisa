// Holder levels. A level needs the tokens to have been held for 24 hours: amount counted =
// balance now − everything received in the last 24 h. Public chain reads only, no wallet key.
// If the chain cannot be read, the wallet falls back to the free level instead of guessing.
import { JsonRpcProvider, Contract, getAddress, zeroPadValue, id as topicId } from 'ethers';
import { chainConfig, PARAMS } from './config.mjs';

export const LEVELS = [
  { key: 'archon', label: 'Archon', min: 10_000_000, scansPerDay: 50, priority: true },
  { key: 'hunter', label: 'Hunter', min: 1_000_000, scansPerDay: 10, priority: false },
  { key: 'observer', label: 'Observer', min: 0, scansPerDay: 1, priority: false },
];
const DAY = 86_400, TRANSFER = topicId('Transfer(address,address,uint256)');
const ABI = ['function balanceOf(address) view returns (uint256)', 'function decimals() view returns (uint8)'];
let provider = null; const rpc = () => (provider ??= new JsonRpcProvider(chainConfig().rpc, chainConfig().chainId, { staticNetwork: true }));

/** whole tokens held for 24 h or longer */
export function heldFor24h(balance, received, decimals) {
  const kept = balance > received ? balance - received : 0n;
  return Number(kept / 10n ** BigInt(decimals));
}
export const levelFor = held => LEVELS.find(l => held >= l.min);

async function blockBefore(p, seconds) {
  const now = await p.getBlock('latest'), back = Math.min(200_000, now.number - 1), old = await p.getBlock(now.number - back);
  const perBlock = (now.timestamp - old.timestamp) / back || 1;
  return Math.max(0, now.number - Math.ceil((seconds / perBlock) * 1.03));   // 3 % margin: a little over 24 h, never under
}
export async function readHeld(ca, address, p = rpc()) {
  const t = new Contract(ca, ABI, p), [balance, decimals] = await Promise.all([t.balanceOf(address), t.decimals().catch(() => 18n)]);
  if (balance < 10n ** BigInt(decimals) * BigInt(LEVELS[1].min)) return heldFor24h(balance, 0n, decimals);   // below Hunter anyway
  const logs = await p.getLogs({ address: ca, topics: [TRANSFER, null, zeroPadValue(address, 32)], fromBlock: await blockBefore(p, DAY), toBlock: 'latest' });
  return heldFor24h(balance, logs.reduce((s, l) => s + BigInt(l.data), 0n), decimals);
}

const cache = new Map();
/** {level, label, scansPerDay, priority, held, note?}. Before the token is live everyone gets the open limit. */
export async function levelOf(ca, address, read = readHeld) {
  if (!ca) return { level: 'open', label: 'Open', scansPerDay: PARAMS.scansPerDay, priority: false, held: null, note: 'Levels start with the token.' };
  const a = getAddress(address), k = `${ca}:${a}`, hit = cache.get(k);
  if (hit && Date.now() - hit.at < 60_000) return hit.v;
  let v;
  try { const held = await read(ca, a), l = levelFor(held); v = { level: l.key, label: l.label, scansPerDay: l.scansPerDay, priority: l.priority, held }; }
  catch { const l = LEVELS.at(-1); return { level: l.key, label: l.label, scansPerDay: l.scansPerDay, priority: false, held: null, note: 'Balance could not be read right now, so the free level applies.' }; }
  if (cache.size > 5000) cache.clear();
  cache.set(k, { at: Date.now(), v }); return v;
}
