'use strict';
// ================= helpers =================
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const arg = v => esc(JSON.stringify(v)); // safe value inside onclick="..."
const MIN = 6e4, HOUR = 36e5, DAY = 864e5, now = () => Date.now();
const sleep = ms => new Promise(r => setTimeout(r, ms));
const uid = () => Math.random().toString(36).slice(2, 9);
const pad = n => String(n).padStart(2, '0');
const dayKey = (t = now()) => new Date(t).toLocaleDateString('en-CA');
const dayStartAgo = n => { const x = new Date(); x.setDate(x.getDate() - n); return x.setHours(0, 0, 0, 0); };
const startOfDay = () => dayStartAgo(0);
function weekStart(t = now()) { const d = new Date(t); d.setHours(0,0,0,0); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d.getTime(); }
const fmtM = m => m >= 60 ? `${Math.floor(m / 60)}h ${Math.round(m % 60)}m` : `${Math.round(m)}m`;
function time(t) { const o = { hour: 'numeric', minute: '2-digit' }; if (dayKey(t) !== dayKey()) o.weekday = 'short'; return new Date(t).toLocaleString([], o); }
function clock(ms) { const s = Math.max(0, Math.floor(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60); return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`; }
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const toMin = s => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };

// ================= state =================
const KEY = 'coopsclinch.v1';
const DEF = {
  settings: { apiKey: '', model: 'gemini-3.5-flash-lite', vision: 'gemini-flash-latest', persona: 'coach', dailyFree: 10, delay: 10, weeklyReport: true, gClientId: '', shortcut: 'Unlock', sound: true, haptics: true, calm: false },
  profile: { name: '', onboarded: false },
  goals: [], tasks: [], log: [], bank: 0, sessions: [], attempts: [], excuses: [], future: [], schedules: [],
  nuclearUntil: 0, focus: null, focusLog: [], contract: null, strict: 3, reports: [], week: null,
  freeUsed: { day: '', min: 0 }, cal: null, plan: null, bankResetAt: 0, unused: [],
};
const fill = s => ({ ...structuredClone(DEF), ...s, settings: { ...DEF.settings, ...s.settings }, profile: { ...DEF.profile, ...s.profile } });
function load() { try { return fill(JSON.parse(localStorage.getItem(KEY)) || {}); } catch { return structuredClone(DEF); } }
function save() { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { toast('Storage full: ' + e.message); } }
let S = load();
if (S.settings.aiv !== 2) { S.settings.vision = S.settings.model && !/lite/.test(S.settings.model) ? S.settings.model : 'gemini-2.5-flash'; S.settings.model = 'gemini-2.5-flash-lite'; S.settings.aiv = 2; }
if (/gemini-2\./.test(S.settings.model + S.settings.vision)) { S.settings.model = 'gemini-3.5-flash-lite'; S.settings.vision = 'gemini-flash-latest'; }
let tab = 'home', G = null, gTok = null, cdTimer = null, ob = 0, draftDays = [0, 1, 2, 3, 4, 5, 6];

(() => { const cut = now() - 90 * DAY; // prune
  S.sessions = S.sessions.filter(s => s.start > cut); S.attempts = S.attempts.filter(a => a.t > cut);
  S.log = S.log.filter(l => l.t > cut); S.focusLog = S.focusLog.filter(f => f.t > cut);
  S.tasks = S.tasks.filter(t => !t.done || t.doneAt > now() - 30 * DAY); save(); })();

const CATS = { gym: ['🏋️', 'Gym'], school: ['📚', 'School'], chores: ['🧹', 'Chores'], work: ['💼', 'Work'], health: ['🥗', 'Health'], other: ['⭐', 'Other'] };
const REPEAT = { none: 'Once', daily: 'Every day', weekdays: 'Weekdays', weekly: 'Weekly' };
const PERSONAS = {
  coach: ['🧢', 'Coach', 'Supportive but firm', 'a supportive but firm life coach'],
  sergeant: ['🎖️', 'Drill Sergeant', 'Loud. Tough. No excuses.', 'a loud, tough military drill sergeant (no profanity), short barked sentences'],
  parent: ['😔', 'Disappointed Parent', 'Not mad, just disappointed', 'a loving but deeply disappointed parent who uses gentle guilt trips'],
  gymbro: ['💪', 'Gym Bro', 'Everything is gains, bro', 'a hype gym bro who says "bro" and relates everything to gains and discipline'],
  philosopher: ['🏛️', 'Stoic', 'Marcus Aurelius energy', 'a calm Stoic philosopher who quotes Marcus Aurelius and Seneca'],
  random: ['🎲', 'Random', 'New personality every time', ''],
};
function pickPersona() { let p = S.settings.persona; if (p === 'random') { const k = Object.keys(PERSONAS).filter(x => x !== 'random'); p = k[Math.floor(Math.random() * k.length)]; } return p; }

// ================= time budget & locks =================
const usedSince = (t, to = Infinity) => S.sessions.filter(s => s.start >= t && s.start < to).reduce((a, s) => a + s.min, 0);
const weekUsed = () => usedSince(weekStart());
const weekLeft = () => S.contract ? Math.max(0, S.contract.limit - weekUsed()) : Infinity;
function freeLeft() { if (S.freeUsed.day !== dayKey()) S.freeUsed = { day: dayKey(), min: 0 }; return Math.max(0, S.settings.dailyFree - S.freeUsed.min); }
function spend(m) { const f = Math.min(m, freeLeft()); S.freeUsed.min += f; S.bank = Math.max(0, S.bank - (m - f)); }
function active() { const s = S.sessions.at(-1); return s && s.start + s.min * MIN > now() ? s : null; }
const sessEnd = s => s.start + s.min * MIN;
const remaining = s => Math.max(0, Math.ceil((sessEnd(s) - now()) / MIN));
// The app works out the end time itself and sends it as text (e.g. "Dec 11, 2026, 11:55 PM").
// The Unlock shortcut just saves that text to lockin.txt: no date math inside Shortcuts.
const unlockText = m => new Date(now() + m * MIN).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
function runUnlock(m) { location.href = `shortcuts://run-shortcut?name=${encodeURIComponent(S.settings.shortcut)}&input=text&text=${encodeURIComponent(unlockText(m))}`; }
function endActive() { const a = active(); if (a) { a.min = Math.max(0, Math.floor((now() - a.start) / MIN)); save(); setTimeout(() => runUnlock(0), 300); } }

function schedWindows(list = S.schedules) {
  const out = [];
  for (let d = 1; d >= -1; d--) {
    const day0 = dayStartAgo(d), wd = new Date(day0).getDay();
    for (const s of list) {
      if (!s.on || !s.days.includes(wd)) continue;
      const a = toMin(s.from), b = toMin(s.to), st = new Date(day0), en = new Date(day0);
      st.setHours(0, a, 0, 0); en.setHours(0, b, 0, 0); if (b <= a) en.setDate(en.getDate() + 1);
      out.push({ label: s.label, start: st.getTime(), end: en.getTime() });
    }
  }
  return out;
}
function lockInfo() {
  if (S.nuclearUntil > now()) return { icon: 'lock', label: 'Nuclear lock', until: S.nuclearUntil, kind: 'nuke' };
  if (S.focus && S.focus.until > now()) return { icon: 'target', label: 'Focus session', until: S.focus.until, kind: 'focus' };
  const w = schedWindows().find(w => w.start <= now() && now() < w.end);
  return w ? { icon: 'moon', label: w.label, until: w.end, kind: 'sched' } : null;
}
const minsToLock = () => { const t = schedWindows().map(w => w.start).filter(x => x > now()); return t.length ? Math.floor((Math.min(...t) - now()) / MIN) : Infinity; };
const maxGrant = () => lockInfo() ? 0 : Math.max(0, Math.min(S.bank + freeLeft(), weekLeft(), minsToLock()));

function lifeCost() {
  const wk = usedSince(now() - 7 * DAY), y = wk / 7 * 365 / 60;
  return { wk, y, eq: [[Math.round(y / 6), '', 'books read'], [Math.round(y), '', 'gym sessions'], [Math.round(y / 2), '', 'movies'], [(y / 40).toFixed(1), '', 'full work weeks']] };
}
function streak() {
  const set = new Set(S.log.filter(l => l.cat !== 'focus').map(l => dayKey(l.t)));
  let n = 0, i = set.has(dayKey()) ? 0 : 1;
  while (set.has(dayKey(dayStartAgo(i)))) { n++; i++; }
  return n;
}

// tasks
function isOpen(t) {
  const today = dayKey(), wd = new Date().getDay();
  if (t.repeat === 'daily') return t.doneDay !== today;
  if (t.repeat === 'weekdays') return wd > 0 && wd < 6 && t.doneDay !== today;
  if (t.repeat === 'weekly') return !(t.doneAt >= weekStart());
  return !t.done;
}
const todayTasks = () => S.tasks.filter(t => isOpen(t) && (t.repeat !== 'none' || !t.due || t.due <= dayKey()));
const upcomingTasks = () => S.tasks.filter(t => t.repeat === 'none' && !t.done && t.due > dayKey()).sort((a, b) => a.due.localeCompare(b.due));

// weekly rollover: contract consequences + AI report
// ---------- earned time resets at bedtime ----------
// Bedtime = an "on" schedule named like bed/sleep/night, or one that starts in the evening (6pm-3am). No bedtime -> midnight.
const bedScheds = () => S.schedules.filter(s => s.on && (/bed|sleep|night/i.test(s.label) || toMin(s.from) >= 18 * 60 || toMin(s.from) <= 180));
function lastBankReset() { const st = schedWindows(bedScheds()).map(w => w.start).filter(t => t <= now()); return st.length ? Math.max(...st) : startOfDay(); }
function nextBankReset() { const st = schedWindows(bedScheds()).map(w => w.start).filter(t => t > now()); return st.length ? Math.min(...st) : startOfDay() + DAY; }
function bankReset() {
  const due = lastBankReset();
  if (!S.bankResetAt) { S.bankResetAt = now(); return save(); } // first run after update: don't wipe anything
  if (S.bankResetAt >= due) return;
  if (S.bank > 0) { const left = S.bank; S.unused.push({ t: due, min: left }); S.unused = S.unused.slice(-400); setTimeout(() => toast(`${left} earned minutes reset at bedtime. Saved toward future eggs.`, 4, 'ok'), 1200); }
  S.bank = 0; S.bankResetAt = now(); save();
}
function rollover() {
  bankReset();
  const ws = weekStart(); if (S.week === ws) return;
  const prev = S.week; S.week = ws;
  if (prev) {
    const used = usedSince(prev, ws), c = S.contract;
    if (c) {
      const over = used - c.limit;
      if (c.nextBase) { c.base = c.nextBase; delete c.nextBase; }
      if (over > 0) { c.limit = Math.max(30, c.base - over); S.strict = Math.min(5, S.strict + 1); c.note = `Broke last week's contract by ${fmtM(over)}. Limit cut to ${fmtM(c.limit)}, AI stricter (${S.strict}/5).`; }
      else { c.limit = c.base; S.strict = Math.max(1, S.strict - 1); c.note = `Kept last week's contract (${fmtM(used)}). AI eased up (${S.strict}/5).`; }
    }
    if (S.settings.weeklyReport && S.settings.apiKey) setTimeout(() => weeklyReport(prev, ws), 500);
  }
  save();
}

// ================= Gemini =================
// Two free models: Flash-Lite (high daily limit) for chat/plans, Flash (sharper, low daily limit) for photo checks.
// If one hits its limit, the other takes over and the tired one rests for a while.
const aiRest = {};
async function gem(input, sys, schema, vision = false, retried = false) {
  const { apiKey, model, vision: vm } = S.settings;
  if (!apiKey) throw Error('Add your free Gemini API key in Settings first.');
  const contents = input[0]?.role ? input : [{ role: 'user', parts: input }];
  const body = JSON.stringify({ systemInstruction: { parts: [{ text: sys }] }, contents, generationConfig: { responseMimeType: 'application/json', responseSchema: schema, temperature: 0.8 } });
  const order = [...new Set(vision ? [vm, model] : [model, vm])].filter(Boolean);
  const live = order.filter(m => !(aiRest[m] > now())), list = live.length ? live : order;
  let r, j, limited = false;
  for (const m of list) {
    for (let i = 0; i < 2; i++) {
      try { r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent?key=${encodeURIComponent(apiKey)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body }); }
      catch { throw Error('No internet connection.'); }
      j = await r.json().catch(() => ({}));
      if (r.ok || (r.status !== 429 && r.status < 500)) break;
      if (r.status === 429 && /per.?day|daily|PerDay/i.test(JSON.stringify(j))) break; // daily cap: don't wait, switch
      await sleep(1500 * (i + 1));
    }
    if (r.ok) break;
    if (r.status === 429) { limited = true; aiRest[m] = now() + (/per.?day|daily|PerDay/i.test(JSON.stringify(j)) ? 3 * HOUR : 2 * MIN); continue; }
    if (r.status === 404 || r.status >= 500 || /no longer available|not found|not supported|deprecated/i.test(j.error?.message || '')) continue; // model gone or down: try the other
    break;
  }
  if (!r.ok && limited) throw Error('AI free limit hit on both models. Try again in a bit.');
  // Google retired a model: find the newest ones this key can use, then try once more.
  if (!r.ok && !retried && (r.status === 404 || /no longer available|not found|not supported|deprecated/i.test(j.error?.message || '')) && await pickModels()) return gem(input, sys, schema, vision, true);
  if (!r.ok) throw Error(j.error?.message || 'AI error ' + r.status);
  const t = (j.candidates?.[0]?.content?.parts || []).filter(p => !p.thought).map(p => p.text || '').join('').replace(/^\s*```(json)?|```\s*$/g, '');
  try { return JSON.parse(t); } catch { throw Error('AI gave a weird answer. Try again.'); }
}
const imgPart = d => ({ inline_data: { mime_type: 'image/jpeg', data: d.split(',')[1] } });

async function pickModels() {
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?pageSize=200&key=${encodeURIComponent(S.settings.apiKey)}`);
  const j = await r.json().catch(() => ({})); if (!r.ok) throw Error(j.error?.message || 'Key check failed ' + r.status);
  const names = (j.models || []).filter(m => m.supportedGenerationMethods?.includes('generateContent')).map(m => m.name.replace('models/', ''));
  const ver = n => parseFloat(n.match(/gemini-([\d.]+)/)?.[1] || 0);
  const top = re => names.filter(n => re.test(n)).sort((a, b) => ver(b) - ver(a))[0];
  const lite = top(/^gemini-[\d.]+-flash-lite$/) || names.find(n => n === 'gemini-flash-lite-latest'), flash = top(/^gemini-[\d.]+-flash$/) || names.find(n => n === 'gemini-flash-latest');
  const before = S.settings.model + S.settings.vision;
  if (lite) S.settings.model = lite; if (flash) S.settings.vision = flash; if (!lite && flash) S.settings.model = flash; save();
  return S.settings.model + S.settings.vision !== before;
}
async function testKey() {
  try { await pickModels(); toast(`Key works · chat: ${S.settings.model}`, 4); if ($('#modal').hidden) render(); }
  catch (e) { toast(e.message, 5, 'bad'); }
}

function ctx() {
  const ev = (S.cal?.events || []).filter(e => { const t = new Date(e.start).getTime(); return t > now() - 6 * HOUR && t < now() + 2 * DAY; });
  const rated = S.sessions.filter(s => s.regret === 'worth' || s.regret === 'regret');
  const today = S.attempts.filter(a => a.t >= startOfDay());
  const doneToday = S.log.filter(l => l.t >= startOfDay());
  const fq = S.focusLog.filter(f => f.t >= now() - 7 * DAY);
  return [
    `Now: ${new Date().toLocaleString()}`,
    S.profile.name ? `User's name: ${S.profile.name}` : '',
    `Goals: ${S.goals.join('; ') || 'none set'}`,
    `Strictness: ${S.strict}/5 (5 = very hard to convince)`,
    `Earned time bank: ${S.bank}m (resets at ${time(nextBankReset())}). Free allowance left today: ${freeLeft()}m. This week used: ${weekUsed()}m${S.contract ? ` of ${S.contract.limit}m contract limit` : ''}.`,
    minsToLock() < 600 ? `Next scheduled lock starts in ${minsToLock()}m.` : '',
    `MAX YOU MAY GRANT NOW: ${maxGrant()} minutes.`,
    S.contract ? `Weekly contract promise: "${S.contract.promise}"` : '',
    `Tasks still open today: ${todayTasks().map(t => t.title).join('; ') || 'none'}`,
    `Proven done today: ${doneToday.map(l => l.title).join('; ') || 'nothing yet'}`,
    `Calendar soon: ${ev.map(e => `${e.title} @ ${time(e.start)}`).join('; ') || 'nothing / not connected'}`,
    `Streak: ${streak()} days in a row with a proven task.`,
    `Focus sessions this week: ${fq.filter(f => f.done).length} finished, ${fq.filter(f => !f.done).length} quit.`,
    `Recent sessions: ${S.sessions.slice(-8).map(s => `${s.app} ${s.min}m (${time(s.start)})${s.regret ? ' → ' + s.regret : ''}`).join('; ') || 'none'}`,
    `They regretted ${rated.filter(s => s.regret === 'regret').length} of ${rated.length} rated past sessions.`,
    `Unlock attempts today: ${today.length} (resisted ${today.filter(a => a.resisted).length})`,
    `Excuses they've used before: ${S.excuses.slice(-8).map(e => `"${e.text}" (${time(e.t)})`).join('; ') || 'none'}`,
    `Messages their past self wrote for moments like this: ${S.future.join(' | ') || 'none'}`,
  ].filter(Boolean).join('\n');
}

