'use strict';
// ================= Feel: sound, haptics, small motion helpers =================
// Everything is synthesized (no audio files). Tuned to D major so every sound fits together.
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.classList.contains('calm');

const Sfx = (() => {
  let ac = null, out = null, wet = null, pad = null, base = 0;
  const on = () => typeof S === 'undefined' || S.settings.sound !== false;
  function init() {
    if (ac) return ac;
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return null;
    try { if (navigator.audioSession) navigator.audioSession.type = 'ambient'; } catch {} // respect the silent switch, mix with music
    return build(new AC());
  }
  function build(c) {
    ac = c; nbuf = null;
    const comp = ac.createDynamicsCompressor(); comp.threshold.value = -20; comp.ratio.value = 3; comp.connect(ac.destination);
    out = ac.createGain(); out.gain.value = 1.3; out.connect(comp);
    const len = Math.floor(ac.sampleRate * 1.7), ir = ac.createBuffer(2, len, ac.sampleRate); // small, soft room
    for (let ch = 0; ch < 2; ch++) { const d = ir.getChannelData(ch); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.4); }
    const conv = ac.createConvolver(); conv.buffer = ir; wet = ac.createGain(); wet.gain.value = .2; wet.connect(conv); conv.connect(comp);
    return ac;
  }
  function unlock() {
    if (!on() || !init()) return;
    if (ac.state !== 'running') ac.resume().catch(() => {});
    const b = ac.createBuffer(1, 1, 22050), s = ac.createBufferSource(); s.buffer = b; s.connect(ac.destination); s.start(0);
  }
  ['pointerdown', 'touchend', 'keydown'].forEach(e => addEventListener(e, unlock, { passive: true, capture: true }));
  const send = (node, rev) => { node.connect(out); if (rev) { const s = ac.createGain(); s.gain.value = rev; node.connect(s); s.connect(wet); } };
  function tone({ f = 880, f2 = 0, type = 'sine', a = .004, d = .3, g = .2, at = 0, rev = .5 }) {
    const t = ac.currentTime + .01 + at + base, o = ac.createOscillator(), v = ac.createGain();
    o.type = type; o.frequency.setValueAtTime(f, t); if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + Math.max(.02, d * .8));
    v.gain.setValueAtTime(.0001, t); v.gain.exponentialRampToValueAtTime(g, t + a); v.gain.exponentialRampToValueAtTime(.0001, t + a + d);
    o.connect(v); send(v, rev); o.start(t); o.stop(t + a + d + .05);
  }
  let nbuf = null;
  function noise({ d = .1, g = .1, f = 1200, f2 = 0, q = .8, type = 'bandpass', at = 0, rev = .3 }) {
    const t = ac.currentTime + .01 + at + base;
    if (!nbuf) { nbuf = ac.createBuffer(1, ac.sampleRate, ac.sampleRate); const x = nbuf.getChannelData(0); for (let i = 0; i < x.length; i++) x[i] = Math.random() * 2 - 1; }
    const s = ac.createBufferSource(), fl = ac.createBiquadFilter(), v = ac.createGain();
    s.buffer = nbuf; fl.type = type; fl.Q.value = q; fl.frequency.setValueAtTime(f, t); if (f2) fl.frequency.exponentialRampToValueAtTime(f2, t + d);
    v.gain.setValueAtTime(.0001, t); v.gain.exponentialRampToValueAtTime(g, t + Math.min(.02, d / 3)); v.gain.exponentialRampToValueAtTime(.0001, t + d);
    s.connect(fl); fl.connect(v); send(v, rev); s.start(t, Math.random() * .5); s.stop(t + d + .05);
  }
  // bell: sine + two soft partials, long tail into the room
  const bell = (f, at = 0, g = .14, d = .9) => { tone({ f, at, g, d, rev: .7 }); tone({ f: f * 2.01, at, g: g * .22, d: d * .55, rev: .7 }); tone({ f: f * 3.03, at, g: g * .07, d: d * .3, rev: .6 }); };
  const N = { D3: 146.83, A3: 220, D4: 293.66, Fs4: 369.99, A4: 440, D5: 587.33, E5: 659.25, Fs5: 739.99, A5: 880, B5: 987.77, D6: 1174.66, Fs6: 1479.98, A6: 1760 };
  const SOUNDS = {
    tap: () => { tone({ f: 2000, d: .025, g: .07, rev: 0 }); noise({ d: .012, g: .035, f: 6000, type: 'highpass', rev: 0 }); },
    select: () => tone({ f: N.D6, d: .05, g: .04, rev: .15 }),
    toggleOn: () => { tone({ f: N.A5, d: .05, g: .05, rev: .1 }); tone({ f: N.D6, at: .045, d: .08, g: .045, rev: .2 }); },
    toggleOff: () => { tone({ f: N.D6, d: .05, g: .045, rev: .1 }); tone({ f: N.A5, at: .045, d: .08, g: .04, rev: .2 }); },
    open: () => noise({ d: .2, g: .09, f: 450, f2: 2000, q: .7, rev: .2 }),
    close: () => noise({ d: .16, g: .08, f: 1800, f2: 450, q: .7, rev: .2 }),
    send: () => { noise({ d: .14, g: .08, f: 900, f2: 3400, q: 1.1, rev: .15 }); tone({ f: N.A5, f2: N.D6, d: .1, g: .05, rev: .2 }); },
    receive: () => { tone({ f: N.D6, d: .16, g: .04, rev: .4 }); tone({ f: N.A5, at: .06, d: .24, g: .038, rev: .5 }); },
    success: () => { bell(N.D5, 0, .1, .55); bell(N.A5, .08, .085, .75); },
    reward: () => { bell(N.D5, 0, .12); bell(N.Fs5, .07, .11); bell(N.A5, .14, .11); bell(N.D6, .22, .1, 1.3); tone({ f: N.A6, at: .32, d: .9, g: .016, rev: .9 }); },
    big: () => { tone({ f: N.D3, a: .2, d: 1.8, g: .09, rev: .8 }); tone({ f: N.A3, a: .25, d: 1.6, g: .05, rev: .8 }); [N.D5, N.Fs5, N.A5, N.D6, N.Fs6].forEach((f, i) => bell(f, .05 + i * .085, .11, 1.3)); },
    lock: () => { tone({ f: 170, f2: 52, d: .24, g: .34, rev: .3 }); noise({ d: .08, g: .1, f: 650, type: 'lowpass', rev: .2 }); tone({ f: 2600, at: .1, d: .05, g: .04, type: 'triangle', rev: .45 }); tone({ f: 3950, at: .125, d: .04, g: .022, type: 'triangle', rev: .45 }); },
    unlock: () => { noise({ d: .34, g: .09, f: 380, f2: 4200, q: .6, rev: .4 }); tone({ f: N.D5, f2: N.A5, d: .28, g: .1, rev: .5 }); bell(N.D6, .2, .09, .7); },
    deny: () => { tone({ f: N.A3, d: .13, g: .13, type: 'triangle', rev: .2 }); tone({ f: 185, at: .12, d: .22, g: .12, type: 'triangle', rev: .25 }); },
    hurt: () => { tone({ f: 115, f2: 68, d: .36, g: .18, rev: .3 }); tone({ f: 233, d: .28, g: .022, type: 'sawtooth', rev: .2 }); tone({ f: 247, d: .28, g: .018, type: 'sawtooth', rev: .2 }); },
    tick: (p = 0) => tone({ f: 620 + p * 900, d: .03, g: .04, rev: .05 }),
    scan: () => tone({ f: 1500 + Math.random() * 400, d: .04, g: .02, rev: .35 }),
    whoosh: () => noise({ d: .45, g: .15, f: 260, f2: 3200, q: .5, rev: .45 }),
  };
  // soft drone that swells with the breathing circle (8s cycle: 4s in, 4s out)
  function padStart() {
    if (!on() || !init() || pad) return;
    const t = ac.currentTime + .05, v = ac.createGain(), lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 700;
    v.gain.setValueAtTime(.0001, t);
    for (let i = 0; i < 12; i++) { v.gain.exponentialRampToValueAtTime(.05, t + i * 8 + 4); v.gain.exponentialRampToValueAtTime(.008, t + i * 8 + 8); }
    const os = [N.D3, N.A3, N.D4 * 1.003].map(f => { const o = ac.createOscillator(); o.frequency.value = f; o.connect(lp); o.start(t); return o; });
    lp.connect(v); send(v, .6); pad = { v, os };
  }
  function padStop() {
    if (!pad) return; const t = ac.currentTime, p = pad; pad = null;
    p.v.gain.cancelScheduledValues(t); p.v.gain.setValueAtTime(Math.max(.0001, p.v.gain.value), t); p.v.gain.exponentialRampToValueAtTime(.0001, t + .6);
    p.os.forEach(o => o.stop(t + .7));
  }
  return {
    play(name, arg) { if (!on() || !init()) return; if (ac.state !== 'running') ac.resume().catch(() => {}); try { SOUNDS[name]?.(arg); } catch {} },
    padStart, padStop, unlock,
    // renders a list of sounds into one buffer, offline (used to preview the sound kit)
    async _render(list, gap = 1.2) {
      const prev = ac, sr = 44100, off = new OfflineAudioContext(2, Math.ceil(sr * (list.length * gap + 2)), sr);
      build(off); list.forEach((n, i) => { base = i * gap; SOUNDS[n]?.(); }); base = 0;
      const buf = await off.startRendering(); ac = prev; nbuf = null; if (prev) build(prev); return buf;
    },
  };
})();

