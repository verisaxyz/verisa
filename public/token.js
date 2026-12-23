// Social links, the CA pill, the buy button, the token section and the buyback & burn tracker. Everything comes from /api/token,
// which the owner edits in /studio. Until the CA is set the pill says "coming soon".
const X_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18.9 2H22l-7.6 8.7L23.3 22h-7l-5.5-7.2L4.5 22H1.4l8.1-9.3L1 2h7.2l5 6.6L18.9 2Zm-1.2 18h1.7L7.4 3.9H5.6L17.7 20Z"/></svg>';
const GH_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 .5a11.5 11.5 0 0 0-3.6 22.4c.6.1.8-.3.8-.6v-2c-3.2.7-3.9-1.5-3.9-1.5-.5-1.3-1.3-1.7-1.3-1.7-1-.7.1-.7.1-.7 1.2.1 1.8 1.2 1.8 1.2 1 1.8 2.8 1.3 3.5 1 .1-.8.4-1.3.7-1.6-2.6-.3-5.3-1.3-5.3-5.7 0-1.3.5-2.3 1.2-3.1-.1-.3-.5-1.5.1-3.1 0 0 1-.3 3.2 1.2a11 11 0 0 1 5.8 0c2.2-1.5 3.2-1.2 3.2-1.2.6 1.6.2 2.8.1 3.1.8.8 1.2 1.8 1.2 3.1 0 4.4-2.7 5.4-5.3 5.7.4.4.8 1.1.8 2.2v3.3c0 .3.2.7.8.6A11.5 11.5 0 0 0 12 .5Z"/></svg>';
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const short = a => `${a.slice(0, 6)}…${a.slice(-4)}`;
const fmt = n => { n = Number(n); return n >= 1e9 ? (n / 1e9).toFixed(2) + 'B' : n >= 1e6 ? (n / 1e6).toFixed(2) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'K' : n.toLocaleString('en-US', { maximumFractionDigits: 2 }); };

function social(t) {
  const out = [];
  if (t.links.x) out.push(`<a class="soc" href="${esc(t.links.x)}" target="_blank" rel="noopener" aria-label="Verisa on X">${X_ICON}</a>`);
  if (t.links.github) out.push(`<a class="soc" href="${esc(t.links.github)}" target="_blank" rel="noopener" aria-label="Verisa on GitHub">${GH_ICON}</a>`);
  out.push(t.live
    ? `<button class="ca-pill live" type="button" data-ca="${esc(t.ca)}" title="Copy the contract address"><span class="mono">${t.symbol ? '$' + esc(t.symbol) : 'CA'}</span><span class="mono">${short(t.ca)}</span><span class="ca-copied mono">copied</span></button>${t.buy ? `<a class="buy-pill" href="${esc(t.buy)}" target="_blank" rel="noopener">Buy${t.symbol ? ` <span>$${esc(t.symbol)}</span>` : ''}</a>` : ''}`
    : `<span class="ca-pill soon" title="The contract address appears here at launch"><span class="mono">CA</span><span class="mono">coming soon</span></span>`);
  return out.join('');
}

// everything a buyer needs in one place: the full address to compare, the buy page, the network, the steps
const X_NAME = t => t.links.x ? `<a href="${esc(t.links.x)}" target="_blank" rel="noopener">@${esc(t.links.x.split('/').pop())}</a>` : 'our X account';
function tokenSection(t) {
  const name = t.symbol ? '$' + esc(t.symbol) : 'The token';
  if (!t.live) return `<div class="tok-inner tok-soon">
    <div><p class="mono label light">Token</p><h2 class="serif h2">Not launched yet.</h2></div>
    <p class="tok-lead">The contract address will appear here and on ${X_NAME(t)}. If anyone sends you an address before that, it is not ours. We never DM first.</p>
  </div>`;
  const total = t.supply ? Number(t.supply.total) : 0;
  return `<div class="tok-inner">
    <div class="tok-main">
      <p class="mono label light">Token</p><h2 class="serif h2">${name} is <em>live</em>.</h2>
      <p class="tok-lead">Hold it for 24 hours to raise your daily Scan limit: 10 Scans from 1M tokens, 50 from 10M. Scans open with the first epoch. The board and the raw data stay free for everyone.</p>
      <p class="mono xs tok-k">Contract address · Robinhood Chain</p>
      <button class="tok-ca mono" type="button" data-ca="${esc(t.ca)}" title="Copy the contract address"><span>${esc(t.ca)}</span><b class="tok-copy" aria-live="polite">Copy</b></button>
      <div class="tok-cta">
        ${t.buy ? `<a class="btn btn-gold btn-lg" href="${esc(t.buy)}" target="_blank" rel="noopener">Buy ${name === 'The token' ? 'now' : name} ↗</a>` : ''}
        ${t.chart ? `<a class="btn btn-ghost-dark btn-lg" href="${esc(t.chart)}" target="_blank" rel="noopener">Chart ↗</a>` : ''}
        <a class="btn btn-ghost-dark btn-lg" href="${esc(t.tokenUrl)}" target="_blank" rel="noopener">Explorer ↗</a>
      </div>
      <p class="mono xs tok-warn">Compare the address on the buy page with this one before you confirm. We never DM first.</p>
    </div>
    <ol class="tok-steps">
      <li><b>Set up a wallet</b><span>Any wallet that can use Robinhood Chain (chain ID 4663).</span>${window.ethereum ? '<button class="tok-net" type="button">Add Robinhood Chain to my wallet</button><span class="tok-net-msg mono xs" role="status"></span>' : ''}</li>
      <li><b>Have ETH on Robinhood Chain</b><span>It pays the network fee. ETH on another network will not work until you bridge it.</span></li>
      <li><b>${t.buy ? 'Open the buy page' : 'Buy with the address above'}</b><span>Check the address, the price and any trading fee it shows, then confirm in your wallet.</span></li>
      ${total ? `<li class="tok-fact"><b>Total supply</b><span>${fmt(total)}${t.supply.burnedPct ? ` · ${t.supply.burnedPct.toFixed(2)}% at burn addresses` : ''}</span></li>` : ''}
    </ol>
  </div>`;
}