// ================= photos =================
function takePhoto(max = 1024) {
  return new Promise((res, rej) => {
    const i = $('#cam'); i.value = '';
    i.onchange = async () => {
      const f = i.files[0]; if (!f) return rej(Error('No photo taken'));
      if (now() - f.lastModified > 3 * MIN) return rej(Error('Photo must be taken live with the camera, not from your library.'));
      try { res(await shrink(f, max)); } catch { rej(Error('Could not read photo')); }
    };
    i.click();
  });
}
function shrink(f, max) {
  return new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height)), c = document.createElement('canvas');
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(img.src);
      res(c.toDataURL('image/jpeg', 0.7));
    };
    img.onerror = rej; img.src = URL.createObjectURL(f);
  });
}
function verify(task, after, before, cat) {
  const sys = `You verify photo proof for a strict productivity app. Strictness ${S.strict}/5. Be skeptical: fail photos that don't clearly show the task done, photos of screens or of other photos, stock-looking images, or unrelated scenes. ${before ? 'You get a BEFORE and an AFTER photo: they must show the same place and a clear, real improvement.' : ''}
If it passes, award screen-time minutes by real effort: tiny 5, small 10, medium 15-20, big (full workout, 1h homework, deep clean) 30-45, max 60. feedback: one short, specific sentence in a ${PERSONAS[pickPersona()][3] || 'coach'} voice.`;
  const parts = [{ text: `Task: ${task}${cat ? ` (category: ${CATS[cat]?.[1]})` : ''}` }];
  if (before) parts.push({ text: 'BEFORE photo:' }, imgPart(before), { text: 'AFTER photo:' });
  parts.push(imgPart(after));
  return gem(parts, sys, { type: 'OBJECT', properties: { pass: { type: 'BOOLEAN' }, feedback: { type: 'STRING' }, minutes: { type: 'INTEGER' } }, required: ['pass', 'feedback', 'minutes'] }, true);
}

// ================= gate (AI gatekeeper) =================
const QUICK = ["I finished my work", "I'm just bored", "I need to reply to someone", "Just 5 minutes", "I'm stressed", "It's for school"];
function startGate(app) {
  clearInterval(cdTimer); closeModal();
  app = String(app || 'your phone').trim().slice(0, 40) || 'your phone';
  G = { app, t0: now(), p: pickPersona(), msgs: [{ role: 'user', text: `(I just tried to open ${app}. Start the conversation.)`, hidden: true }], phase: 'wait', card: null, busy: false, left: S.settings.delay,
    fm: S.future.length ? S.future[Math.floor(Math.random() * S.future.length)] : '' };
  S.attempts.push({ app, t: now() }); save(); tab = 'gate';
  if (lockInfo()) { G.phase = 'locked'; return render(); }
  if (G.left <= 0) { G.phase = 'chat'; render(); return aiTurn(); }
  render(); Sfx.padStart();
  cdTimer = setInterval(() => {
    if (!G) return clearInterval(cdTimer);
    G.left--; const el = $('#cd'); if (el) roll(el, String(G.left)); if (G.left > 0 && G.left <= 3) Sfx.play('tick', (3 - G.left) / 3); const bt = $('#bt'); if (bt) bt.textContent = Math.floor((now() - G.t0) / 4000) % 2 ? 'Breathe out…' : 'Breathe in…';
    if (G.left <= 0) { clearInterval(cdTimer); Sfx.padStop(); G.phase = 'chat'; render(); aiTurn(); }
  }, 1000);
}
async function aiTurn() {
  if (!G) return;
  const g = G; g.busy = true; render();
  const sys = `You are the gatekeeper of the user's personal screen-time blocker app "Cooped". They want to open ${g.app}. Personality: ${PERSONAS[g.p][3]}. Stay in character.
Your job: talk them out of it when it's a bad idea, and grant time only when it's genuinely reasonable (work done, a real earned break, a legit need like replying to someone). Check their mood: bored, stressed, procrastinating, avoiding a task? Name it kindly and suggest a specific better alternative. Use their goals, open tasks, calendar, past regrets, past excuses (call out repeats!) and past-self messages against weak excuses. Don't cave to repeated begging. Strictness ${S.strict}/5.
Rules: never grant more than the MAX below. If MAX is 0 you can't grant; instead you may offer a "challenge": a quick real-world task, rewarding 5-20 minutes. Exercise or anything with movement (pushups, squats, jumping jacks, plank) MUST use proof "video" with an exact reps count (or seconds for a plank) that takes under 30 seconds (e.g. 15 pushups). Things that can be shown in one picture (cleared desk, a page of handwritten notes, made bed) use proof "photo". Prefer short grants (5-20m) unless clearly earned. Reply in 1-3 short sentences.
EARNED TIME RULE (overrides everything above): the earned time bank (${S.bank}m) belongs to the user, they already proved the work. If they ask to use earned/banked time, you MUST reply with action "grant" and minutes = the amount they ask for (or all of it if they don't say), capped at the earned bank and MAX. One short comment is fine, but never refuse, bargain or demand a challenge for earned minutes. Only free-allowance minutes need convincing.
action: "talk" = keep chatting, "grant" = give minutes now, "deny" = firm no, "challenge" = offer the task with reward minutes.

USER DATA:
${ctx()}`;
  try {
    const contents = g.msgs.filter(m => !m.err).map(m => ({ role: m.role, parts: [{ text: m.text }] }));
    const r = await gem(contents, sys, { type: 'OBJECT', properties: { reply: { type: 'STRING' }, action: { type: 'STRING', enum: ['talk', 'grant', 'deny', 'challenge'] }, minutes: { type: 'INTEGER' }, challenge: { type: 'STRING' }, proof: { type: 'STRING', enum: ['photo', 'video'] }, reps: { type: 'INTEGER' } }, required: ['reply', 'action'] });
    g.msgs.push({ role: 'model', text: r.reply }); if (r.action === 'deny') { g.shake = true; Veins.hurt(); Sfx.play('deny'); } else Sfx.play('receive');
    const mx = maxGrant(), last = [...g.msgs].reverse().find(m => m.role === 'user' && !m.hidden)?.text || '';
    if (r.action !== 'grant' && spendable() > 0 && /earn|bank|saved|my (time|minutes)|proved|i worked|i did (it|my)/i.test(last)) { const ask = +(last.match(/(\d+)\s*(m|min)/i)?.[1] || 0); r.action = 'grant'; r.minutes = Math.min(ask || spendable(), spendable()); }
    g.card = r.action === 'grant' && mx > 0 ? { type: 'grant', min: Math.max(1, Math.min(r.minutes || 5, mx)) }
      : r.action === 'challenge' && r.challenge ? { type: 'challenge', text: r.challenge, proof: r.proof === 'video' || isMove(r.challenge) ? 'video' : 'photo', reps: r.reps || parseReps(r.challenge), min: Math.max(1, Math.min(r.minutes || 10, 30)) } : null;
  } catch (e) { g.msgs.push({ role: 'model', text: '' + e.message, err: true }); }
  g.busy = false; if (G === g && tab === 'gate') render();
}
function gateSend(text) {
  const t = (text ?? $('#gin')?.value ?? '').trim(); if (!t || !G || G.busy) return;
  G.msgs.push({ role: 'user', text: t }); G.card = null; Sfx.play('send');
  S.excuses.push({ t: now(), app: G.app, text: t.slice(0, 200) }); S.excuses = S.excuses.slice(-30); save();
  aiTurn();
}
// ---------- spend earned time (no AI arguing: you already proved the work) ----------
const spendable = () => lockInfo() ? 0 : Math.max(0, Math.min(S.bank, weekLeft(), minsToLock()));
function spendCard() {
  const max = spendable(), opts = [5, 10, 15].filter(m => m < max).concat(max);
  if (!pick.s || pick.s > max) pick.s = Math.min(10, max);
  return `<div class="offer spend"><p class="eyebrow acc">Earned time · resets at ${time(nextBankReset())}</p><h2 class="num">${max} min ready</h2>
    <div class="chips seg">${opts.map(m => `<button class="chip${m === pick.s ? ' on' : ''}" onclick="pickSpend(${m},this)">${m === max && max > 15 ? 'All' : m + 'm'}</button>`).join('')}</div>
    ${holdBtn(`Hold to unlock ${pick.s} min`, () => spendEarned(pick.s), 1000, 'tint')}</div>`;
}
function pickSpend(m, el) { pick.s = m; el.parentNode.querySelectorAll('.chip').forEach(c => c.classList.toggle('on', c === el)); const l = el.closest('.offer').querySelector('.hold .lbl'); if (l) l.textContent = `Hold to unlock ${m} min`; }
function spendEarned(m) {
  m = Math.min(m, spendable()); if (!G || m <= 0) return;
  S.bank -= m; S.sessions.push({ app: G.app, min: m, start: now(), regret: null, earned: true });
  const a = S.attempts.at(-1); if (a) a.granted = m;
  save(); Sfx.play('unlock'); haptic('success'); Veins.surge(); $('.offer.spend')?.classList.add('releasing');
  G = null; setTimeout(() => { tab = 'home'; render(); runUnlock(m); }, reduced() ? 0 : 620);
}
function acceptGrant() {
  const m = Math.min(G.card.min, maxGrant()); if (m <= 0) return toast('No time available', 2.5, 'bad');
  spend(m); S.sessions.push({ app: G.app, min: m, start: now(), regret: null });
  const a = S.attempts.at(-1); if (a) a.granted = m;
  save(); Sfx.play('unlock'); haptic('success'); Veins.surge(); $('.offer')?.classList.add('releasing');
  G = null; setTimeout(() => { tab = 'home'; render(); runUnlock(m); }, reduced() ? 0 : 620);
}
async function doChallenge() {
  const g = G, c = g?.card; if (!c) return;
  let img, v;
  if (c.proof === 'video') { const res = await videoProof(c.text, c.reps, doChallenge); if (!res) return; ({ v, img } = res); }
  else { try { img = await takePhoto(); } catch (e) { return toast(e.message, 5, 'bad'); } v = await scanCheck(img, null, c.text, () => verify(c.text, img), doChallenge); }
  if (!v) { g.msgs.push({ role: 'user', text: '(My challenge proof was rejected.)' }); return; }
  S.bank += c.min; S.log.push({ title: c.text, cat: 'challenge', reward: c.min, t: now() }); save();
  g.msgs.push({ role: 'user', text: `(Challenge done with ${c.proof === 'video' ? 'video' : 'photo'} proof: "${c.text}". +${c.min} min added to my bank.)` }); g.card = null;
  rewardSheet(img, c.min, v.feedback, 0, `<button class="mag wide" onclick="closeModal();aiTurn()">Back to the chat</button>`);
  if (G === g) render();
}
function cancelGate() {
  clearInterval(cdTimer); Sfx.padStop();
  if (G) { const a = S.attempts.at(-1); if (a && !a.granted) a.resisted = true; save(); }
  const wasLocked = G?.phase === 'locked'; if (!wasLocked && G) { Veins.reward(); Sfx.play('reward'); haptic('reward'); }
  G = null; tab = 'home'; render();
  if (!wasLocked) { const n = S.attempts.filter(x => x.t >= startOfDay() && x.resisted).length; moment('check', 'Urge resisted', n > 1 ? `${n} resisted today. That's the move.` : 'That\'s the move.'); }
}
function useModal() {
  const recent = [...new Set(S.attempts.slice().reverse().map(a => a.app))].filter(a => a !== 'your phone').slice(0, 6);
  modal(`<h3>What do you want to open?</h3><div class="chips">${(recent.length ? recent : ['TikTok', 'Instagram', 'YouTube', 'Snapchat']).map(a => `<button class="chip plain" onclick="startGate(${arg(a)})">${esc(a)}</button>`).join('')}</div>
    <div class="row"><input id="ua" placeholder="Other app"><button class="ghost" onclick="startGate($('#ua').value)">Ask</button></div>
    <button class="mag wide" onclick="closeModal();toast('Good call.')">Never mind</button>`);
}

