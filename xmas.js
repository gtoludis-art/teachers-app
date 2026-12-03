/* Χριστουγεννιάτικη διακόσμηση (Πύλη και εφαρμογή): λαμπάκια στο πάνω μέρος, διακριτικό χιόνι,
 * κουμπί ❄ για απενεργοποίηση (θυμάται την επιλογή). Χωρίς κίνηση όταν η συσκευή ζητά «μειωμένη κίνηση». */
(function () {
  if (window.__xmas) return; window.__xmas = true;
  const KEY = 'pyli_xmas_off';
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let off = false; try { off = localStorage.getItem(KEY) === '1'; } catch (e) { /* χωρίς αποθήκευση */ }

  const css = `
.xm-lights{position:fixed;top:0;left:0;right:0;height:16px;pointer-events:none;z-index:60;overflow:hidden}
.xm-lights svg{position:absolute;top:0;left:0;width:100%;height:16px}
.xm-b{position:absolute;top:5px;width:7px;height:9px;border-radius:50% 50% 45% 45%;transform:translateX(-50%);box-shadow:0 0 6px 2px currentColor;background:currentColor;opacity:.95}
.xm-b::before{content:"";position:absolute;top:-3px;left:2px;width:4px;height:3px;background:#6b6b6b;border-radius:1px}
.xm-b.tw{animation:xmtw 2.4s ease-in-out infinite}
@keyframes xmtw{0%,100%{opacity:.95;box-shadow:0 0 7px 2px currentColor}50%{opacity:.35;box-shadow:0 0 1px 0 currentColor}}
.xm-snow{position:fixed;inset:0;pointer-events:none;z-index:59}
.xm-btn{position:fixed;right:12px;bottom:12px;z-index:61;width:38px;height:38px;border-radius:50%;border:1px solid rgba(127,127,127,.35);
  background:rgba(255,255,255,.85);color:#1f5f99;font-size:20px;line-height:1;cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,.15)}
[data-theme="dark"] .xm-btn{background:rgba(30,34,44,.85);color:#9cc4ff}
.xm-btn.off{opacity:.45}
@media print{.xm-lights,.xm-snow,.xm-btn{display:none!important}}`;
  const st = document.createElement('style'); st.textContent = css; document.head.append(st);

  const COLORS = ['#e53935', '#43a047', '#fdd835', '#1e88e5', '#fb8c00', '#d81b60'];
  let lights = null, canvas = null, raf = 0;

  function makeLights() {
    lights = document.createElement('div'); lights.className = 'xm-lights'; lights.setAttribute('aria-hidden', 'true');
    const n = Math.max(10, Math.round(innerWidth / 46));
    let path = 'M0 2';
    for (let i = 0; i < n; i++) { const x0 = (i / n) * 100, x1 = ((i + 1) / n) * 100; path += ` Q${(x0 + x1) / 2} 9 ${x1} 2`; }
    lights.innerHTML = `<svg viewBox="0 0 100 16" preserveAspectRatio="none"><path d="${path}" fill="none" stroke="#2e7d32" stroke-width=".35" vector-effect="non-scaling-stroke"/></svg>`;
    for (let i = 0; i < n; i++) {
      const b = document.createElement('span');
      b.className = 'xm-b' + (still ? '' : ' tw');
      b.style.left = ((i + .5) / n * 100) + '%';
      b.style.color = COLORS[i % COLORS.length];
      b.style.animationDelay = ((i * 0.37) % 2.4).toFixed(2) + 's';
      lights.append(b);
    }
    document.body.append(lights);
  }

  function makeSnow() {
    if (still) return;
    canvas = document.createElement('canvas'); canvas.className = 'xm-snow'; canvas.setAttribute('aria-hidden', 'true');
    document.body.append(canvas);
    const ctx = canvas.getContext('2d');
    let W = 0, H = 0, dpr = 1, flakes = [];
    const size = () => {
      dpr = Math.min(2, devicePixelRatio || 1); W = innerWidth; H = innerHeight;
      canvas.width = W * dpr; canvas.height = H * dpr; canvas.style.width = W + 'px'; canvas.style.height = H + 'px';
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const n = Math.round(Math.min(60, W * H / 22000));
      flakes = Array.from({ length: n }, () => ({ x: Math.random() * W, y: Math.random() * H, r: 1 + Math.random() * 2.2, s: .25 + Math.random() * .6, d: Math.random() * 6.28 }));
    };
    size(); addEventListener('resize', size);
    const dark = () => document.documentElement.getAttribute('data-theme') === 'dark';
    const tick = () => {
      ctx.clearRect(0, 0, W, H);
      ctx.fillStyle = dark() ? 'rgba(255,255,255,.75)' : 'rgba(160,190,225,.75)';
      for (const f of flakes) {
        f.y += f.s; f.d += .01; f.x += Math.sin(f.d) * .3;
        if (f.y > H + 4) { f.y = -4; f.x = Math.random() * W; }
        ctx.beginPath(); ctx.arc(f.x, f.y, f.r, 0, 6.283); ctx.fill();
      }
      raf = document.hidden ? 0 : requestAnimationFrame(tick);
    };
    document.addEventListener('visibilitychange', () => { if (!document.hidden && canvas && !raf) raf = requestAnimationFrame(tick); });
    raf = requestAnimationFrame(tick);
  }

  function on() { makeLights(); makeSnow(); }
  function clear() { cancelAnimationFrame(raf); raf = 0; lights?.remove(); canvas?.remove(); lights = canvas = null; }

  const btn = document.createElement('button');
  btn.type = 'button'; btn.className = 'xm-btn' + (off ? ' off' : ''); btn.textContent = '❄';
  const label = () => { btn.title = off ? 'Ενεργοποίηση χριστουγεννιάτικης διακόσμησης' : 'Απενεργοποίηση χριστουγεννιάτικης διακόσμησης'; btn.setAttribute('aria-label', btn.title); };
  label();
  btn.onclick = () => {
    off = !off; try { localStorage.setItem(KEY, off ? '1' : '0'); } catch (e) { /* */ }
    btn.classList.toggle('off', off); label();
    if (off) clear(); else on();
  };
  const start = () => { document.body.append(btn); if (!off) on(); };
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
})();