// Haptics. Android: vibration patterns. iPhone (iOS 18+): Safari plays a system haptic when a switch control toggles,
// so we tap a hidden switch once per pulse. Best-effort: iOS only allows it right after a touch.
const Hap = (() => {
  const el = document.createElement('label'); el.setAttribute('aria-hidden', 'true');
  el.innerHTML = '<input type="checkbox" switch tabindex="-1">'; el.style.cssText = 'position:fixed;left:-200px;top:0;opacity:0;pointer-events:none';
  document.body.append(el);
  const P = { tap: [8], select: [6], tick: [4], success: [12, 70, 16], reward: [10, 55, 10, 55, 26], warn: [18, 60, 18], error: [24, 45, 24, 45, 24], heavy: [40] };
  const on = () => typeof S === 'undefined' || S.settings.haptics !== false;
  function fire(name) {
    if (!on()) return; const p = P[name] || P.tap;
    try { if (navigator.vibrate) { if (!navigator.userActivation || navigator.userActivation.hasBeenActive) navigator.vibrate(p); return; } } catch {}
    let t = 0;
    for (let i = 0; i < p.length; i += 2) { if (t === 0) { try { el.click(); } catch {} } else setTimeout(() => { try { el.click(); } catch {} }, t); t += p[i] + (p[i + 1] || 0); }
  }
  return { fire };
})();