// ================= tasks =================
function addTask(title, due, cat) {
  title = (title ?? $('#tt').value).trim();
  if (!title) { const g = $('#tt')?.closest('.group'); g?.classList.remove('nudge'); void g?.offsetWidth; g?.classList.add('nudge'); haptic('warn'); return toast('Type a task first', 2, 'bad'); }
  S.tasks.push({ id: uid(), title, cat: cat || $('#tcats .on')?.dataset.v || 'other', repeat: $('#trep .on')?.dataset.v || 'none', due: due ?? $('#td')?.value ?? '', ba: !!$('#tb')?.checked, proof: $('#tproof .on')?.dataset.v || 'photo', before: null, done: false });
  { const nt = S.tasks.at(-1); if (nt.proof === 'photo' && DIGITAL.test(title)) { nt.proof = 'screen'; setTimeout(() => toast('Digital work: using screen proof', 3, 'ok'), 900); } }
  FX.newTask = S.tasks.at(-1).id; save(); render(); Sfx.play('success'); haptic('success'); toast('Task added', 2, 'ok');
}
async function takeBefore(id) {
  const t = S.tasks.find(x => x.id === id);
  try { t.before = await takePhoto(640); save(); render(); Sfx.play('success'); toast('Before photo saved. Now go do it.', 3, 'ok'); } catch (e) { toast(e.message, 5, 'bad'); }
}
const MILESTONES = [3, 7, 14, 21, 30, 50, 75, 100, 150, 200, 365];
async function proveTask(id) {
  const t = S.tasks.find(x => x.id === id); if (!t) return;
  let img, v;
  if (t.proof === 'video' || t.proof === 'screen') { const res = await (t.proof === 'video' ? videoProof(t.title, parseReps(t.title), () => proveTask(id)) : screenProof(t.title, () => proveTask(id))); if (!res) return; ({ v, img } = res); }
  else { try { img = await takePhoto(); } catch (e) { return toast(e.message, 5, 'bad'); } v = await scanCheck(img, t.before, t.title, () => verify(t.title, img, t.before, t.cat), () => proveTask(id), null, `<button class="tint wide" onclick="closeModal(true);useScreen('${id}')">${ic('screen')}It's digital work: use screen proof</button>`); }
  if (!v) return;
  const m = Math.max(1, Math.min(60, v.minutes || 10)), st0 = streak();
  if (t.repeat === 'none') t.done = true; else t.doneDay = dayKey();
  t.doneAt = now(); t.reward = m; t.before = null;
  S.bank += m; S.log.push({ title: t.title, cat: t.cat, reward: m, t: now() }); save();
  const st = streak(), mile = st > st0 && MILESTONES.includes(st) ? st : 0, a = active();
  rewardSheet(img, m, v.feedback, mile, a && !lockInfo()
    ? `<p class="center dim small">Your ${esc(a.app)} session has ${remaining(a)}m left.</p><button class="mag wide" onclick="closeModal()">Save to bank</button><button class="tint wide" onclick="extend(${m})">Add ${m}m to session now</button>`
    : `<button class="mag wide" onclick="closeModal()">Nice</button>`);
  collapseRow(id).then(render);
}
// ---------- video proof ----------
const MOVES = ['Hold up 1 finger', 'Hold up 2 fingers', 'Hold up 3 fingers', 'Hold up 4 fingers', 'Show an open palm', 'Give a thumbs up', 'Make a peace sign', 'Touch your nose', 'Put a hand on your head', 'Wave at the camera', 'Touch both shoulders'];
const isMove = t => /push.?up|squat|sit.?up|jumping jack|burpee|lunge|pull.?up|plank|crunch|jump|rep|workout|exercise/i.test(t || '');
const parseReps = t => +((t || '').match(/(\d+)\s*(?:x\s*)?(?:push|squat|sit|jump|burpee|lunge|pull|crunch|rep|second|sec)/i)?.[1] || 0);
function takeVideo() {
  return new Promise((res, rej) => {
    const i = $('#vcam'); i.value = '';
    i.onchange = () => {
      const f = i.files[0]; if (!f) return rej(Error('No video recorded'));
      if (now() - f.lastModified > 4 * MIN) return rej(Error('Video must be recorded live right now, not picked from your library.'));
      res(f);
    };
    i.click();
  });
}
const seekTo = (v, t) => new Promise(r => { let done = false; const fin = () => { if (done) return; done = true; v.removeEventListener('seeked', fin); r(); }; v.addEventListener('seeked', fin); v.currentTime = t; setTimeout(fin, 2000); });
// Pulls ~2 frames per second (max 40) out of the clip, small enough to send to the AI in one request.
// Up to 3 minutes: 2 frames/sec for the first 30s (rep detail), then 1 frame/sec. Max ~210 small frames, still one AI request.
const VMAX = 180;
function videoFrames(file, onProg) {
  return new Promise((res, rej) => {
    const v = document.createElement('video'), url = URL.createObjectURL(file);
    v.muted = true; v.playsInline = true; v.setAttribute('playsinline', ''); v.preload = 'auto'; v.src = url;
    const quit = setTimeout(() => rej(Error('Could not read that video. Try a shorter one.')), 150000);
    v.onerror = () => { clearTimeout(quit); rej(Error('Could not read that video')); };
    v.onloadeddata = async () => {
      try {
        await v.play().catch(() => {}); v.pause();
        const d = v.duration; if (!isFinite(d) || d < 2.5) throw Error('Too short. Record at least 3 seconds.');
        const len = Math.min(d, VMAX), times = [];
        if (len <= 30) { const n = Math.max(8, Math.round(len * 2)); for (let i = 0; i < n; i++) times.push((i + .5) * len / n); }
        else { for (let t = .25; t < 30; t += .5) times.push(t); for (let t = 30.5; t < len; t += 1) times.push(t); }
        const k = Math.min(1, (times.length > 60 ? 384 : 480) / Math.max(v.videoWidth || 480, v.videoHeight || 480)), c = document.createElement('canvas');
        c.width = Math.round((v.videoWidth || 480) * k); c.height = Math.round((v.videoHeight || 640) * k);
        const ctx = c.getContext('2d'), out = [];
        for (let i = 0; i < times.length; i++) { await seekTo(v, Math.min(d - .05, times[i])); ctx.drawImage(v, 0, 0, c.width, c.height); out.push(c.toDataURL('image/jpeg', times.length > 60 ? .55 : .6)); onProg?.(i + 1, times.length); }
        clearTimeout(quit); URL.revokeObjectURL(url); res({ frames: out, times, dur: d, used: len, fps: times.length / len });
      } catch (e) { clearTimeout(quit); rej(e); }
    };
  });
}
function verifyVideo(task, fr, move, reps) {
  const sys = `You verify VIDEO proof for a strict productivity app. Strictness ${S.strict}/5. You get ${fr.frames.length} frames from a ${Math.round(fr.dur)}-second video recorded live, in time order${fr.used > 30 ? ' (2 per second for the first 30 seconds, then 1 per second' + (fr.dur > fr.used ? `, only the first ${fr.used} seconds were sent` : '') + ')' : ` (about ${fr.fps.toFixed(1)} per second)`}. Each frame is labeled with its timestamp.
Anti-cheat check move: "${move}". It must clearly appear on camera (usually near the start). If you cannot see it, FAIL and say so.
Fail if it looks like a recording of a screen, stock footage, a different person swapped in, or the task isn't actually happening.
${reps ? `They must complete ${reps} reps (or ${reps} seconds for holds).` : 'They must clearly do the task.'} Count complete reps conservatively by watching the body go through the full range of motion across frames; partial reps don't count. If frames are too sparse to be sure, count only reps you can see.
pass = check move seen AND ${reps ? 'count >= required' : 'task clearly done'}. reps = your count (0 if not countable). minutes = effort-based screen time (5-30). feedback: one short sentence in a ${PERSONAS[pickPersona()][3] || 'coach'} voice that states the count you saw.`;
  const parts = [{ text: `Task: ${task}` }];
  fr.frames.forEach((f, i) => parts.push({ text: `Frame ${i + 1} (t=${fr.times[i].toFixed(1)}s)` }, imgPart(f)));
  return gem(parts, sys, { type: 'OBJECT', properties: { pass: { type: 'BOOLEAN' }, checkSeen: { type: 'BOOLEAN' }, reps: { type: 'INTEGER' }, feedback: { type: 'STRING' }, minutes: { type: 'INTEGER' } }, required: ['pass', 'checkSeen', 'reps', 'feedback', 'minutes'] }, true);
}
// Shows the random check move, records a live clip, then runs the scan. Resolves { v, img } on a pass, null otherwise.
function videoProof(title, reps, retry) {
  const move = MOVES[Math.floor(Math.random() * MOVES.length)];
  return new Promise(resolve => {
    window._rec = async () => {
      let f; try { f = await takeVideo(); } catch (e) { return toast(e.message, 5, 'bad'); }
      modal(`<div class="center"><div class="badge">${ic('video')}</div><h3>Reading your video…</h3><p class="dim small" id="vprog">Pulling out frames for the AI</p><div class="bar"><i id="vbar" style="width:0%"></i></div></div>`, { lock: true });
      let fr; try { fr = await videoFrames(f, (i, n) => { const b = $('#vbar'), t = $('#vprog'); if (b) b.style.width = (i / n * 100) + '%'; if (t) t.textContent = `Frame ${i} of ${n}`; }); } catch (e) { closeModal(); toast(e.message, 5, 'bad'); return resolve(null); }
      const v = await scanCheck(fr.frames[0], null, title, () => verifyVideo(title, fr, move, reps), retry, fr.frames);
      resolve(v ? { v, img: fr.frames[Math.floor(fr.frames.length / 2)] } : null);
    };
    modal(`<div class="center"><div class="badge">${ic('video')}</div><h3>Video proof</h3><p class="dim">${esc(title)}</p></div>
      <div class="movecard"><span class="eyebrow">Your check move</span><b>${move}</b><span class="meta">Do this to the camera first. It changes every time, so old videos don't work.</span></div>
      <ol class="steps"><li>Prop your phone up so your whole body is in frame.</li><li>Start recording and do the check move.</li><li>Do ${reps ? `<b>${reps}</b> clean reps` : 'the task'}. Up to 3 minutes. For longer sets keep a steady pace so every rep shows.</li></ol>
      <button class="mag wide" onclick="_rec()">${ic('video')}Record video</button><button class="ghost wide" onclick="closeModal()">Cancel</button>`);
    Sfx.play('success');
  });
}
// ---------- screen proof (digital work) ----------
const DIGITAL = /digital|online|essay|google doc|\bdocs?\b|slides|canvas|assignment|coding|\bcode\b|typing|email|spreadsheet|quizlet|khan|\bpdf\b|website|program|computer|laptop/i;
const newCode = () => Array.from({ length: 4 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[Math.random() * 32 | 0]).join('');
function useScreen(id) { const t = S.tasks.find(x => x.id === id); if (!t) return; t.proof = 'screen'; save(); render(); proveTask(id); }
function verifyScreen(task, img, code) {
  const sys = `You verify proof of DIGITAL work for a strict productivity app. Strictness ${S.strict}/5. The user photographed their computer, tablet or laptop screen with their phone. A photo of a screen is EXPECTED here, do not fail it for that.
Anti-cheat code: "${code}". It must be visibly typed somewhere on the screen (document, search bar, notes app, sticky note). If you cannot read it, FAIL and say the code is missing. Accept small misreads of similar characters.
The screen must show real, substantial work that matches the task (for example the actual essay text, filled-in answers, finished slides). Fail if it is blank, a title page only, unrelated, or clearly someone else's finished example.
minutes = effort-based screen time: small 10, medium 15-20, big (1h of homework, full essay) 30-45, max 60. feedback: one short, specific sentence in a ${PERSONAS[pickPersona()][3] || 'coach'} voice about what you saw.`;
  return gem([{ text: `Task: ${task}` }, imgPart(img)], sys, { type: 'OBJECT', properties: { pass: { type: 'BOOLEAN' }, codeSeen: { type: 'BOOLEAN' }, feedback: { type: 'STRING' }, minutes: { type: 'INTEGER' } }, required: ['pass', 'codeSeen', 'feedback', 'minutes'] }, true);
}
// Shows a fresh code, then the user photographs their screen with the work + code. Resolves { v, img } on a pass.
function screenProof(title, retry) {
  const code = newCode();
  return new Promise(resolve => {
    window._snap = async () => {
      let img; try { img = await takePhoto(1400); } catch (e) { return toast(e.message, 5, 'bad'); }
      const v = await scanCheck(img, null, title, () => verifyScreen(title, img, code), retry);
      resolve(v ? { v, img } : null);
    };
    modal(`<div class="center"><div class="badge">${ic('screen')}</div><h3>Screen proof</h3><p class="dim">${esc(title)}</p></div>
      <div class="movecard"><span class="eyebrow">Type this code on your computer</span><b class="num code">${code}</b><span class="meta">It changes every time, so old screenshots don't work.</span></div>
      <ol class="steps"><li>Type <b>${code}</b> at the end of your work, in the search bar, or in a notes app.</li><li>Get your finished work and the code on screen together.</li><li>Take a clear photo of the screen with your phone.</li></ol>
      <button class="mag wide" onclick="_snap()">${ic('camera')}Take photo of screen</button><button class="ghost wide" onclick="closeModal()">Cancel</button>`);
    Sfx.play('success');
  });
}
// Shows the photo with a scanning beam while the AI checks it. Returns the verdict on a pass, or null after showing why it failed.
async function scanCheck(img, before, title, check, retry, strip, alt = '') {
  modal(`<div class="scan"><div class="shot${before ? ' two' : ''}">${before ? `<figure><img src="${before}" alt=""><figcaption>Before</figcaption></figure>` : ''}<figure class="cur"><img src="${img}" alt=""><i class="line"></i><i class="cnr"></i>${before ? '<figcaption>After</figcaption>' : strip ? `<figcaption>${strip.length} frames</figcaption>` : ''}</figure></div>
    ${strip ? `<div class="strip">${[0, .2, .4, .6, .8, .99].map(k => `<img src="${strip[Math.floor(k * (strip.length - 1))]}" alt="">`).join('')}</div>` : ''}
    <p class="eyebrow center"><span class="shimmer">${strip ? 'Watching your video' : 'Checking your proof'}</span></p><p class="center dim small">${esc(title)}</p></div>`, { lock: true });
  haptic('tap'); const beep = setInterval(() => Sfx.play('scan'), 420);
  let v = null, err = null;
  try { [v] = await Promise.all([check(), sleep(reduced() ? 300 : 1600)]); } catch (e) { err = e; }
  clearInterval(beep);
  if (v?.pass) return v;
  window._retry = retry; Veins.hurt(); Sfx.play('hurt'); haptic('error');
  modal(`<div class="scan fail"><div class="shot"><figure class="cur"><img src="${img}" alt=""><span class="stamp bad">${ic('x')}</span></figure></div></div>
    <div class="center"><h3>${err ? 'Couldn’t check that' : 'Not quite'}</h3><p class="dim">${esc(err ? err.message : v?.feedback || 'The AI could not confirm it.')}</p></div>
    <button class="mag wide" onclick="closeModal(true);_retry()">${ic(strip ? 'video' : 'camera')}${strip ? 'Record again' : 'Retake photo'}</button>${alt}<button class="ghost wide" onclick="closeModal()">Cancel</button>`);
  return null;
}
function rewardSheet(img, m, feedback, mile, actions) {
  Veins.reward(); Sfx.play(mile ? 'big' : 'reward'); haptic('reward');
  modal(`${img ? `<div class="scan pass"><div class="shot"><figure class="cur"><img src="${img}" alt=""><span class="stamp">${ic('check')}</span></figure></div></div>` : ''}
    <div class="center"><h2 class="rewnum num">+<span data-count="${m}">${m}</span> minutes</h2><p>${esc(feedback)}</p>
    ${mile ? `<div class="mile">${ic('flame')}<b class="num">${mile}-day streak</b><span>Keep the fire going.</span></div>` : `<p class="dim small">Streak: ${streak()} day${streak() === 1 ? '' : 's'}</p>`}</div>${actions}`);
  const c = $('#modal .rewnum [data-count]'); if (c) countUp(c, 0, m, 800);
}
function extend(m) {
  closeModal(); const a = active(); if (!a) return;
  m = Math.min(m, S.bank, weekLeft(), minsToLock()); if (m <= 0) return toast('Limit reached', 2.5, 'bad');
  S.bank -= m; a.min += m; save(); render(); Sfx.play('unlock'); runUnlock(remaining(a));
}
// In-app confirm sheet (replaces the browser's confirm box).
function ask(title, body, ok, cls = 'danger') {
  return new Promise(res => {
    window._ask = v => { closeModal(); res(v); };
    modal(`<h3>${title}</h3>${body ? `<p class="dim">${body}</p>` : ''}<button class="${cls} wide" onclick="_ask(true)">${ok}</button><button class="ghost wide" onclick="_ask(false)">Cancel</button>`);
  });
}
async function delTask(id) {
  if (!await ask('Delete this task?', esc(S.tasks.find(t => t.id === id)?.title || ''), 'Delete')) return;
  await collapseRow(id); S.tasks = S.tasks.filter(t => t.id !== id); save(); render();
}
// ================= focus / nuclear / schedules =================
const pick = {};
function pickSeg(k, v, el) {
  pick[k] = v; el.parentNode.querySelectorAll('.chip').forEach(c => c.classList.toggle('on', c === el));
  const l = el.closest('.box')?.querySelector('.hold .lbl');
  if (l) l.textContent = k === 'n' ? `Hold to lock for ${v} hour${v > 1 ? 's' : ''}` : `Hold to start ${v} min focus`;
  if (k === 'n' && $('#nt')) $('#nt').value = '';
}
function focusModal() {
  if (lockInfo()?.kind === 'focus') return toast('Already focusing');
  pick.f = 45;
  modal(`<div class="center"><div class="badge">${ic('target')}</div><h3>Focus session</h3><p class="dim small">Your phone stays locked. Finish to earn 1 bonus minute per 5 minutes focused. Quitting earns nothing and the AI will remember.</p></div>
    <label>What are you working on?</label><select id="ftask"><option value="">Just deep work</option>${todayTasks().map(t => `<option>${esc(t.title)}</option>`).join('')}</select>
    <label>How long?</label><div class="chips seg">${[25, 45, 60, 90].map(m => `<button class="chip${m === 45 ? ' on' : ''}" onclick="pickSeg('f',${m},this)">${m} min</button>`).join('')}</div>
    ${holdBtn('Hold to start 45 min focus', () => startFocus(pick.f), 900)}
    <button class="ghost wide" onclick="closeModal()">Cancel</button>`);
}
function startFocus(m) {
  const task = $('#ftask')?.value || '';
  S.focus = { start: now(), until: now() + m * MIN, min: m, task }; save();
  Sfx.play('lock'); Veins.reward(); closeModal(); render(); moment('target', 'Focus mode on', `${m} minutes. Your phone is locked.`, 'lockb'); endActive();
}
function giveUpFocus() {
  const f = S.focus; if (!f) return;
  modal(`<div class="center"><div class="badge">${ic('target')}</div><h3>Quit focus?</h3><p class="dim">${Math.max(1, Math.ceil((f.until - now()) / MIN))} minutes left. Quitting earns nothing and the AI will remember.</p></div>
    <button class="mag wide" onclick="closeModal();toast('That’s the spirit.', 2.5, 'ok')">Keep going</button>
    ${holdBtn('Hold to quit', quitFocus, 1500, 'danger')}`);
}
function quitFocus() {
  const f = S.focus; if (!f) return closeModal();
  Veins.hurt(); Sfx.play('hurt'); haptic('error');
  S.focusLog.push({ t: f.start, min: Math.floor((now() - f.start) / MIN), done: false, task: f.task }); S.focus = null; save(); closeModal(); render();
}
function checkFocus() {
  const f = S.focus; if (!f || f.until > now()) return;
  const r = Math.max(1, Math.round(f.min / 5)); S.bank += r;
  S.focusLog.push({ t: f.start, min: f.min, done: true, task: f.task }); S.log.push({ title: `Focus: ${f.task || 'deep work'} (${f.min}m)`, cat: 'focus', reward: r, t: now() }); S.focus = null; save();
  Veins.reward(); Sfx.play('big'); haptic('reward');
  const ft = f.task && S.tasks.find(t => t.title === f.task && isOpen(t));
  modal(`<div class="center"><div class="badge rew">${ic('target')}</div><h2>Focus complete</h2><p>${f.min} min locked in${f.task ? ` on <b>${esc(f.task)}</b>` : ''}.</p><p class="rewnum num">+${r}m earned</p></div>
    ${ft ? `<button class="mag wide" onclick="closeModal(true);proveTask(${arg(ft.id)})">${ic('camera')}Prove “${esc(f.task)}” is done</button>` : ''}
    <button class="${ft ? 'ghost' : 'mag'} wide" onclick="closeModal()">Nice</button>`);
}
function nukeModal() {
  pick.n = 2;
  modal(`<div class="center"><div class="badge lockb">${ic('lock')}</div><h3>Nuclear lock</h3><p class="dim">No unlocks at all. The AI won't even talk to you. <b>Can't be undone.</b></p></div>
    <div class="chips seg">${[1, 2, 3, 4, 6, 8].map(h => `<button class="chip${h === 2 ? ' on' : ''}" onclick="pickSeg('n',${h},this)">${h}h</button>`).join('')}</div>
    <label>Or until a time</label><input id="nt" type="time" onchange="nukeTime(this.value)">
    ${holdBtn('Hold to lock for 2 hours', () => nuke(pick.n), 1300)}
    <button class="ghost wide" onclick="closeModal()">Cancel</button>`);
}
function nukeTime(v) {
  if (!v) return; const [h, m] = v.split(':'); let t = new Date().setHours(h, m, 0, 0); if (t < now()) t += DAY;
  pick.n = (t - now()) / HOUR; document.querySelectorAll('#modal .seg .chip').forEach(c => c.classList.remove('on'));
  const l = $('#modal .hold .lbl'); if (l) l.textContent = `Hold to lock until ${time(t)}`;
}
function heldTheLine(ms) {
  Veins.reward(); Sfx.play('big'); haptic('reward');
  modal(`<div class="center"><div class="badge rew">${ic('unlock')}</div><h2>You held the line</h2><p><b class="num">${fmtM(Math.round(ms / MIN))}</b> fully locked in.</p><p class="dim">That's time you will never regret.</p></div><button class="mag wide" onclick="closeModal()">Nice</button>`);
}
function nuke(h) {
  Sfx.play('lock'); Veins.reward(); closeModal(); if (!(S.nuclearUntil > now())) S.nukeFrom = now(); S.nuclearUntil = Math.max(S.nuclearUntil, now() + h * HOUR); S.nukeDone = false; save(); render(); moment('lock', 'Locked in', `No unlocks until ${time(S.nuclearUntil)}.`, 'lockb'); endActive();
}
function addSched() {
  const label = $('#sl').value.trim() || 'Lock', from = $('#sf').value, to = $('#st').value;
  if (!from || !to || !draftDays.length) return toast('Pick times and days');
  S.schedules.push({ id: uid(), label, from, to, days: [...draftDays], on: true }); save(); render(); toast('Lock schedule added');
}
function schedEdit(id, fn) { if (lockInfo()) { render(); return toast("Can't change locks while locked", 3, 'bad'); } const s = S.schedules.find(x => x.id === id); fn(s); S.schedules = S.schedules.filter(x => !x.del); save(); render(); }
async function delSched(id) { if (lockInfo()) return toast("Can't change locks while locked", 3, 'bad'); if (await ask('Delete this schedule?', '', 'Delete')) schedEdit(id, s => s.del = 1); }
function toggleDay(d) { draftDays = draftDays.includes(d) ? draftDays.filter(x => x !== d) : [...draftDays, d]; render(); }

function timeSheet() {
  const rows = [['Earned bank', S.bank + 'm', `From proven tasks · resets at ${time(nextBankReset())}`], ['Free today', freeLeft() + 'm', `Resets at midnight · ${S.settings.dailyFree}m a day`],
    S.contract ? ['Left this week', fmtM(weekLeft()), 'Your weekly contract'] : null, minsToLock() < 1440 ? ['Until next lock', fmtM(minsToLock()), 'Scheduled lock'] : null].filter(Boolean);
  modal(`<div class="center"><div class="badge">${ic('clock')}</div><h2 class="num">${maxGrant()} minutes</h2><p class="dim">available right now. The AI can grant up to this, never more.</p></div>
    <div class="group">${rows.map(([a, b, c]) => `<div class="item"><span class="main">${a}<span class="meta">${c}</span></span><b class="num">${b}</b></div>`).join('')}</div>
    <p class="foot">Available = earned + free today, capped by your contract and your next lock.</p>
    <button class="mag wide" onclick="closeModal();go('tasks')">${ic('camera')}Earn more: prove a task</button>`);
}
function openNewTask() { if (FX.taskOpen) return; FX.taskOpen = true; $('.newtask')?.classList.add('open'); }
function chipPick(el) {
  el.parentNode.querySelectorAll('.chip').forEach(c => c.classList.toggle('on', c === el));
  if (el.parentNode.id === 'tcats') { const want = el.dataset.v === 'gym' ? 'video' : 'photo'; document.querySelectorAll('#tproof .chip').forEach(c => c.classList.toggle('on', c.dataset.v === want)); }
}
function bestStreak() {
  const days = [...new Set(S.log.filter(l => l.cat !== 'focus').map(l => dayKey(l.t)))].sort(); let best = 0, run = 0, prev = null;
  for (const d of days) { const t = new Date(d + 'T12:00').getTime(); run = prev != null && Math.round((t - prev) / DAY) === 1 ? run + 1 : 1; best = Math.max(best, run); prev = t; }
  return best;
}
function streakSheet() {
  const st = streak(), next = MILESTONES.find(m => m > st) || st + 1, prevM = [...MILESTONES].reverse().find(m => m <= st) || 0;
  const counts = {}; S.log.filter(l => l.cat !== 'focus').forEach(l => { const k = dayKey(l.t); counts[k] = (counts[k] || 0) + 1; });
  const offset = (new Date().getDay() + 6) % 7, cells = [];
  for (let c = 0; c < 35; c++) { const ago = offset + 28 - c; if (ago < 0) { cells.push('<i class="fut"></i>'); continue; } const d = dayKey(dayStartAgo(ago)); cells.push(`<i class="${counts[d] ? 'on' + Math.min(3, counts[d]) : ''}${ago === 0 ? ' today' : ''}" style="--k:${c}"></i>`); }
  modal(`<div class="center"><div class="bigflame ${st ? '' : 'off'}">${ic('flame')}</div><h2 class="num">${st}-day streak</h2><p class="dim">Days in a row with at least one proven task. Best: <b class="num">${bestStreak()}</b></p></div>
    <div class="heat"><span>M</span><span>T</span><span>W</span><span>T</span><span>F</span><span>S</span><span>S</span>${cells.join('')}</div>
    <div class="hrow small"><span class="dim">Next milestone</span><span class="num"><b>${next} days</b> <span class="dim">· ${next - st} to go</span></span></div>
    <div class="bar"><i style="width:${Math.min(100, (st - prevM) / Math.max(1, next - prevM) * 100)}%"></i></div>
    <button class="mag wide" onclick="closeModal();go('tasks')">${ic('camera')}Prove a task today</button>`);
  Sfx.play('success'); haptic('select');
}
// ================= regret, goals, contract, plan, report =================
function regretCheck() {
  if (!$('#modal').hidden || tab === 'gate') return;
  const pend = S.sessions.filter(s => s.regret == null && s.min > 0 && sessEnd(s) < now());
  if (!pend.length) return;
  pend.slice(0, -1).forEach(s => s.regret = 'skipped');
  const s = pend.at(-1), i = S.sessions.indexOf(s);
  modal(`<div class="center"><div class="badge">${ic('clock')}</div><h3>Quick check</h3><p>Was your ${s.min}m on <b>${esc(s.app)}</b> (${time(s.start)}) worth it?</p></div>
    <div class="row"><button class="ghost" style="flex:1" onclick="setRegret(${i},'worth')">Worth it</button><button class="danger" style="flex:1" onclick="setRegret(${i},'regret')">Regret it</button></div>`);
}
function setRegret(i, v) { S.sessions[i].regret = v; if (v === 'regret') { Veins.hurt(); Sfx.play('hurt'); haptic('warn'); } else { Veins.surge(); Sfx.play('success'); haptic('success'); } save(); closeModal(); render(); if (v === 'regret') toast('Noted. The AI will remember that.'); }
function editGoals() {
  modal(`<h3>Goals</h3><p class="dim small">One per line. The AI uses these against your excuses.</p><textarea id="gl" placeholder="Make varsity&#10;Get an A in chem">${esc(S.goals.join('\n'))}</textarea>
    <button class="mag" onclick="S.goals=$('#gl').value.split('\\n').map(x=>x.trim()).filter(Boolean);save();closeModal();render()">Save</button><button class="ghost" onclick="closeModal()">Cancel</button>`);
}
function contractModal() {
  const c = S.contract;
  modal(`<h3>Weekly contract</h3><p class="dim small">Go over and next week's limit shrinks by the overage and the AI gets stricter. Keep it and the AI eases up.</p>
    <label>Max screen time per week (hours)</label><input id="ch" type="number" min="1" step="0.5" value="${c ? c.base / 60 : 7}">
    <label>Your promise</label><textarea id="cp" placeholder="This week I will...">${esc(c?.promise || '')}</textarea>
    ${c ? '<p class="dim small">A new limit starts next week. The promise updates now.</p>' : ''}
    <button class="mag" onclick="signContract()">Sign</button><button class="ghost" onclick="closeModal()">Cancel</button>`);
}
function signContract() {
  const base = Math.round(+$('#ch').value * 60), promise = $('#cp').value.trim();
  if (!(base > 0)) return toast('Enter hours');
  if (S.contract) { S.contract.promise = promise; if (base !== S.contract.base) S.contract.nextBase = base; }
  else S.contract = { base, limit: base, promise, signedAt: now(), note: '' };
  save(); closeModal(); render(); toast('Contract signed');
}
async function planDay() {
  if (FX.planning) return; FX.planning = true; render();
  try {
    const r = await gem([{ text: 'Plan the rest of my day.' }], `You are ${PERSONAS[pickPersona()][3] || 'a coach'}, the user's productivity coach. Build a realistic plan for the REST of today (starting from now) using their open tasks, calendar and goals. Hard tasks first, short breaks, earned screen time only after work, respect scheduled locks/bedtime. 4-8 blocks with times like "4:30 PM". summary: one short motivating sentence in character.\n\nUSER DATA:\n${ctx()}`,
      { type: 'OBJECT', properties: { summary: { type: 'STRING' }, blocks: { type: 'ARRAY', items: { type: 'OBJECT', properties: { time: { type: 'STRING' }, text: { type: 'STRING' } }, required: ['time', 'text'] } } }, required: ['summary', 'blocks'] });
    S.plan = { day: dayKey(), ...r }; save(); FX.planFresh = true; Sfx.play('success'); haptic('success');
  } catch (e) { toast(e.message, 5, 'bad'); }
  FX.planning = false; render();
}
async function weeklyReport(from = weekStart(), to = now()) {
  const ss = S.sessions.filter(s => s.start >= from && s.start < to), att = S.attempts.filter(a => a.t >= from && a.t < to);
  const done = S.log.filter(l => l.t >= from && l.t < to), fq = S.focusLog.filter(f => f.t >= from && f.t < to);
  const sum = `Unlocked sessions: ${ss.map(s => `${s.app} ${s.min}m ${new Date(s.start).toLocaleString([], { weekday: 'short', hour: 'numeric' })}${s.regret ? ' (' + s.regret + ')' : ''}`).join('; ') || 'none'}
Total: ${fmtM(ss.reduce((a, s) => a + s.min, 0))}${S.contract ? ` (contract limit ${fmtM(S.contract.limit)})` : ''}
Unlock attempts: ${att.length}, resisted: ${att.filter(a => a.resisted).length}
Proven tasks: ${done.map(l => l.title).join('; ') || 'none'}
Focus: ${fq.filter(f => f.done).reduce((a, f) => a + f.min, 0)}m finished, ${fq.filter(f => !f.done).length} quit
Excuses used: ${S.excuses.filter(e => e.t >= from && e.t < to).map(e => e.text).slice(-10).join(' | ') || 'none'}
Goals: ${S.goals.join('; ') || 'none'}`;
  FX.reporting = true; if (tab === 'stats') render();
  try {
    const r = await gem([{ text: sum }], `You are ${PERSONAS[pickPersona()][3] || 'a coach'}, acting as the user's productivity coach. Write a weekly report under 150 words: what went well, weak spots and patterns (times of day, apps, excuses), and one concrete plan for next week. Plain text, no markdown.`,
      { type: 'OBJECT', properties: { report: { type: 'STRING' } }, required: ['report'] });
    S.reports.unshift({ week: from, at: now(), text: r.report }); S.reports = S.reports.slice(0, 8); save(); Sfx.play('success');
  } catch (e) { toast('Report: ' + e.message, 5, 'bad'); }
  FX.reporting = false; render();
}

// ================= calendar =================
function calConnect() {
  if (!S.settings.gClientId) return toast('Add your Google Client ID in Settings first', 4);
  if (!window.google?.accounts?.oauth2) return toast('Google sign-in still loading, try again', 4);
  google.accounts.oauth2.initTokenClient({
    client_id: S.settings.gClientId, scope: 'https://www.googleapis.com/auth/calendar.readonly',
    callback: r => { if (r.error) return toast(r.error, 4); gTok = { t: r.access_token, exp: now() + (r.expires_in - 60) * 1000 }; calFetch(); },
  }).requestAccessToken();
}
async function calFetch() {
  if (!gTok || gTok.exp < now()) return calConnect();
  const a = new Date(startOfDay()).toISOString(), b = new Date(startOfDay() + 7 * DAY).toISOString();
  try {
    const r = await fetch(`https://www.googleapis.com/calendar/v3/calendars/primary/events?singleEvents=true&orderBy=startTime&maxResults=60&timeMin=${a}&timeMax=${b}`, { headers: { Authorization: 'Bearer ' + gTok.t } });
    const j = await r.json(); if (!r.ok) throw Error(j.error?.message || r.status);
    S.cal = { at: now(), events: (j.items || []).map(e => ({ title: e.summary || '(no title)', start: e.start.dateTime || e.start.date + 'T00:00', allDay: !e.start.dateTime })) };
    save(); render(); toast('Calendar synced');
  } catch (e) { toast('Calendar: ' + e.message, 5); }
}

// ================= onboarding =================
function onboard(step = 0) {
  const dir = step > ob ? 'fwd' : step < ob ? 'back' : ''; ob = step;
  const dots = `<div class="dots">${[0, 1, 2, 3, 4, 5].map(i => `<i class="${i === step ? 'on' : ''}"></i>`).join('')}</div>`;
  const nav = (next = 'Next') => `<button class="mag wide" onclick="obNext()">${next}</button>${step ? `<button class="ghost wide" onclick="onboard(${step - 1})">Back</button>` : ''}`;
  const steps = [
    () => `<div class="center"><div class="badge">${ic('lock')}</div><h2>Welcome to Cooped</h2><p class="dim">An AI gatekeeper between you and your phone. Earn screen time by proving real work.</p></div>
      <label>What should the AI call you?</label><input id="on" value="${esc(S.profile.name)}" placeholder="Your name">${nav("Let's go")}`,
    () => `<div class="badge">${ic('target')}</div><h2>Your goals</h2><p class="dim">One per line. The AI throws these back at you when you make excuses.</p>
      <textarea id="og" placeholder="Make varsity&#10;Get an A in chem&#10;Gym 5x a week">${esc(S.goals.join('\n'))}</textarea>${nav()}`,
    () => `<div class="badge">${ic('key')}</div><h2>Free AI key</h2><ol class="small"><li>Open <a href="https://aistudio.google.com/apikey" target="_blank">aistudio.google.com/apikey</a></li><li>Sign in with Google → <b>Create API key</b></li><li>Copy it and paste it here</li></ol>
      <input id="ok" type="password" value="${esc(S.settings.apiKey)}" placeholder="Paste key"><button class="ghost sm" onclick="S.settings.apiKey=$('#ok').value.trim();save();testKey()">Test key</button>${nav()}`,
    () => `<div class="badge">${ic('user')}</div><h2>Pick your gatekeeper</h2>${Object.entries(PERSONAS).map(([k, p]) => `<button class="pcard ${S.settings.persona === k ? 'on' : ''}" onclick="S.settings.persona='${k}';save();onboard(3)"><span class="avatar">${p[0]}</span><span><b>${p[1]}</b><span class="meta">${p[2]}</span></span></button>`).join('')}${nav()}`,
    () => `<div class="badge">${ic('mail')}</div><h2>A message to future you</h2><p class="dim">When you try to open TikTok at 1am, this is what you'll see. Make it hit.</p>
      <textarea id="of" placeholder="You said you'd make varsity. Scrolling won't get you there.">${esc(S.future[0] || '')}</textarea>${nav()}`,
    () => `<div class="badge">${ic('moon')}</div><h2>Bedtime lock</h2><p class="dim">Everything locks at night. No AI deals.</p>
      <label class="chk"><input type="checkbox" id="obb" ${S.schedules.length ? '' : 'checked'}>Lock my phone every night</label>
      <div class="row"><input id="obf" type="time" value="22:30"><span class="dim">to</span><input id="obt" type="time" value="07:00"></div>${nav('Finish')}`,
  ];
  modal(dots + `<div class="onb">${steps[step]()}</div>`, { lock: true, dir });
}
function obNext() {
  const v = id => ($(id)?.value || '').trim();
  if (ob === 0) S.profile.name = v('#on');
  if (ob === 1) S.goals = $('#og').value.split('\n').map(x => x.trim()).filter(Boolean);
  if (ob === 2 && v('#ok')) S.settings.apiKey = v('#ok');
  if (ob === 4 && v('#of')) S.future = [v('#of'), ...S.future.filter(f => f !== v('#of'))];
  if (ob === 5 && $('#obb').checked) S.schedules.push({ id: uid(), label: 'Bedtime', from: v('#obf'), to: v('#obt'), days: [0, 1, 2, 3, 4, 5, 6], on: true });
  save();
  if (ob < 5) return onboard(ob + 1);
  S.profile.onboarded = true; save(); closeModal(); tab = 'settings'; render(); Veins.reward(); Sfx.play('big'); haptic('reward');
  modal(`<div class="center"><div class="badge">${ic('spark')}</div><h2>You're set</h2><p>Last step: connect the blocker to your apps with the Shortcuts app. Open the <b>Setup guide</b>.</p></div><button class="mag wide" onclick="closeModal();const d=document.querySelector('details');d.open=true;d.scrollIntoView()">Show me</button>`);
}

// ================= backup =================
function exportData() {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(S)], { type: 'application/json' }));
  a.download = `cooped-backup-${dayKey()}.json`; a.click();
}
function importData(f) {
  if (!f) return; const r = new FileReader();
  r.onload = () => { try { S = fill(JSON.parse(r.result)); save(); render(); toast('Imported'); } catch { toast('Bad backup file'); } };
  r.readAsText(f);
}
async function resetAll() { if (!await ask('Erase all data?', 'Tasks, stats, streak and settings on this phone. This can’t be undone.', 'Erase everything')) return; localStorage.removeItem(KEY); S = load(); render(); onboard(0); }

