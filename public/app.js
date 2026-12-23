// Verisa front-end. Waitlist posts to /api/waitlist (server.mjs); swap for the engine later.
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));

/* ---------- nav: solid after the hero ---------- */
const nav = $('#nav');
function navState() { nav.classList.toggle('solid', scrollY > 24); }

/* ---------- reveal on scroll ---------- */
const io = new IntersectionObserver(es => es.forEach(e => {
  if (!e.isIntersecting) return;
  e.target.classList.add('in'); io.unobserve(e.target);
}), { threshold: .15, rootMargin: '0px 0px -40px 0px' });
$$('.reveal').forEach(el => {
  const sib = [...el.parentElement.children].filter(c => c.classList.contains('reveal'));
  el.style.transitionDelay = `${Math.min(sib.indexOf(el), 5) * 90}ms`;
  io.observe(el);
});

/* ---------- one-shot animations when visible (touchstone, step visuals) ---------- */
const once = new IntersectionObserver(es => es.forEach(e => {
  if (e.isIntersecting) { e.target.classList.add('in'); once.unobserve(e.target); }
}), { threshold: .35 });
$$('.touch, .step').forEach(el => once.observe(el));

/* ---------- scroll-driven pieces ---------- */
const heroBg = $('.hero-bg');
const history = $('#how'), track = $('.hist-track'), bar = $('.hist-progress i');
const pinned = () => innerWidth > 900;

function frame() {
  const y = scrollY, vh = innerHeight;
  navState();
  if (reduced) return;

  // hero: slow zoom/drift of the painting
  if (y < vh * 1.2) heroBg.style.transform = `translateY(${y * 0.25}px) scale(${1 + y / vh * 0.04})`;

  // history: vertical scroll → horizontal track
  if (pinned()) {
    const r = history.getBoundingClientRect();
    const total = history.offsetHeight - vh;
    const p = clamp(-r.top / total);
    const max = track.scrollWidth - innerWidth;
    track.style.transform = `translateX(${-p * max}px)`;
    bar.style.transform = `scaleX(${p})`;
  } else {
    track.style.transform = '';
  }
}
let ticking = false;
function onScroll() { if (!ticking) { ticking = true; requestAnimationFrame(() => { frame(); ticking = false; }); } }
addEventListener('scroll', onScroll, { passive: true });
addEventListener('resize', onScroll);
frame();

