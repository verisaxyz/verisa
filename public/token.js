// Social links, the CA pill and the buyback & burn tracker. Everything comes from /api/token,
// which the owner edits in /studio.html. Until the CA is set the pill says "coming soon".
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
    ? `<button class="ca-pill live" type="button" data-ca="${esc(t.ca)}" title="Copy the contract address"><span class="mono">${t.symbol ? '$' + esc(t.symbol) : 'CA'}</span><span class="mono">${short(t.ca)}</span><span class="ca-copied mono">copied</span></button>`
    : `<span class="ca-pill soon" title="The contract address appears here at launch"><span class="mono">CA</span><span class="mono">coming soon</span></span>`);
  return out.join('');
}

function tracker(t) {
  const b = t.buybackBurn;
  if (!t.live) return '';
  const rows = b.entries.slice(0, 6).map(e => `<li><span class="mono xs bb-kind ${e.kind}">${e.kind === 'burn' ? 'Burn' : 'Buyback'}</span><span class="bb-amt">${fmt(e.amount)}${t.symbol ? ' $' + esc(t.symbol) : ''}</span><span class="mono xs bb-when">${new Date(e.at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</span><a class="mono xs" href="${esc(e.url)}" target="_blank" rel="noopener">tx ↗</a></li>`).join('');
  return `<div class="bb-inner">
    <div class="bb-head"><p class="mono label light">Buyback &amp; burn</p><h2 class="serif h3">Every buyback and burn, with its transaction.</h2></div>
    <div class="bb-stats">
      <div><p class="mono xs">Bought back</p><p class="serif bb-num">${fmt(b.bought)}</p></div>
      <div><p class="mono xs">Burned (log)</p><p class="serif bb-num">${fmt(b.burned)}</p></div>
      <div><p class="mono xs">At burn addresses</p><p class="serif bb-num">${t.supply ? t.supply.burnedPct.toFixed(2) + '%' : '—'}</p></div>
    </div>
    ${rows ? `<ul class="bb-list">${rows}</ul>` : '<p class="mono xs bb-empty">No buybacks or burns yet. Each one appears here with its transaction.</p>'}
    <p class="mono xs bb-foot">Amounts are read from each transaction receipt on Robinhood Chain. <a href="${esc(t.tokenUrl)}" target="_blank" rel="noopener">Token on explorer ↗</a>${t.chart ? ` · <a href="${esc(t.chart)}" target="_blank" rel="noopener">Chart ↗</a>` : ''}</p>
  </div>`;
}

async function load() {
  let t; try { t = await (await fetch('/api/token', { cache: 'no-store' })).json(); } catch { return; }
  document.querySelectorAll('.js-social').forEach(el => { el.innerHTML = social(t); });
  document.querySelectorAll('.js-x').forEach(a => { if (t.links.x) a.href = t.links.x; else a.remove(); });
  document.querySelectorAll('.js-gh').forEach(a => { if (t.links.github) a.href = t.links.github; else a.remove(); });
  const bb = document.querySelector('.js-bb');
  if (bb) { const h = tracker(t); bb.innerHTML = h; bb.hidden = !h; }
}
document.addEventListener('click', async e => {
  const p = e.target.closest('.ca-pill.live'); if (!p) return;
  try { await navigator.clipboard.writeText(p.dataset.ca); p.classList.add('done'); setTimeout(() => p.classList.remove('done'), 1400); } catch {}
});
load();