// ================= UI =================
let modalT, modalLock = false, toastT, toastT2;
function modal(h, opt = {}) {
  clearTimeout(modalT); hideToast(true);
  const m = $('#modal'), open = !m.hidden && !m.classList.contains('closing');
  m.classList.remove('closing'); modalLock = !!opt.lock;
  m.innerHTML = `<div class="box">${opt.lock ? '' : '<div class="grab"></div>'}${h}</div>`; m.hidden = false;
  if (open) m.querySelector('.box').classList.add('swap', ...(opt.dir ? [opt.dir] : []));
  else { m.classList.remove('opening'); void m.offsetWidth; m.classList.add('opening'); Sfx.play('open'); }
}
function closeModal(instant) {
  const m = $('#modal'); if (m.hidden || m.classList.contains('closing')) return;
  clearTimeout(modalT); modalLock = false;
  if (instant === true || reduced()) { m.hidden = true; return; }
  m.classList.add('closing'); Sfx.play('close');
  modalT = setTimeout(() => { m.hidden = true; m.classList.remove('closing'); }, 240);
}
(() => { // drag the sheet down (or tap outside) to dismiss
  const m = $('#modal'); let y0 = null, dy = 0, t0 = 0, box = null;
  m.addEventListener('pointerdown', e => {
    if (modalLock || m.classList.contains('closing')) return;
    if (e.target === m) return closeModal();
    if (!e.target.closest('.grab')) return;
    box = m.querySelector('.box'); y0 = e.clientY; t0 = performance.now(); dy = 0; box.style.transition = 'none';
  });
  addEventListener('pointermove', e => {
    if (y0 == null) return; dy = e.clientY - y0;
    box.style.transform = `translateY(${dy > 0 ? dy : dy / 5}px)`; m.style.setProperty('--bd', Math.max(.2, 1 - Math.max(0, dy) / 500));
  }, { passive: true });
  const end = () => {
    if (y0 == null) return; const v = dy / Math.max(1, performance.now() - t0); y0 = null; m.style.removeProperty('--bd');
    if (dy > 110 || (v > .55 && dy > 30)) {
      box.style.transition = 'transform .24s cubic-bezier(.4,0,1,1)'; box.style.transform = 'translateY(110%)'; Sfx.play('close');
      const b = box; setTimeout(() => { closeModal(true); b.style.transform = ''; b.style.transition = ''; }, 230);
    } else { box.style.transition = 'transform .5s cubic-bezier(.3,1.5,.5,1)'; box.style.transform = ''; }
  };
  addEventListener('pointerup', end); addEventListener('pointercancel', end);
})();
function toast(t, s = 2.5, kind = '') {
  const el = $('#toast'); el.innerHTML = (kind ? ic(kind === 'bad' ? 'x' : 'check', kind) : '') + `<span>${esc(t)}</span>`;
  clearTimeout(toastT); clearTimeout(toastT2); el.classList.remove('out', 'in'); el.hidden = false; void el.offsetWidth; el.classList.add('in');
  toastT = setTimeout(hideToast, s * 1000);
}
function hideToast(instant) {
  const el = $('#toast'); if (el.hidden) return; clearTimeout(toastT); clearTimeout(toastT2);
  if (instant === true) { el.hidden = true; return; }
  el.classList.add('out'); toastT2 = setTimeout(() => { el.hidden = true; el.classList.remove('out'); }, 220);
}
(() => {
  let row = null, x0 = 0, y0 = 0, dx = 0, on = false, act = null;
  const reset = (r, a) => { if (!r) return; r.classList.remove('swiping'); r.style.transition = 'transform .45s var(--spring)'; r.style.transform = ''; r._armed = false; setTimeout(() => { r.style.transition = ''; a?.remove(); }, 450); };
  addEventListener('pointerdown', e => {
    const r = e.target.closest('.item[data-id]'); if (!r || e.target.closest('button') || !$('#modal').hidden) return;
    row = r; x0 = e.clientX; y0 = e.clientY; dx = 0; on = false;
  }, { passive: true });
  addEventListener('pointermove', e => {
    if (!row) return; const mx = e.clientX - x0, my = e.clientY - y0;
    if (!on) {
      if (Math.abs(my) > 10) { row = null; return; } if (Math.abs(mx) < 12) return;
      on = true; row.classList.add('swiping'); act = document.createElement('div'); act.className = 'swipe-act';
      act.style.top = row.offsetTop + 'px'; act.style.height = row.offsetHeight + 'px'; row.parentNode.insertBefore(act, row);
    }
    dx = mx; const a = Math.abs(dx), d = a > 90 ? Math.sign(dx) * (90 + (a - 90) * .35) : dx, right = dx > 0, armed = a > 90;
    row.style.transform = `translateX(${d}px)`;
    act.className = 'swipe-act ' + (right ? 'prove' : 'del') + (armed ? ' armed' : '');
    act.innerHTML = right ? `<span>${ic('camera')}Prove</span>` : `<span>Delete${ic('trash')}</span>`;
    if (armed !== !!row._armed) { row._armed = armed; if (armed) { haptic('select'); Sfx.play('select'); } }
  }, { passive: true });
  addEventListener('pointerup', () => {
    if (!row) return; const r = row, a = act, d = dx, was = on; row = null; act = null; if (!was) return;
    reset(r, a); if (d > 90) proveTask(r.dataset.id); else if (d < -90) delTask(r.dataset.id);
  });
  addEventListener('pointercancel', () => { if (row && on) reset(row, act); row = null; act = null; });
})();
function applyMotionPref() { document.documentElement.classList.toggle('calm', !!S.settings.calm); Veins.still(!!S.settings.calm); }
function moment(icon, title, sub = '', kind = 'rew') {
  document.querySelectorAll('.moment').forEach(m => m.remove());
  const el = document.createElement('div'); el.className = 'moment';
  el.innerHTML = `<div class="mcard"><div class="badge ${kind}">${ic(icon)}</div><h2>${title}</h2>${sub ? `<p class="dim">${sub}</p>` : ''}</div>`;
  document.body.append(el); requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add('in')));
  const bye = () => { el.classList.add('out'); setTimeout(() => el.remove(), 420); };
  el.onclick = bye; setTimeout(bye, reduced() ? 1200 : 1900);
}
const words = (t, base = 0) => esc(t).split(/(\s+)/).map((w, j) => w.trim() ? `<span class="w" style="--j:${base + (j >> 1)}">${w}</span>` : w).join('');
const skel = n => Array.from({ length: n }, (_, i) => `<div class="item"><span class="sk" style="width:${[17, 21, 15, 19][i % 4]}%"></span><span class="sk" style="width:${[60, 46, 68, 52][i % 4]}%"></span></div>`).join('');
const swRow = (t, d, on, js) => `<label class="swrow"><span class="main">${t}<span class="meta">${d}</span></span><input type="checkbox" class="sw" ${on ? 'checked' : ''} onchange="${js}"></label>`;
const TABS = ['home', 'tasks', 'stats', 'settings'];
function go(t) { const a = TABS.indexOf(tab), b = TABS.indexOf(t); FX.tabDir = b > a ? 1 : b < a ? -1 : 0; if (t === 'stats' && tab !== 'stats') FX.countIn = true; tab = t; render(); scrollTo(0, 0); }
const set = (k, v) => { S.settings[k] = v; save(); };

