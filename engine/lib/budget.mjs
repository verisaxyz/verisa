// Daily spend guard. Every call's real cost (OpenRouter usage.cost) is appended to data/spend/<day>.log.
// Appending (instead of rewriting one JSON file) keeps the count right while the web process and the
// keeper both spend. House runs stop at HOUSE_SHARE of the budget so hunters always have room to Scan.
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DATA } from './config.mjs';

export const HOUSE_SHARE = 0.6;
const DIR = () => join(DATA, 'spend');
const FILE = () => join(DIR(), `${new Date().toISOString().slice(0, 10)}.log`);
// no limit unless DAILY_BUDGET_USD is set (the operator chose to top up credits manually instead)
export const dailyBudget = () => (process.env.DAILY_BUDGET_USD ? Number(process.env.DAILY_BUDGET_USD) : Infinity);

export async function spentToday() {
  try { return (await readFile(FILE(), 'utf8')).split('\n').reduce((s, l) => s + (Number(l) || 0), 0); }
  catch (e) { if (e.code === 'ENOENT') return 0; throw e; }
}
export async function addSpend(records) {
  const usd = records.reduce((s, r) => s + (Number(r?.usage?.cost) || 0), 0);
  if (usd) { await mkdir(DIR(), { recursive: true }); await appendFile(FILE(), `${usd}\n`); }
  return usd;
}
export async function budgetLeft(share = 1) {
  return Math.max(0, dailyBudget() * share - (await spentToday()));
}