/* ---------- status board (real data only; empty until Epoch 1 posts results) ---------- */
const STATUS = { match: ['ok', 'Match'], inconclusive: ['warn', 'Inconclusive'], mismatch: ['bad', 'Mismatch'], pending: ['none', 'In progress'], unregistered: ['none', 'Unregistered'] };
let statusCache = null;
const esc = v => String(v ?? '—').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = v => (v == null ? '—' : Number(v).toLocaleString('en-US'));
async function loadStatus() {
  let j;
  try { j = await fetch('/api/status').then(r => r.json()); } catch { return; }
  statusCache = j; huntState();
  renderProof(j);
  const e = j.epoch;
  $('.js-epoch').textContent = e ? `#${e.id}${e.state === 'closed' ? ' · closed' : ''}` : 'Not open';
  $('.js-probes').textContent = e ? num(e.probes) : '0';
  $('.js-hunters').textContent = e ? num(e.hunters) : '0';
  $('.js-reveal').textContent = e?.revealAfter ? new Date(e.revealAfter * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : '—';
  // the last epoch's verdicts stay on the board while the next one runs
  const rows = [...(j.previous?.results || []), ...(j.results || [])];
  $('.js-empty').hidden = rows.length > 0;
  $('.js-rows').innerHTML = rows.map(r => {
    const [cls, label] = STATUS[r.status] || STATUS.unregistered;
    return `<div class="row" role="row">
      <span>${esc(r.model)}</span>
      <span>${esc(r.provider)}<span class="tagx">${esc(r.quantization || '')}</span>${r.registered ? '' : '<span class="tagx">· unstaked</span>'}</span>
      <span><span class="chip ${cls}">${label}</span>${j.previous ? `<span class="tagx">epoch ${r.epoch || e.id}</span>` : ''}</span>
      <span class="mono">${r.running?.exactVsOfficial != null ? `${Math.round(r.running.exactVsOfficial * 100)}%<span class="tagx">official vs itself ${Math.round(r.running.officialVsItself * 100)}%</span>` : r.score == null ? '—' : Number(r.score).toFixed(3)}</span>
      <span class="mono">${num(r.probes)}</span><span class="mono">${num(r.hunters)}</span>
      <span><a href="/result.html?epoch=${r.epoch || e.id}&tag=${encodeURIComponent(r.tag)}&model=${encodeURIComponent(r.model)}">Details</a>${r.dataUri ? ` · <a href="${esc(r.dataUri)}" target="_blank" rel="noopener">Raw</a>` : ''}${r.tx ? ` · <a href="https://robinhoodchain.blockscout.com/tx/${esc(r.tx)}" target="_blank" rel="noopener">Tx</a>` : ''}</span>
    </div>`;
  }).join('');
}
function renderProof(j) {
  const el = $('.js-proof'); if (!el) return;
  const e = j.epoch, c = j.chain, ex = c?.explorer || 'https://robinhoodchain.blockscout.com';
  const short = a => `${a.slice(0, 6)}…${a.slice(-4)}`;
  const bits = [];
  if (e?.openTx) bits.push(`<a href="${ex}/tx/${esc(e.openTx)}" target="_blank" rel="noopener">Epoch ${e.id} opened on-chain ↗</a>`);
  if (e?.hash) bits.push(`<span>probe-set hash <code>${esc(short(e.hash))}</code></span>`);
  if (c) for (const [k, n] of [['epochBook', 'EpochBook'], ['providerRegistry', 'ProviderRegistry'], ['verdicts', 'Verdicts']])
    bits.push(`<a href="${ex}/address/${esc(c[k])}" target="_blank" rel="noopener">${n} <code>${esc(short(c[k]))}</code> ↗</a>`);
  const ok = (j.validation || []).filter(v => v.passed).map(v => v.model);
  if (ok.length) bits.push(`<a href="/api/validation" target="_blank" rel="noopener">Detector validated: ${ok.map(esc).join(', ')} ✓</a>`);
  if (e?.revealAfter && e.state === 'open') bits.push(`<span>verdicts at close · ${new Date(e.revealAfter * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</span>`);
  el.innerHTML = bits.join('');
  el.hidden = !bits.length;
}
loadStatus();
setInterval(loadStatus, 60_000);

/* ---------- hunters: connect, Scan (signature only), Claim (wallet transaction the user approves) ---------- */
const CHAIN_HEX = '0x1237'; // 4663 Robinhood Chain
const hunt = { addr: null, claims: [] };
const hmsg = (t, err = false) => { const m = $('.js-hunt-msg'); m.textContent = t; m.classList.toggle('err', err); };
const short = a => `${a.slice(0, 6)}…${a.slice(-4)}`;

function huntState() {
  const open = !!statusCache?.scanOpen;
  $('.js-scan').disabled = !open || !hunt.addr;
  if (!hunt.addr) hmsg(open ? 'Connect a wallet to run a Scan. Signing is free: no transaction.' : 'Scan opens with the next epoch. Signing a Scan is free: no transaction.');
}

async function api(path, body) {
  const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
  return j;
}

$('.js-connect').addEventListener('click', async () => {
  if (!window.ethereum) return hmsg(matchMedia('(pointer:coarse)').matches ? 'No wallet found here. Open verisa.xyz inside your wallet app\u2019s browser.' : 'No wallet found. Install a browser wallet first.', true);
  try {
    const [a] = await window.ethereum.request({ method: 'eth_requestAccounts' });
    hunt.addr = a;
    $('.js-connect').textContent = short(a);
    huntState();
    hmsg(statusCache?.scanOpen ? `Connected ${short(a)}. Ready to Scan.` : `Connected ${short(a)}. Scan opens with the next epoch.`);
    $('.js-history').hidden = false;
    fetch(`/api/level/${a}`).then(r => r.json()).then(l => { if (l.label && hunt.addr === a) hmsg(`Connected ${short(a)}. ${l.level === 'open' ? '' : `Level ${l.label}: `}${l.scansPerDay} Scan${l.scansPerDay === 1 ? '' : 's'} a day. ${l.note || ''}${statusCache?.scanOpen ? '' : ' Scan opens with the next epoch.'}`); }).catch(() => {});
    const c = await fetch(`/api/claims/${a}`).then(r => r.json()).catch(() => ({ claims: [] }));
    hunt.claims = c.claims || [];
    $('.js-claim').hidden = !hunt.claims.length;
    if (hunt.claims.length) $('.js-claim').textContent = `Claim (${hunt.claims.length} epoch${hunt.claims.length > 1 ? 's' : ''})`;
  } catch (e) { hmsg(e.message || 'Wallet connection cancelled.', true); }
});

$('.js-history').addEventListener('click', async () => {
  try {
    hmsg('Sign to see your own scans (free, no transaction)…');
    const { message, nonce } = await api('/api/me/challenge', { address: hunt.addr });
    const signature = await window.ethereum.request({ method: 'personal_sign', params: [message, hunt.addr] });
    const me = await api('/api/me', { address: hunt.addr, signature, nonce });
    if (!me.scans.length) return hmsg(`No scans yet. ${me.scansPerDay - me.usedToday} left today.`);
    const cols = ['at', 'epoch', 'model', 'endpoint', 'probes', 'valid'], cell = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const url = URL.createObjectURL(new Blob([[cols.join(','), ...me.scans.map(s => cols.map(c => cell(s[c])).join(','))].join('\n')], { type: 'text/csv' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: 'verisa-scans.csv' }); a.click(); setTimeout(() => URL.revokeObjectURL(url), 5000);
    hmsg(`${me.scans.length} scan${me.scans.length === 1 ? '' : 's'} saved as CSV. ${Math.max(0, me.scansPerDay - me.usedToday)} left today.`);
  } catch (e) { hmsg(e.message || 'Could not load your scans.', true); }
});

$('.js-scan').addEventListener('click', async () => {
  const b = $('.js-scan');
  try {
    b.disabled = true; hmsg('Sign the message in your wallet (free, no transaction)…');
    const { message, nonce } = await api('/api/scan/challenge', { address: hunt.addr });
    const signature = await window.ethereum.request({ method: 'personal_sign', params: [message, hunt.addr] });
    hmsg('Running your probes against the provider and the official API…');
    const r = await api('/api/scan', { address: hunt.addr, signature, nonce });
    hmsg(`Done: ${r.valid}/${r.probes} probes on ${r.model} via ${r.endpoint}. Counted for epoch ${r.epoch}.`);
    const t = `I just ran a Verisa Scan: ${r.valid} probes on ${r.model} via ${r.endpoint}, compared with the maker's own API.\nIs your AI API the model you pay for?`;
    const s = document.createElement('a'); s.textContent = ' Share on X'; s.target = '_blank'; s.rel = 'noopener'; s.style.textDecoration = 'underline';
    s.href = `https://x.com/intent/post?${new URLSearchParams({ text: t, url: 'https://verisa.xyz' })}`; $('.js-hunt-msg').append(s);
    loadStatus();
  } catch (e) { hmsg(e.message || 'Scan failed.', true); }
  finally { huntState(); }
});

$('.js-claim').addEventListener('click', async () => {
  try {
    const cfg = await fetch('/api/config').then(r => r.json());
    if (!cfg.deployed) throw new Error('Contracts are not deployed yet.');
    const { Interface } = await import('/vendor/ethers-6.17.0.min.js');
    const iface = new Interface(['function claim(uint64 epochId, uint256 cumulativeAmount, bytes32[] proof)']);
    await window.ethereum.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: CHAIN_HEX }] });
    for (const c of hunt.claims) {
      hmsg(`Confirm the claim for epoch ${c.epoch} in your wallet…`);
      const hash = await window.ethereum.request({ method: 'eth_sendTransaction', params: [{ from: hunt.addr, to: cfg.verdicts, data: iface.encodeFunctionData('claim', [c.epoch, c.amount, c.proof]) }] });
      hmsg(`Claim sent: ${short(hash)}`);
    }
  } catch (e) { hmsg(e.message || 'Claim cancelled.', true); }
});

/* ---------- waitlist form ---------- */
const form = $('.join-form'), msg = $('.form-msg'), btn = $('button', form);
form.addEventListener('submit', async e => {
  e.preventDefault();
  msg.classList.remove('err'); msg.textContent = '';
  const email = form.email.value.trim();
  if (!/^\S+@\S+\.\S+$/.test(email)) { msg.classList.add('err'); msg.textContent = 'Enter a valid email address.'; return; }
  btn.disabled = true; btn.textContent = 'Sending…';
  try {
    const r = await fetch('/api/waitlist', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email }) });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || 'Something went wrong.');
    msg.textContent = `You’re on the list. We’ll email you once, when Epoch 1 opens.`;
    form.reset();
  } catch (x) {
    msg.classList.add('err'); msg.textContent = x.message || 'Network error, try again.';
  } finally {
    btn.disabled = false; btn.textContent = 'Notify me';
  }
});

$('.js-year').textContent = new Date().getFullYear();