// ================= icons =================
const ICONS = {
  home: '<path d="M3.5 10.5 12 3.5l8.5 7"/><path d="M5.5 9v11.5h13V9"/>',
  tasks: '<rect x="3.5" y="3.5" width="17" height="17" rx="5"/><path d="m8.5 12.2 2.4 2.4 4.6-5.2"/>',
  stats: '<path d="M5 20v-7M12 20V5M19 20v-10"/>',
  settings: '<path d="M4 7h9M17 7h3M4 12h3M11 12h9M4 17h11M19 17h1"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="17" cy="17" r="2"/>',
  phone: '<rect x="6.5" y="2.5" width="11" height="19" rx="3"/><path d="M11 18.5h2"/>',
  target: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r=".6"/>',
  lock: '<rect x="4.5" y="10.5" width="15" height="10.5" rx="3"/><path class="shk" d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/>',
  unlock: '<rect x="4.5" y="10.5" width="15" height="10.5" rx="3"/><path d="M8 10.5V8a4 4 0 0 1 7.6-1.8"/>',
  camera: '<path d="M4 8.5h3l1.8-2.5h6.4L17 8.5h3V19H4z"/><circle cx="12" cy="13.2" r="3.3"/>',
  flame: '<path d="M12 21.5c3.9 0 6.5-2.7 6.5-6.4 0-3.6-2.6-5.7-4-8.6-1.1 2.2-2.2 3-3.5 3 0-2.8-1.4-4.8-1.4-4.8C7 7.5 5.5 10.8 5.5 15.1c0 3.7 2.6 6.4 6.5 6.4z"/>',
  plus: '<path d="M12 5.5v13M5.5 12h13"/>',
  trash: '<path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13"/>',
  cal: '<rect x="3.5" y="5" width="17" height="15.5" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
  spark: '<path d="M12 3.5l1.7 5 5 1.7-5 1.7-1.7 5-1.7-5-5-1.7 5-1.7z"/><path d="M18.5 15.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z"/>',
  moon: '<path d="M19.5 14.5A7.5 7.5 0 1 1 9.5 4.5a6 6 0 0 0 10 10z"/>',
  chev: '<path d="m9.5 6 6 6-6 6"/>',
  check: '<path d="m5.5 12.5 4.2 4.2 8.8-9.4"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  send: '<path d="M5 12h13M13 6.5l5.5 5.5-5.5 5.5"/>',
  mail: '<rect x="3.5" y="5.5" width="17" height="13" rx="3"/><path d="m4.5 7 7.5 6 7.5-6"/>',
  user: '<circle cx="12" cy="8.5" r="3.8"/><path d="M4.8 20c1.2-3.6 4-5.5 7.2-5.5s6 1.9 7.2 5.5"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="M11 12l8.5-8.5M16 7l2.5 2.5M14 9l2 2"/>',
  x: '<path d="M7 7l10 10M17 7 7 17"/>',
  screen: '<rect x="3" y="4.5" width="18" height="12" rx="2"/><path d="M8 20h8M12 16.5V20"/>',
  video: '<rect x="3" y="6.5" width="13" height="11" rx="3"/><path d="m16 10.5 5-3v9l-5-3"/>',
};
const ic = (n, c = '') => `<svg class="i ${c}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[n] || ''}</svg>`;
function ring(p, extra = '') {
  const r = 52, c = 2 * Math.PI * r, v = Math.max(0, Math.min(1, p / 100));
  return `<svg class="ring" viewBox="0 0 124 124"><circle cx="62" cy="62" r="${r}" class="trk"/>${v > 0 || extra ? `<circle cx="62" cy="62" r="${r}" class="val" data-c="${c}" ${extra} stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - v)}"/>` : ''}</svg>`;
}

