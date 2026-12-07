'use strict';
// Glowing light-strand background. Strands sweep in from the right, pinch into a hot focal point, fan out down-left.
// Reacts to state: brightness = how well you're doing, magenta flash + ripple = reward, dull red flicker = bad move,
// magenta = locked, slow + calm = focus. Light "ignites" on launch and strands lean toward your finger.
const Veins = (() => {
  const cv = document.createElement('canvas'); cv.id = 'veins'; document.body.prepend(cv);
  const ctx = cv.getContext('2d');
  const RMQ = matchMedia('(prefers-reduced-motion: reduce)');
  const N = 58, LIME = [181, 232, 106], MAG = [255, 46, 136], HURT = [190, 78, 66];
  let still = RMQ.matches, W = 0, H = 0, dpr = 1, strands = [], motes = [], last = 0, prevT = 0, raf = 0, tt = 0;
  let fx = 120, fy = 300, tfx = 120, tfy = 300, col = LIME.slice(), tcol = LIME.slice();
  let inten = 1, base = 1, surge = 0, hurt = 0, rew = 0, ripple = -1, wob = 0, op = 1, top = 1;
  let ign = still ? 1 : 0, spd = 1, tspd = 1, tx = -1e4, ty = -1e4, tp = 0, held = false, inter = true;

  function resize() {
    dpr = Math.min(2, devicePixelRatio || 1); W = innerWidth; H = Math.max(innerHeight, 820);
    cv.width = W * dpr; cv.height = H * dpr; cv.style.width = W + 'px'; cv.style.height = H + 'px';
    strands = Array.from({ length: N }, (_, i) => {
      const t = i / (N - 1) * 2 - 1;
      return { t, ph: Math.random() * 6.28, sp: .12 + Math.random() * .22, w: .35 + Math.random() * 1.1, a: (.25 + Math.random() * .6) * (1 - Math.abs(t) * .45),
        pulse: Math.random() < .3 ? { u: Math.random(), v: .04 + Math.random() * .07 } : null };
    });
    motes = Array.from({ length: 28 }, () => ({ x: Math.random() * W, y: Math.random() * H * .7, r: .5 + Math.random() * 1.6, v: 3 + Math.random() * 8, a: .08 + Math.random() * .3 }));
    if (still) draw(performance.now());
  }
  function pts(s) {
    const t = s.t, sw = still ? 0 : Math.sin(tt * s.sp + s.ph + wob) * (1 + rew * 2.6);
    const P = [
      [W * 1.15, fy - H * .18 + t * H * .5 + sw * 18], [W * .78, fy + t * H * .28 + sw * 14], [fx + W * .3, fy + t * 26], [fx, fy + t * 4],
      [fx - W * .22, fy - t * 22], [-W * .05, fy + H * .1 + t * H * .17 + sw * 12], [-W * .3, fy + H * .38 + t * H * .32 + sw * 20],
    ];
    if (tp > .01) for (const i of [1, 2, 4, 5]) { // lean toward the finger
      const p = P[i], dx = tx - p[0], dy = ty - p[1], d2 = dx * dx + dy * dy, f = tp * 38 * Math.exp(-d2 / 60000);
      if (f > .2) { const d = Math.sqrt(d2) || 1; p[0] += dx / d * f; p[1] += dy / d * f; }
    }
    return P;
  }
  function bez(a, b, c, d, u) { const v = 1 - u; return [v*v*v*a[0] + 3*v*v*u*b[0] + 3*v*u*u*c[0] + u*u*u*d[0], v*v*v*a[1] + 3*v*v*u*b[1] + 3*v*u*u*c[1] + u*u*u*d[1]]; }
  function draw(ts) {
    const T = ts / 1000, dt = Math.min(.1, Math.max(0, T - prevT)); prevT = T;
    spd += (tspd - spd) * .04; tt += dt * spd;
    fx += (tfx - fx) * .08; fy += (tfy - fy) * .08; inten += (base - inten) * .03; surge *= .94; hurt *= .955; rew *= .972; wob += dt * rew * 5;
    tp += ((held ? 1 : 0) - tp) * (held ? .14 : .04);
    if (ign < 1) ign = Math.min(1, ign + dt / 1.7);
    for (let i = 0; i < 3; i++) col[i] += (tcol[i] - col[i]) * .06;
    op += (top - op) * .08; cv.style.opacity = op.toFixed(3);
    const e = 1 - Math.pow(1 - ign, 3), flare = ign < 1 ? Math.max(0, 1 - Math.abs(e - .82) * 5) : 0;
    const rm = Math.min(1, rew * 1.7), [r, g, b] = col.map((c, i) => { const m = c + (MAG[i] - c) * rm; return Math.round(m + (HURT[i] - m) * Math.min(1, hurt * .8)); });
    const flick = hurt > .05 ? .55 + Math.random() * .45 : 1, k = (inten + surge * 1.4 + flare * .8) * (1 - hurt * .65 * flick) * (.3 + .7 * e);
    const fxN = Math.min(.95, Math.max(.05, fx / W));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H); ctx.globalCompositeOperation = 'lighter';
    const gr = ctx.createLinearGradient(0, 0, W, 0);
    gr.addColorStop(0, `rgba(${r},${g},${b},0)`); gr.addColorStop(Math.max(0, fxN - .2), `rgba(${r},${g},${b},.3)`);
    gr.addColorStop(fxN, 'rgba(250,255,235,1)'); gr.addColorStop(Math.min(1, fxN + .18), `rgba(${r},${g},${b},.55)`); gr.addColorStop(1, `rgba(${r},${g},${b},.06)`);
    ctx.strokeStyle = gr;
    const L = W * 2.4; if (ign < 1) { ctx.setLineDash([L, L]); ctx.lineDashOffset = L * (1 - e); } // light shoots in from the right on launch
    for (const s of strands) {
      const P = pts(s);
      ctx.beginPath(); ctx.moveTo(...P[0]); ctx.bezierCurveTo(...P[1], ...P[2], ...P[3]); ctx.bezierCurveTo(...P[4], ...P[5], ...P[6]);
      ctx.globalAlpha = Math.min(1, s.a * .2 * k); ctx.lineWidth = s.w * 4; ctx.stroke();
      ctx.globalAlpha = Math.min(1, s.a * k); ctx.lineWidth = s.w; ctx.stroke();
      if (s.pulse && !still && e > .9) {
        s.pulse.u = (s.pulse.u + s.pulse.v * dt * spd * (1 + surge * 6 + rew * 8)) % 1;
        const u = s.pulse.u, p = u < .5 ? bez(P[0], P[1], P[2], P[3], u * 2) : bez(P[3], P[4], P[5], P[6], (u - .5) * 2);
        const rg = ctx.createRadialGradient(p[0], p[1], 0, p[0], p[1], 7);
        rg.addColorStop(0, 'rgba(245,255,225,.9)'); rg.addColorStop(1, `rgba(${r},${g},${b},0)`);
        ctx.globalAlpha = Math.min(1, .7 * k * (.4 + .6 * spd)); ctx.fillStyle = rg; ctx.fillRect(p[0] - 7, p[1] - 7, 14, 14);
      }
    }
    ctx.setLineDash([]); ctx.globalAlpha = 1;
    if (ripple >= 0) {
      ripple += dt * .85; const rr = ripple * Math.max(W, H) * .9, a = Math.max(0, 1 - ripple);
      ctx.strokeStyle = `rgb(${MAG.join(',')})`; ctx.beginPath(); ctx.arc(fx, fy, rr, 0, 6.29);
      ctx.globalAlpha = a * .12; ctx.lineWidth = 18; ctx.stroke(); ctx.globalAlpha = a * .55; ctx.lineWidth = 2; ctx.stroke(); ctx.globalAlpha = 1;
      if (ripple > 1) ripple = -1;
    }
    const fr = 110 + flare * 60, fg = ctx.createRadialGradient(fx, fy, 0, fx, fy, fr);
    fg.addColorStop(0, `rgba(250,255,235,${Math.min(1, .5 * k)})`); fg.addColorStop(.25, `rgba(${r},${g},${b},${.22 * k})`); fg.addColorStop(1, `rgba(${r},${g},${b},0)`);
    ctx.fillStyle = fg; ctx.fillRect(fx - fr, fy - fr, fr * 2, fr * 2);
    if (tp > .02) { // soft light under the finger
      const tg = ctx.createRadialGradient(tx, ty, 0, tx, ty, 90);
      tg.addColorStop(0, `rgba(${r},${g},${b},${.16 * tp})`); tg.addColorStop(1, `rgba(${r},${g},${b},0)`);
      ctx.fillStyle = tg; ctx.fillRect(tx - 90, ty - 90, 180, 180);
    }
    for (const m of motes) {
      if (!still) { m.y -= m.v * dt * spd; if (m.y < -5) { m.y = H * .7; m.x = Math.random() * W; } }
      ctx.globalAlpha = m.a * e; ctx.fillStyle = `rgb(${r},${g},${b})`; ctx.beginPath(); ctx.arc(m.x, m.y, m.r, 0, 6.29); ctx.fill();
    }
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'destination-out';
    const fade = ctx.createLinearGradient(0, H * .45, 0, H); fade.addColorStop(0, 'rgba(0,0,0,0)'); fade.addColorStop(1, 'rgba(0,0,0,1)');
    ctx.fillStyle = fade; ctx.fillRect(0, H * .45, W, H * .55);
  }
  function loop(ts) {
    raf = requestAnimationFrame(loop); if (ts - last < 33) return; last = ts;
    if (scrollY > H + 40 && ign >= 1 && rew < .05) return; // offscreen: save battery
    draw(ts);
  }
  function start() { if (!still && !raf) { prevT = performance.now() / 1000; raf = requestAnimationFrame(loop); } }
  function stop() { cancelAnimationFrame(raf); raf = 0; }
  const redraw = () => { if (still) { fx = tfx; fy = tfy; op = top; inten = base; ign = 1; for (let i = 0; i < 3; i++) col[i] = tcol[i]; draw(performance.now()); } };
  addEventListener('resize', resize);
  document.addEventListener('visibilitychange', () => document.hidden ? stop() : start());
  const at = e => { tx = e.pageX; ty = e.pageY; };
  addEventListener('pointerdown', e => { if (!inter || still || e.target.closest('button,input,textarea,select,a,label,#modal,#tabs')) return; held = true; at(e); }, { passive: true });
  addEventListener('pointermove', e => { if (held) at(e); }, { passive: true });
  ['pointerup', 'pointercancel'].forEach(ev => addEventListener(ev, () => { held = false; }, { passive: true }));
  resize(); start();
  return {
    focus(x, y) { tfx = x; tfy = y; if (Math.abs(fy - y) > 400) { fx = x; fy = y; } redraw(); },
    mode(m) { tcol = (m === 'lock' ? MAG : LIME).slice(); redraw(); },
    surge() { surge = 1; hurt = 0; },
    hurt() { hurt = 1; surge = 0; rew = 0; },
    reward() { rew = 1; surge = 1; hurt = 0; ripple = still ? -1 : 0; },
    health(h) { base = .4 + Math.max(0, Math.min(1, h)) * .95; if (still) redraw(); },
    dim(v) { top = v; redraw(); },
    calm(on) { tspd = on ? .35 : 1; },
    interactive(on) { inter = on; if (!on) held = false; },
    still(on) { still = !!on || RMQ.matches; if (still) { stop(); redraw(); } else start(); },
  };
})();