function tracker(t) {
  const b = t.buybackBurn;
  if (!t.live) return '';
  const rows = b.entries.slice(0, 6).map(e => `<li><span class="mono xs bb-kind ${e.kind}">${e.kind === 'burn' ? 'Burn' : 'Buyback'}</span><span class="bb-amt">${fmt(e.amount)}${t.symbol ? ' $' + esc(t.symbol) : ''}</span><span class="mono xs bb-when">${new Date(e.at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</span><a class="mono xs" href="${esc(e.url)}" target="_blank" rel="noopener">tx ↗</a></li>`).join('');
  return `<div class="bb-inner">
    <div class="bb-head"><p class="mono label light">Buyback &amp; burn</p><h2 class="serif h3">Every buyback and burn, with its transaction.</h2></div>
    <div class="bb-stats">
      <div><p class="mono xs">Bought back</p><p class="serif bb-num">${fmt(b.bought)}</p></div>
      <div><p class="mono xs">Burned</p><p class="serif bb-num">${fmt(b.burned)}</p></div>
      <div><p class="mono xs">At burn addresses</p><p class="serif bb-num">${t.supply ? t.supply.burnedPct.toFixed(2) + '%' : '—'}</p></div>
    </div>
    ${rows ? `<ul class="bb-list">${rows}</ul>` : '<p class="mono xs bb-empty">No buybacks or burns yet. Each one appears here with its transaction.</p>'}
    <p class="mono xs bb-foot">Amounts are read from Robinhood Chain. <a href="${esc(t.tokenUrl)}" target="_blank" rel="noopener">Token on explorer ↗</a>${t.chart ? ` · <a href="${esc(t.chart)}" target="_blank" rel="noopener">Chart ↗</a>` : ''}</p>
  </div>`;
}

let shown = '', fails = 0;
async function load() {
  let t;
  try { const r = await fetch('/api/token', { cache: 'no-store', signal: AbortSignal.timeout?.(8000) }); if (!r.ok) throw new Error(r.status); t = await r.json(); fails = 0; }
  catch { if (++fails <= 6) setTimeout(load, 1500 * fails); return; }      // a dropped connection must not hide the CA
  const now = JSON.stringify(t); if (now === shown) return; shown = now;      // redraw only when something changed
  document.documentElement.classList.toggle('token-buy', !!t.buy);
  const tok = document.querySelector('.js-tok');
  if (tok) { tok.innerHTML = tokenSection(t); tok.hidden = false; }
  document.querySelectorAll('.js-social').forEach(el => { el.innerHTML = social(t); });
  document.querySelectorAll('.js-x').forEach(a => { if (t.links.x) a.href = t.links.x; else a.remove(); });
  document.querySelectorAll('.js-gh').forEach(a => { if (t.links.github) a.href = t.links.github; else a.remove(); });
  const bb = document.querySelector('.js-bb');
  if (bb) { const h = tracker(t); bb.innerHTML = h; bb.hidden = !h; }
}
document.addEventListener('click', async e => {
  if (e.target.closest('.tok-net')) return addNetwork();
  const p = e.target.closest('.ca-pill.live,.tok-ca'); if (!p) return;
  const label = p.querySelector('.tok-copy');
  if (await copy(p.dataset.ca)) { p.classList.add('done'); if (label) label.textContent = 'Copied'; }
  else if (label) { getSelection().selectAllChildren(p.querySelector('span')); label.textContent = 'Press and hold to copy'; }
  else location.href = '/#token';                       // the full address is there to copy by hand
  setTimeout(() => { p.classList.remove('done'); if (label) label.textContent = 'Copy'; }, 1800);
});
// in-app browsers (X, Telegram) often block the clipboard API, so fall back to the old way
async function copy(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch {}
  const a = document.createElement('textarea'); a.value = text; a.readOnly = true; a.style.cssText = 'position:fixed;top:0;opacity:0';
  document.body.append(a); a.select();
  let ok = false; try { ok = document.execCommand('copy'); } catch {}
  a.remove(); return ok;
}
async function addNetwork() {
  const m = document.querySelector('.tok-net-msg');
  try {
    const c = await (await fetch('/api/config')).json();
    await window.ethereum.request({ method: 'wallet_addEthereumChain', params: [{ chainId: '0x1237', chainName: 'Robinhood Chain', nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 }, rpcUrls: [c.rpc || 'https://rpc.mainnet.chain.robinhood.com'], blockExplorerUrls: [c.explorer || 'https://robinhoodchain.blockscout.com'] }] });
    m.textContent = 'Robinhood Chain is in your wallet.';
  } catch (e) { m.textContent = e?.code === 4001 ? 'Cancelled in the wallet.' : 'Your wallet could not add it. Add chain ID 4663 by hand.'; }
}
load();
// a page left open shows the CA within seconds of launch; after that a slower refresh is enough
let last = Date.now();
setInterval(() => { if (!document.hidden && Date.now() - last >= (shown.includes('"live":true') ? 60_000 : 12_000)) { last = Date.now(); load(); } }, 3000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) { last = Date.now(); load(); } });