function taskRow(t, compact) {
  const due = t.due && t.repeat === 'none' ? (t.due < dayKey() ? '<span class="warnt">Overdue</span>' : t.due === dayKey() ? 'Due today' : 'Due ' + new Date(t.due + 'T12:00').toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })) : '';
  const meta = [CATS[t.cat]?.[1] || 'Other', t.repeat !== 'none' ? REPEAT[t.repeat] : '', due, t.ba ? (t.before ? 'Before photo taken' : 'Before & after') : '', t.proof === 'video' ? 'Video proof' : t.proof === 'screen' ? 'Screen proof' : ''].filter(Boolean).join(' · ');
  const btn = t.ba && !t.before ? `<button class="mag sm" onclick="takeBefore('${t.id}')">${ic('camera')}Before</button>` : `<button class="mag sm" onclick="proveTask('${t.id}')">${ic(t.proof === 'video' ? 'video' : t.proof === 'screen' ? 'screen' : 'camera')}${t.proof === 'video' ? 'Record' : 'Prove'}</button>`;
  return `<div class="item${t.id === FX.newTask ? ' added' : ''}" data-id="${t.id}"><span class="dot c-${t.cat}"></span><span class="main">${esc(t.title)}<span class="meta">${meta}</span></span>
    <span class="acts">${btn}${compact ? '' : `<button class="icon" aria-label="Delete" onclick="delTask('${t.id}')">${ic('trash')}</button>`}</span></div>`;
}

function homeV() {
  const a = active(), lk = lockInfo(), lc = lifeCost(), open = todayTasks(), c = S.contract, avail = maxGrant(), st = streak();
  const h = new Date().getHours(), greet = h < 5 ? 'Up late' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  const ev = (S.cal?.events || []).filter(e => dayKey(new Date(e.start)) === dayKey());
  const pct = c ? weekLeft() / c.limit * 100 : Math.min(100, avail / 60 * 100), plan = S.plan?.day === dayKey() ? S.plan : null;
  const wkAtt = S.attempts.filter(x => x.t >= weekStart()), cpct = c ? Math.min(100, weekUsed() / c.limit * 100) : 0;
  const hero = lk
    ? `<section class="hero lockcard">${lk.kind === 'focus' ? `<p class="eyebrow">${esc(lk.label)}</p><div class="fring">${ring((lk.until - now()) / (lk.until - S.focus.start) * 100, `data-rs="${S.focus.start}" data-ru="${lk.until}"`)}<div class="timer num" data-until="${lk.until}">${clock(lk.until - now())}</div></div>` : `<div class="lockic">${ic(lk.icon)}</div><p class="eyebrow">${esc(lk.label)}</p><div class="timer num" data-until="${lk.until}">${clock(lk.until - now())}</div>`}
        ${lk.kind === 'focus' ? `<p class="dim">${esc(S.focus.task || 'Deep work')} · +${Math.max(1, Math.round(S.focus.min / 5))}m when done</p><button class="ghost sm" onclick="giveUpFocus()">Give up</button>` : `<p class="dim">Until ${time(lk.until)} · no unlocks, no deals.</p>`}</section>`
    : `<section class="hero"><div class="ringwrap" role="button" aria-label="Where your minutes come from" onclick="timeSheet()">${ring(pct)}<div class="ringlbl"><b class="num" data-v="${avail}">${avail}</b><span>min available</span></div></div>
        <div class="kvs"><div><span>Earned<em class="till">till ${time(nextBankReset())}</em></span><b class="num">${S.bank}m</b></div><div><span>Free today</span><b class="num">${freeLeft()}m</b></div>
        ${c ? `<div><span>Left this week</span><b class="num">${fmtM(weekLeft())}</b></div>` : `<div><span>Urges resisted</span><b class="num">${wkAtt.filter(x => x.resisted).length}/${wkAtt.length}</b></div>`}
        <div><span>Strictness</span><span class="meter">${[1, 2, 3, 4, 5].map(i => `<i class="${i <= S.strict ? 'on' : ''}"></i>`).join('')}</span></div></div></section>`;
  return `
  <header class="top"><div><p class="eyebrow">${new Date().toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })}</p><h1>${greet}${S.profile.name ? `, <span class="nm">${esc(S.profile.name)}</span>` : ''}</h1></div>
    <button class="streak ${st ? '' : 'off'}" aria-label="Day streak" onclick="streakSheet()">${ic('flame')}<b class="num">${st}</b></button></header>
  ${!S.settings.apiKey ? `<button class="banner" onclick="onboard(0)"><span><b>Finish setup</b><span class="meta">Add your AI key and pick a gatekeeper</span></span>${ic('chev')}</button>` : ''}
  ${hero}
  ${a ? `<div class="live">${ic('unlock')}<span class="main"><b>${esc(a.app)}</b> unlocked</span><b class="num" data-until="${sessEnd(a)}">${clock(sessEnd(a) - now())}</b></div>` : ''}
    <div class="qa two"><button onclick="useModal()">${ic('phone')}<span>Use phone</span></button><button onclick="focusModal()">${ic('target')}<span>Focus</span></button></div>
  <div class="sec"><span>Today</span><button class="link" onclick="go('tasks')">${ic('plus')}Add</button></div>
  <div class="group">${open.length ? open.slice(0, 6).map(t => taskRow(t, true)).join('') : (S.tasks.length ? '<div class="empty">Everything’s done for today.</div>' : `<button class="empty cta" onclick="go('tasks');setTimeout(()=>$('#tt')?.focus(),300)">${ic('plus')}Add your first task<span class="meta">Prove it with a photo to earn screen time.</span></button>`)}
    ${ev.map(e => `<div class="item"><span class="when num">${e.allDay ? 'All day' : time(e.start)}</span><span class="main">${esc(e.title)}<span class="meta">Calendar</span></span><span class="acts"><button class="icon" aria-label="Make task" onclick="addTask(${arg(e.title)},'${dayKey(new Date(e.start))}')">${ic('plus')}</button></span></div>`).join('')}</div>
  ${S.settings.gClientId ? `<button class="link pad" onclick="calFetch()">${ic('cal')}${S.cal ? 'Refresh' : 'Connect'} calendar</button>` : ''}
  <div class="sec"><span>Plan</span><button class="link" onclick="planDay()" ${FX.planning ? 'disabled' : ''}>${ic('spark')}${FX.planning ? 'Planning…' : plan ? 'Redo' : 'Plan my day'}</button></div>
  <div class="group${FX.planFresh ? ' stag' : ''}">${FX.planning ? skel(4) : plan ? `<div class="item"><span class="main dim">${esc(plan.summary)}</span></div>${plan.blocks.map(b => `<div class="item"><span class="when num">${esc(b.time)}</span><span class="main">${esc(b.text)}</span></div>`).join('')}` : `<div class="empty">Let the AI plan the rest of your day from your tasks and calendar.</div>`}</div>
  <div class="sec"><span>Life cost</span></div>
  <button class="group costcard" onclick="go('stats')"><span class="main"><b class="big num">${Math.round(lc.y)}</b> <span class="dim">hours a year at this pace</span><span class="meta">${lc.eq[0][0]} books or ${lc.eq[1][0]} gym sessions</span></span>${ic('chev', 'dim')}</button>
  <div class="sec"><span>Goals</span><button class="link" onclick="editGoals()">Edit</button></div>
  <div class="group">${S.goals.length ? S.goals.map((g, i) => `<div class="item"><span class="idx num">${i + 1}</span><span class="main">${esc(g)}</span></div>`).join('') : `<button class="empty cta" onclick="editGoals()">${ic('plus')}Add your first goal<span class="meta">The AI uses them against your excuses.</span></button>`}</div>
  <div class="sec"><span>Weekly contract</span><button class="link" onclick="contractModal()">${c ? 'Edit' : 'Sign'}</button></div>
  <div class="group pad">${c ? `<div class="hrow"><span><b class="num">${fmtM(weekUsed())}</b> <span class="dim">of ${fmtM(c.limit)}</span></span><span class="meta">AI strictness ${S.strict}/5</span></div><div class="bar ${cpct >= 100 ? 'over' : ''}"><i style="width:${cpct}%"></i></div>${c.promise ? `<p class="quote">“${esc(c.promise)}”</p>` : ''}${c.note ? `<p class="meta">${esc(c.note)}</p>` : ''}`
    : '<p class="dim">Set a weekly limit. Break it and next week gets tighter.</p>'}</div>`;
}