// Rolling digits: only the characters that change slide in. Used for every live timer.
function roll(el, str) {
  if (el.dataset.s === str) return;
  const same = el.dataset.s && el.dataset.s.length === str.length && el.children.length === str.length;
  el.dataset.s = str;
  if (!same || reduced()) { el.innerHTML = [...str].map(c => `<span class="dg">${c}</span>`).join(''); return; }
  [...str].forEach((c, i) => { const sp = el.children[i]; if (sp.textContent !== c) { sp.textContent = c; sp.classList.remove('dgin'); void sp.offsetWidth; sp.classList.add('dgin'); } });
}

// Springy press feel + a quiet tap sound on every button.
(() => {
  let pressed = null;
  const up = () => { if (pressed) { pressed.classList.remove('pressed'); pressed = null; } };
  addEventListener('pointerdown', e => {
    const b = e.target.closest('button'); if (!b || b.disabled) return;
    pressed = b; b.classList.add('pressed');
    if (!b.classList.contains('hold') && !b.dataset.silent) Sfx.play('tap');
    if (b.classList.contains('chip') || b.closest('#tabs')) Hap.fire('select');
  }, { passive: true });
  ['pointerup', 'pointercancel', 'pointerleave', 'blur'].forEach(ev => addEventListener(ev, up, { passive: true }));
})();

// Hold-to-confirm buttons: <button class="hold" data-hold="id">. Fill grows while held, with rising ticks.
const HOLD = {};
function holdBtn(label, fn, ms = 1200, cls = 'mag') {
  const id = 'h' + Math.random().toString(36).slice(2, 8); HOLD[id] = { fn, ms };
  return `<button class="hold ${cls} wide" data-hold="${id}"><span class="fill"></span><span class="lbl">${label}</span></button>`;
}
(() => {
  let cur = null;
  function stop(done) {
    if (!cur) return; const { b, raf } = cur; cancelAnimationFrame(raf); cur = null;
    if (done) return;
    b.classList.remove('holding'); b.classList.add('released'); b.style.setProperty('--p', 0);
    setTimeout(() => b.classList.remove('released'), 400);
  }
  addEventListener('pointerdown', e => {
    const b = e.target.closest('button.hold'); if (!b || b.disabled) return;
    const h = HOLD[b.dataset.hold]; if (!h) return;
    e.preventDefault(); stop();
    const t0 = performance.now(); let lastStep = -1;
    b.classList.add('holding'); b.classList.remove('released', 'nudge');
    const step = t => {
      const p = Math.min(1, (t - t0) / h.ms); b.style.setProperty('--p', p);
      const s = Math.floor(p * 8); if (s !== lastStep && p < 1) { lastStep = s; Sfx.play('tick', p); if (s % 2 === 0) Hap.fire('tick'); }
      if (p >= 1) { stop(true); b.classList.remove('holding'); b.classList.add('held'); Hap.fire('heavy'); h.fn(); return; }
      cur.raf = requestAnimationFrame(step);
    };
    cur = { b, raf: requestAnimationFrame(step), t0 };
  });
  const cancel = e => {
    if (!cur) return; const b = cur.b, held = performance.now() - cur.t0;
    stop();
    if (held < 600) { b.classList.remove('nudge'); void b.offsetWidth; b.classList.add('nudge'); const l = b.querySelector('.lbl'); if (l && !l.dataset.orig) { l.dataset.orig = l.innerHTML; l.textContent = 'Keep holding…'; setTimeout(() => { l.innerHTML = l.dataset.orig; delete l.dataset.orig; }, 1300); } }
  };
  ['pointerup', 'pointercancel'].forEach(ev => addEventListener(ev, cancel));
  addEventListener('contextmenu', e => { if (e.target.closest('button.hold')) e.preventDefault(); });
})();