function tasksV() {
  const open = todayTasks(), up = upcomingTasks(), done = S.log.filter(l => l.t >= startOfDay() && l.cat !== 'focus').reverse(), rec = S.tasks.filter(t => t.repeat !== 'none' && !isOpen(t));
  return `<header class="top"><h1>Tasks</h1></header>
  <div class="group pad newtask${FX.taskOpen ? ' open' : ''}">
    <div class="row"><input id="tt" placeholder="What needs doing?" autocomplete="off" onfocus="openNewTask()" onkeydown="if(event.key==='Enter')addTask()"><button class="mag add" aria-label="Add task" onclick="addTask()">${ic('plus')}</button></div>
    <div class="more"><div>
      <div class="chips" id="tcats">${Object.entries(CATS).map(([k, c], i) => `<button class="chip${i === 0 ? ' on' : ''}" data-v="${k}" onclick="chipPick(this)"><span class="dot c-${k}"></span>${c[1]}</button>`).join('')}</div>
      <div class="chips" id="tproof"><button class="chip on" data-v="photo" onclick="chipPick(this)">${ic('camera')}Photo</button><button class="chip" data-v="video" onclick="chipPick(this)">${ic('video')}Video</button><button class="chip" data-v="screen" onclick="chipPick(this)">${ic('screen')}Screen</button></div>
      <div class="chips" id="trep">${Object.entries(REPEAT).map(([k, r], i) => `<button class="chip${i === 0 ? ' on' : ''}" data-v="${k}" onclick="chipPick(this)">${r}</button>`).join('')}</div>
      <div class="row opts"><label class="due">${ic('cal')}<input id="td" type="date"></label>${swRow('Before & after', '', false, "Hap.fire('select')").replace('class="sw"', 'class="sw" id="tb"')}</div>
    </div></div></div>
  <div class="sec"><span>Today</span></div>
  <div class="group">${open.length ? open.map(t => taskRow(t)).join('') : '<div class="empty">Nothing left today.</div>'}</div>
  <p class="foot">Swipe a task right to prove it, left to delete. Proof is a live photo, video, or a photo of your screen for digital work. The AI pays minutes by effort.</p>
  ${up.length ? `<div class="sec"><span>Upcoming</span></div><div class="group">${up.map(t => taskRow(t)).join('')}</div>` : ''}
  ${rec.length ? `<div class="sec"><span>Repeating · done for now</span></div><div class="group">${rec.map(t => `<div class="item"><span class="dot c-${t.cat}"></span><span class="main done">${esc(t.title)}<span class="meta">${REPEAT[t.repeat]}</span></span><span class="acts"><button class="icon" aria-label="Delete" onclick="delTask('${t.id}')">${ic('trash')}</button></span></div>`).join('')}</div>` : ''}
  ${done.length ? `<div class="sec"><span>Proven today</span></div><div class="group">${done.map(l => `<div class="item"><span class="okc">${ic('check')}</span><span class="main">${esc(l.title)}</span><span class="num acc">+${l.reward}m</span></div>`).join('')}</div>` : ''}`;
}

function statsV() {
  const days = [6, 5, 4, 3, 2, 1, 0].map(n => { const a = dayStartAgo(n), b = n ? dayStartAgo(n - 1) : Infinity; return { n, lbl: DAYS[new Date(a).getDay()], min: usedSince(a, b) }; });
  const mx = Math.max(30, ...days.map(d => d.min)), ws = weekStart(), lc = lifeCost();
  const apps = {}; S.sessions.filter(s => s.start >= ws).forEach(s => apps[s.app] = (apps[s.app] || 0) + s.min);
  const appL = Object.entries(apps).sort((a, b) => b[1] - a[1]).slice(0, 5), amx = Math.max(1, ...appL.map(a => a[1]));
  const att = S.attempts.filter(a => a.t >= ws), rated = S.sessions.filter(s => s.start >= now() - 30 * DAY && (s.regret === 'worth' || s.regret === 'regret'));
  const cats = {}; S.log.filter(l => l.t >= ws && l.cat !== 'focus').forEach(l => cats[l.cat] = (cats[l.cat] || 0) + 1);
  const foc = S.focusLog.filter(f => f.t >= ws && f.done).reduce((a, f) => a + f.min, 0);
  const earned = S.log.filter(l => l.t >= ws).reduce((a, l) => a + l.reward, 0);
  const rp = att.length ? Math.round(att.filter(a => a.resisted).length / att.length * 100) : 0, gp = rated.length ? Math.round(rated.filter(s => s.regret === 'regret').length / rated.length * 100) : 0, hp = Math.round(health() * 100);
  const tile = (v, l, n, suf = '') => `<div class="stat"><b class="num" ${n != null ? `data-count="${n}" data-suf="${suf}"` : ''}>${v}</b><span>${l}</span></div>`;
  return `<header class="top"><h1>Stats</h1></header>
  <div class="sec"><span>Unlocked time · 7 days</span><span class="num dim">${fmtM(days.reduce((a, d) => a + d.min, 0))}</span></div>
  <div class="group pad"><div class="chart ${FX.countIn ? 'grow' : ''}">${days.map((d, i) => `<div class="col ${d.n ? '' : 'today'}"><small class="num">${d.min ? fmtM(d.min) : ''}</small><div class="b" style="--i:${i};height:${Math.max(2, d.min / mx * 100)}%"></div><span>${d.lbl[0]}</span></div>`).join('')}</div></div>
  <div class="sec"><span>This week</span></div>
  <div class="grid2">${tile(hp + '%', 'Glow · how you\'re doing', hp, '%')}${tile(streak() + 'd', 'Streak', streak(), 'd')}${tile(rp + '%', 'Urges resisted', rp, '%')}${tile(fmtM(foc), 'Focused')}${tile('+' + earned + 'm', 'Earned')}${tile(fmtM(weekUsed()), 'Unlocked')}${tile(gp + '%', 'Regretted (30 days)', gp, '%')}</div>
  <div class="sec"><span>Life cost</span></div>
  <div class="group"><div class="item"><span class="main"><b class="big num" data-count="${Math.round(lc.y)}">${Math.round(lc.y)}</b> <span class="dim">hours a year at this pace</span><span class="meta">Based on ${fmtM(lc.wk)} unlocked in the last 7 days. That time could be:</span></span></div>
    ${lc.eq.map(e => `<div class="item"><span class="main">${e[2][0].toUpperCase() + e[2].slice(1)}</span><b class="num">${e[0]}</b></div>`).join('')}</div>
  ${appL.length ? `<div class="sec"><span>Top apps</span></div><div class="group pad">${appL.map(([a, m]) => `<div class="hb"><span class="l">${esc(a)}</span><div class="bar"><i style="width:${m / amx * 100}%"></i></div><span class="n num">${fmtM(m)}</span></div>`).join('')}</div>` : ''}
  ${Object.keys(cats).length ? `<div class="sec"><span>Proven</span></div><div class="group">${Object.entries(cats).map(([k, n]) => `<div class="item"><span class="dot c-${k}"></span><span class="main">${k === 'challenge' ? 'Challenges' : CATS[k]?.[1] || k}</span><b class="num">${n}</b></div>`).join('')}</div>` : ''}
  ${S.settings.weeklyReport ? `<div class="sec"><span>AI weekly report</span><button class="link" onclick="weeklyReport()">${ic('spark')}This week so far</button></div>
    <div class="group pad">${FX.reporting ? '<span class="sk line"></span><span class="sk line"></span><span class="sk line"></span><span class="sk line short"></span>' : S.reports.length ? S.reports.slice(0, 3).map(r => `<p class="meta">Week of ${new Date(r.week).toLocaleDateString([], { month: 'short', day: 'numeric' })}</p><p class="report">${esc(r.text)}</p>`).join('') : '<p class="dim">A new report arrives every Monday.</p>'}</div>` : ''}`;
}

function gateV() {
  if (!G) return homeV();
  if (G.phase === 'locked') {
    const lk = lockInfo();
    return `<section class="hero lockcard enter" style="margin-top:40px"><div class="lockic">${ic(lk ? lk.icon : 'unlock')}</div><p class="eyebrow">${lk ? esc(lk.label) : 'Lock is over'}</p>
      ${lk ? `<div class="timer num" data-until="${lk.until}">${clock(lk.until - now())}</div><p class="dim">No unlocks, no deals. Close ${esc(G.app)} and get back to it.</p>` : ''}
      <button class="ghost wide" onclick="${lk ? 'cancelGate()' : `startGate(${arg(G.app)})`}">${lk ? 'OK' : 'Ask the AI'}</button></section>`;
  }
  if (G.phase === 'wait') return `<div class="center wait"><p class="eyebrow">Opening ${esc(G.app)}</p><div class="breath"><span id="cd" class="num">${G.left}</span></div>
    <h2 id="bt">Breathe in…</h2><p class="dim">Do you actually need this right now?</p>
    ${G.fm ? `<blockquote class="reveal">“${words(G.fm, 6)}”<span class="meta">From past you</span></blockquote>` : ''}
    <button class="mag wide" onclick="cancelGate()">Never mind, back to work</button></div>`;
  const c = G.card, P = PERSONAS[G.p];
  return `<div class="gatehead"><span class="avatar">${P[0]}</span><span class="main"><b>${P[1]}</b><span class="meta">About ${esc(G.app)} · up to ${maxGrant()}m</span></span></div>
  <div id="chat">${G.msgs.filter(m => !m.hidden).map((m, i) => { const sys = m.text.startsWith('('), nw = i >= (G.seen || 0), t = sys ? m.text.slice(1, -1) : m.text; return `<div class="msg ${sys ? 'sys' : m.role}${nw ? ' new' : ''}">${nw && m.role === 'model' && !sys ? words(t) : esc(t)}</div>`; }).join('')}${G.busy ? '<div class="msg model"><span class="typing"><i></i><i></i><i></i></span></div>' : ''}</div>
  ${c?.type === 'grant' ? `<div class="offer"><p class="eyebrow acc">Granted</p><h2 class="num"><span data-count="${c.min}">${c.min}</span> minutes</h2><button class="mag wide" onclick="cancelGate()">No thanks, I'm good</button><button class="tint wide" onclick="acceptGrant()">${ic('unlock')}Unlock ${esc(G.app)}</button></div>` : ''}
  ${c?.type === 'challenge' ? `<div class="offer"><p class="eyebrow acc">Challenge · +${c.min}m</p><p>${esc(c.text)}</p><button class="mag wide" onclick="doChallenge()">${ic(c.proof === 'video' ? 'video' : 'camera')}${c.proof === 'video' ? 'Record proof' : 'Prove it'}</button></div>` : ''}
  ${!G.busy && c?.type !== 'grant' && spendable() > 0 ? spendCard() : ''}
  ${!G.busy && !c && G.msgs.length < 4 ? `<div class="chips">${QUICK.map(q => `<button class="chip" onclick="gateSend(${arg(q)})">${esc(q)}</button>`).join('')}</div>` : ''}
  <div class="composer${G.shake ? ' shake' : ''}"><input id="gin" placeholder="Make your case…" ${G.busy ? 'disabled' : ''} onkeydown="if(event.key==='Enter')gateSend()"><button class="send" aria-label="Send" onclick="gateSend()" ${G.busy ? 'disabled' : ''}>${ic('send')}</button></div>
  ${c?.type === 'grant' ? '' : `<button class="mag wide" onclick="cancelGate()">Back to work</button>`}`;
}

function settingsV() {
  const st = S.settings, site = location.origin + location.pathname, locked = !!lockInfo();
  return `<header class="top"><h1>Settings</h1></header>
  <div class="card"><h3>You</h3><label>Name</label><input value="${esc(S.profile.name)}" onchange="S.profile.name=this.value.trim();save()">
    <button class="ghost sm" onclick="onboard(0)">Replay intro</button></div>
  <div class="card"><h3>Feel</h3>
    ${swRow('Sounds', 'Soft sounds for taps, locks and rewards. Follows your silent switch.', st.sound !== false, "if(this.checked){set('sound',true);Sfx.play('toggleOn')}else{Sfx.play('toggleOff');set('sound',false)}Hap.fire('select')")}
    ${swRow('Haptics', 'Vibration on taps and rewards, where your phone allows it.', st.haptics !== false, "set('haptics',this.checked);Hap.fire('success');Sfx.play(this.checked?'toggleOn':'toggleOff')")}
    ${swRow('Calm motion', 'Turns off big animations and keeps the glow still.', !!st.calm, "set('calm',this.checked);applyMotionPref();Hap.fire('select');Sfx.play(this.checked?'toggleOn':'toggleOff')")}
    <button class="tint sm" onclick="Veins.reward();Sfx.play('reward');Hap.fire('reward')">${ic('spark')}Preview a reward</button></div>
  <div class="card"><h3>AI (free Gemini)</h3>
    <label>API key, free at <a href="https://aistudio.google.com/apikey" target="_blank">aistudio.google.com/apikey</a></label>
    <input type="password" value="${esc(st.apiKey)}" onchange="set('apiKey',this.value.trim())" placeholder="Paste key">
    <button class="tint sm" onclick="testKey()">Test key + pick best models</button>
    <label>Chat model (high free limit)</label><input value="${esc(st.model)}" onchange="set('model',this.value.trim())">
    <label>Photo check model (sharper)</label><input value="${esc(st.vision)}" onchange="set('vision',this.value.trim())">
    <p class="foot">If one hits its free limit, the other takes over automatically.</p>
    <label>Gatekeeper personality</label>${Object.entries(PERSONAS).map(([k, p]) => `<button class="pcard ${st.persona === k ? 'on' : ''}" onclick="set('persona','${k}');render()"><span class="avatar">${p[0]}</span><span><b>${p[1]}</b><span class="meta">${p[2]}</span></span></button>`).join('')}
  </div>
  <div class="card"><h3>Lock schedules</h3><p class="dim small">Fully locked during these times. Can't be changed while a lock is on.</p>
    ${S.schedules.map(s => `<div class="item"><span class="main"><b>${esc(s.label)}</b> ${s.from}–${s.to}<br><span class="dim small">${s.days.length === 7 ? 'Every day' : [...s.days].sort().map(d => DAYS[d]).join(' ')}</span></span>
      <span class="acts"><input type="checkbox" class="sw" aria-label="On" ${s.on ? 'checked' : ''} onchange="schedEdit('${s.id}',s=>s.on=!s.on);Sfx.play(this.checked?'toggleOn':'toggleOff')"><button class="icon" aria-label="Delete" onclick="delSched('${s.id}')">${ic('trash')}</button></span></div>`).join('') || '<p class="dim">None yet.</p>'}
    ${locked ? '' : `<div class="sec">Add schedule</div><input id="sl" placeholder="Name (e.g. Bedtime, School)">
    <div class="row"><input id="sf" type="time" value="22:30"><span class="dim">to</span><input id="st" type="time" value="07:00"></div>
    <div class="chips">${DAYS.map((d, i) => `<button class="chip ${draftDays.includes(i) ? 'on' : ''}" onclick="toggleDay(${i})">${d}</button>`).join('')}</div>
    <button class="tint sm" onclick="addSched()">Add schedule</button>`}</div>
  <div class="card"><h3>Rules</h3>
    <label>Free minutes per day (before you must earn time)</label><input type="number" min="0" value="${st.dailyFree}" ${locked ? 'disabled' : ''} onchange="set('dailyFree',Math.max(0,+this.value))">
    <label>Breathing wait before the AI chat (seconds)</label><input type="number" min="0" value="${st.delay}" onchange="set('delay',Math.max(0,+this.value))">
    ${swRow('Weekly AI report', 'A short coaching recap every Monday.', st.weeklyReport, "set('weeklyReport',this.checked);Sfx.play(this.checked?'toggleOn':'toggleOff')")}</div>
  <div class="card"><h3>Messages to future you</h3><p class="dim small">One per line. Shown when you try to unlock, and the AI uses them.</p>
    <textarea onchange="S.future=this.value.split('\\n').map(x=>x.trim()).filter(Boolean);save()" placeholder="You said you'd make varsity. Scrolling won't get you there.">${esc(S.future.join('\n'))}</textarea></div>
  <div class="card"><h3>Connections</h3>
    <label>Unlock shortcut name</label><input value="${esc(st.shortcut)}" onchange="set('shortcut',this.value.trim())">
    <button class="ghost sm" onclick="runUnlock(0)">Test: run Unlock (0 min)</button>
    <label>Google Calendar OAuth Client ID (optional)</label><input value="${esc(st.gClientId)}" onchange="set('gClientId',this.value.trim())" placeholder="xxxx.apps.googleusercontent.com"></div>
  <div class="card"><details><summary>Setup guide (iPhone blocker)</summary>
    <p><b>1. Open this site in Safari.</b> Share → Add to Home Screen. Turn <b>OFF “Open as Web App”</b> if you see it, so the icon and the blocker share data.</p>
    <p><b>2. Shortcut “${esc(st.shortcut)}”</b> (Shortcuts app → +):</p>
    <ol><li><b>Save File</b>: save [Shortcut Input] to folder <b>Shortcuts</b>, subpath <code>lockin.txt</code>. Ask Where to Save OFF, Overwrite ON. (Cooped sends the finished end time, so no date math is needed.)</li>
      <li>Tap ⓘ → receive <b>Text</b> input. If there's no input: <b>Continue</b>.</li>
      <li>Name it <b>${esc(st.shortcut)}</b>. Tap “Test: run Unlock” above once.</li></ol>
    <p><b>3. Automation</b> (Shortcuts → Automation → + → App): pick TikTok, Instagram, etc. → <i>Is Opened</i> → <b>Run Immediately</b> → New Blank Automation:</p>
    <ol><li><b>Get File from Folder</b>: Shortcuts, path <code>lockin.txt</code>, Error If Not Found OFF.</li>
      <li><b>Get Dates from Input</b>: input = File.</li>
      <li><b>If</b> [Current Date] <i>is after</i> [Dates]</li>
      <li>  → <b>Open URLs</b>: <code>${esc(site)}?gate=Social</code></li>
      <li><b>End If</b></li></ol>
    <p class="dim small">Want the AI to know which app? Make one automation per app and use <code>?gate=TikTok</code> etc.</p>
    <p><b>4. Calendar (optional):</b> console.cloud.google.com → new project → enable <i>Google Calendar API</i> → OAuth consent screen (External, add yourself as test user) → Credentials → OAuth client ID → Web application → Authorized JavaScript origin <code>${esc(location.origin)}</code> → paste the Client ID above.</p>
    <p class="dim small">Honest limit: you can switch off the automation in iPhone Settings. For a harder lock, have someone else set a Screen Time passcode.</p>
  </details></div>
  <div class="card"><h3>Data</h3><p class="dim small">Everything is saved only on this phone. Back up sometimes.</p>
    <button class="ghost sm" onclick="exportData()">Export backup</button><button class="ghost sm" onclick="$('#imp').click()">Import</button><button class="danger sm" onclick="resetAll()">Reset all</button></div>`;
}


// ================= motion & glow =================
const FX = { taskOpen: false, tabDir: 0, countIn: false, lastAvail: null, lastOff: null, lastStreak: null, lastLock: undefined, planning: false, planFresh: false, reporting: false, newTask: null };
const haptic = (k = 'tap') => Hap.fire(k);
function countUp(el, from, to, dur = 700, suf = el.dataset.suf || '') {
  if (reduced()) { el.textContent = to + suf; return; }
  const t0 = performance.now();
  const step = t => { const p = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - p, 3); el.textContent = Math.round(from + (to - from) * e) + suf; if (p < 1) requestAnimationFrame(step); };
  requestAnimationFrame(step);
}
const collapseRow = id => new Promise(r => { const el = document.querySelector(`.item[data-id="${id}"]`); if (!el) return r(); el.classList.add('leave'); setTimeout(r, 330); });
// 0..1: how well you're doing right now. Drives the base brightness of the veins.
function health() {
  let s = .5;
  const wk = S.attempts.filter(a => a.t >= now() - 7 * DAY); if (wk.length) s += (wk.filter(a => a.resisted).length / wk.length - .5) * .3;
  s += Math.min(streak(), 7) / 7 * .2;
  const did = S.log.filter(l => l.t >= startOfDay() && l.cat !== 'focus').length, open = todayTasks().length; if (did + open) s += (did / (did + open) - .5) * .25;
  const rated = S.sessions.filter(x => x.start >= now() - 14 * DAY && (x.regret === 'worth' || x.regret === 'regret')); if (rated.length) s -= rated.filter(x => x.regret === 'regret').length / rated.length * .15;
  if (S.contract) s -= Math.max(0, weekUsed() / S.contract.limit - .7) * .4;
  s -= Math.min(.2, usedSince(startOfDay()) / 600);
  s += S.focusLog.filter(f => f.t >= startOfDay() && f.done).length * .05 - S.focusLog.filter(f => f.t >= startOfDay() && !f.done).length * .08;
  return Math.max(0, Math.min(1, s));
}
function afterRender() {
  const v = $('#view');
  if (FX.tabDir) {
    v.classList.remove('in-r', 'in-l'); void v.offsetWidth; v.classList.add(FX.tabDir > 0 ? 'in-r' : 'in-l');
    const tb = $(`#tabs button[data-tab="${tab}"]`); if (tb) { tb.classList.remove('pop'); void tb.offsetWidth; tb.classList.add('pop'); }
    FX.tabDir = 0;
  }
  const lbl = $('.ringlbl b'), rv = $('.ring .val:not([data-rs])');
  if (lbl) {
    const to = +lbl.dataset.v, from = FX.lastAvail;
    if (from == null && to > 0 && document.body.classList.contains('boot')) countUp(lbl, 0, to, 1300);
    if (from != null && from !== to) { countUp(lbl, from, to); if (to > from) { $('.hero')?.classList.add('pulse'); $('.hero .ring')?.classList.add('rewarded'); lbl.classList.add('rew'); } }
    FX.lastAvail = to;
    if (rv) { const tgt = rv.getAttribute('stroke-dashoffset'), first = FX.lastOff == null, from = first ? rv.dataset.c : FX.lastOff;
      if (from !== tgt && !reduced()) { rv.style.transition = 'none'; rv.setAttribute('stroke-dashoffset', from); rv.getBoundingClientRect(); rv.style.transition = first ? 'stroke-dashoffset 1.4s cubic-bezier(.2,.8,.2,1)' : ''; requestAnimationFrame(() => rv.setAttribute('stroke-dashoffset', tgt)); }
      FX.lastOff = tgt; }
  }
  const sb = $('.streak b');
  if (sb) { const st = +sb.textContent; if (FX.lastStreak != null && st > FX.lastStreak) { $('.streak').classList.add('flip'); Veins.reward(); haptic('reward'); if ($('#modal').hidden) Sfx.play('reward'); } FX.lastStreak = st; }
  const lk = lockInfo(), k = lk?.kind || null;
  if (FX.lastLock !== undefined && k !== FX.lastLock) { if (k) $('.lockcard')?.classList.add('enter'); else if (FX.lastLock === 'sched') { Veins.surge(); Sfx.play('unlock'); haptic('success'); toast('Lock is over. Use it well.', 3, 'ok'); } }
  FX.lastLock = k;
  if (S.nukeFrom && !S.nukeDone && S.nuclearUntil <= now() && $('#modal').hidden) { S.nukeDone = true; save(); heldTheLine(S.nuclearUntil - S.nukeFrom); }
  if (FX.countIn) { document.querySelectorAll('[data-count]').forEach(el => countUp(el, 0, +el.dataset.count, 900)); FX.countIn = false; }
  if (G && tab === 'gate') {
    G.seen = G.msgs.filter(m => !m.hidden).length;
    if (G.shake) { G.shake = false; haptic('warn'); }
    const oc = $('.offer [data-count]'); if (oc && G.counted !== G.card) { G.counted = G.card; countUp(oc, 0, +oc.dataset.count, 800); Veins.surge(); haptic('success'); Sfx.play('success'); }
  }
  Veins.mode(k ? 'lock' : 'normal'); Veins.health(health()); Veins.calm(k === 'focus'); Veins.interactive(tab === 'home' || tab === 'gate');
  FX.newTask = null; FX.planFresh = false;
  const f = tab === 'home' ? $('.ringwrap') || $('.fring') || $('.lockic') : tab === 'gate' ? $('.breath') || $('.lockic') || $('.avatar') : null;
  if (f) { const r = f.getBoundingClientRect(); Veins.focus(r.left + r.width / 2, r.top + scrollY + r.height / 2); }
  Veins.dim(tab === 'home' ? 1 : tab === 'gate' ? (G?.phase === 'chat' ? .22 : 1) : .3);
}

function render() {
  rollover(); checkFocus();
  $('#view').innerHTML = { home: homeV, tasks: tasksV, stats: statsV, gate: gateV, settings: settingsV }[tab]();
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
  const tb = $(`#tabs button[data-tab="${tab}"]`), ind = $('#tabs .ind');
  if (ind) { ind.style.opacity = tb ? 1 : 0; if (tb) ind.style.transform = `translateX(${tb.offsetLeft + tb.offsetWidth / 2 - 14}px)`; }
  const ch = $('#chat'); if (ch) ch.scrollTop = ch.scrollHeight;
  const fab = $('#fab'); const showFab = tab === 'home' && !lockInfo(); if (fab.hidden === showFab) { fab.hidden = !showFab; if (showFab) { fab.classList.remove('in'); void fab.offsetWidth; fab.classList.add('in'); } }
  afterRender();
  regretCheck();
}

// ================= init =================
$('#fab').innerHTML = `<span class="lk">${ic('lock')}</span><b>Lock in</b>`;
$('#tabs').insertAdjacentHTML('beforeend', '<i class="ind"></i>');
document.body.insertAdjacentHTML('beforeend', '<div id="topbar"><b></b></div>');
addEventListener('scroll', () => { const tb = $('#topbar'); tb.classList.toggle('show', scrollY > 70 && tab !== 'gate'); tb.firstChild.textContent = { home: 'Cooped', tasks: 'Tasks', stats: 'Stats', settings: 'Settings' }[tab] || ''; }, { passive: true });
document.documentElement.classList.toggle('calm', !!S.settings.calm); if (S.settings.calm) Veins.still(true);
document.body.classList.add('boot'); setTimeout(() => document.body.classList.remove('boot'), 1700);
document.querySelectorAll('#tabs button').forEach(b => { b.innerHTML = ic(b.dataset.tab) + '<span>' + b.textContent.replace(/[^A-Za-z]/g, '') + '</span>'; });
document.querySelectorAll('#tabs button').forEach(b => b.onclick = () => { if (tab === 'gate') cancelGate(); go(b.dataset.tab); });
setInterval(() => {
  let exp = false;
  document.querySelectorAll('[data-until]').forEach(el => {
    const ms = +el.dataset.until - now(); roll(el, clock(ms)); if (ms <= 0) exp = true;
    const live = el.closest('.live'); if (live) { live.classList.toggle('low', ms < 120000); if (ms <= 0 && !live.dataset.done) { live.dataset.done = 1; Sfx.play('lock'); haptic('warn'); } }
  });
  document.querySelectorAll('[data-rs]').forEach(c => { const st = +c.dataset.rs, u = +c.dataset.ru; c.setAttribute('stroke-dashoffset', +c.dataset.c * (1 - Math.max(0, (u - now()) / (u - st)))); });
  if (exp && $('#modal').hidden && !(tab === 'gate' && G?.phase === 'chat')) render();
}, 1000);
document.addEventListener('visibilitychange', () => { if (!document.hidden && $('#modal').hidden && tab !== 'gate') render(); });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
const q = new URLSearchParams(location.search).get('gate');
if (q) { history.replaceState(null, '', location.pathname); startGate(q); }
else { render(); if (!S.profile.onboarded) onboard(0); }
