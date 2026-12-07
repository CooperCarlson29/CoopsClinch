'use strict';
// ---------- helpers ----------
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const MIN = 6e4, HOUR = 36e5, DAY = 864e5, now = () => Date.now();
const uid = () => Math.random().toString(36).slice(2, 9);
const dayKey = (t = now()) => new Date(t).toLocaleDateString('en-CA');
const startOfDay = () => new Date().setHours(0, 0, 0, 0);
function weekStart(t = now()) { const d = new Date(t); d.setHours(0,0,0,0); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d.getTime(); }
const fmtM = m => m >= 60 ? `${Math.floor(m / 60)}h ${Math.round(m % 60)}m` : `${Math.round(m)}m`;
function time(t) { const d = new Date(t); const o = { hour: 'numeric', minute: '2-digit' }; if (dayKey(t) !== dayKey()) o.weekday = 'short'; return d.toLocaleString([], o); }

// ---------- state ----------
const KEY = 'lockin.v1';
const DEF = {
  settings: { apiKey: '', model: 'gemini-2.5-flash', persona: 'coach', dailyFree: 10, delay: 10, weeklyReport: true, gClientId: '', shortcut: 'Unlock' },
  goals: [], tasks: [], bank: 0, sessions: [], attempts: [], future: [],
  nuclearUntil: 0, contract: null, strict: 3, reports: [], week: null,
  freeUsed: { day: '', min: 0 }, cal: null,
};
function load() { try { const s = JSON.parse(localStorage.getItem(KEY)) || {}; return { ...structuredClone(DEF), ...s, settings: { ...DEF.settings, ...s.settings } }; } catch { return structuredClone(DEF); } }
function save() { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { toast('Storage full: ' + e.message); } }
let S = load(), tab = 'home', G = null, gTok = null, cdTimer = null;

// prune old data
(() => { const cut = now() - 90 * DAY;
  S.sessions = S.sessions.filter(s => s.start > cut); S.attempts = S.attempts.filter(a => a.t > cut);
  S.tasks = S.tasks.filter(t => !t.done || t.doneAt > now() - 30 * DAY); save(); })();

// ---------- time budget ----------
const usedSince = (t, to = Infinity) => S.sessions.filter(s => s.start >= t && s.start < to).reduce((a, s) => a + s.min, 0);
const weekUsed = () => usedSince(weekStart());
const weekLeft = () => S.contract ? Math.max(0, S.contract.limit - weekUsed()) : Infinity;
function freeLeft() { if (S.freeUsed.day !== dayKey()) S.freeUsed = { day: dayKey(), min: 0 }; return Math.max(0, S.settings.dailyFree - S.freeUsed.min); }
const maxGrant = () => Math.max(0, Math.min(S.bank + freeLeft(), weekLeft()));
function spend(m) { const f = Math.min(m, freeLeft()); S.freeUsed.min += f; S.bank = Math.max(0, S.bank - (m - f)); }
function active() { const s = S.sessions.at(-1); return s && s.start + s.min * MIN > now() ? s : null; }
const remaining = s => Math.max(0, Math.ceil((s.start + s.min * MIN - now()) / MIN));
const nuked = () => S.nuclearUntil > now();
function runUnlock(m) { location.href = `shortcuts://run-shortcut?name=${encodeURIComponent(S.settings.shortcut)}&input=text&text=${m}`; }

function lifeCost() {
  const wk = usedSince(now() - 7 * DAY), y = wk / 7 * 365 / 60;
  return { wk, y, eq: `${Math.round(y / 6)} books · ${Math.round(y)} gym sessions · ${(y / 40).toFixed(1)} full work weeks` };
}

// weekly rollover: contract consequences + AI report
function rollover() {
  const ws = weekStart(); if (S.week === ws) return;
  const prev = S.week; S.week = ws;
  if (prev) {
    const used = usedSince(prev, ws), c = S.contract;
    if (c) {
      const over = used - c.limit;
      if (c.nextBase) { c.base = c.nextBase; delete c.nextBase; }
      if (over > 0) { c.limit = Math.max(30, c.base - over); S.strict = Math.min(5, S.strict + 1); c.note = `❌ Broke contract by ${fmtM(over)}. This week's limit cut to ${fmtM(c.limit)} and the AI got stricter (${S.strict}/5).`; }
      else { c.limit = c.base; S.strict = Math.max(1, S.strict - 1); c.note = `✅ Kept last week's contract (${fmtM(used)}). AI eased up (${S.strict}/5).`; }
    }
    if (S.settings.weeklyReport && S.settings.apiKey) weeklyReport(prev, ws);
  }
  save();
}

// ---------- Gemini ----------
async function gem(input, sys, schema) {
  const { apiKey, model } = S.settings;
  if (!apiKey) throw Error('Add your free Gemini API key in Settings first.');
  const contents = input[0]?.role ? input : [{ role: 'user', parts: input }];
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ systemInstruction: { parts: [{ text: sys }] }, contents, generationConfig: { responseMimeType: 'application/json', responseSchema: schema, temperature: 0.8 } }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Error(j.error?.message || 'AI error ' + r.status);
  const t = (j.candidates?.[0]?.content?.parts || []).filter(p => !p.thought).map(p => p.text || '').join('');
  return JSON.parse(t);
}
const imgPart = d => ({ inline_data: { mime_type: 'image/jpeg', data: d.split(',')[1] } });

async function testKey() {
  try {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?pageSize=200&key=${encodeURIComponent(S.settings.apiKey)}`);
    const j = await r.json(); if (!r.ok) throw Error(j.error?.message || r.status);
    const names = j.models.filter(m => m.supportedGenerationMethods?.includes('generateContent')).map(m => m.name.replace('models/', ''));
    const ver = n => parseFloat(n.match(/gemini-([\d.]+)/)?.[1] || 0);
    const best = names.filter(n => /^gemini-[\d.]+-flash$/.test(n)).sort((a, b) => ver(b) - ver(a))[0] || names.find(n => n === 'gemini-flash-latest');
    if (best) { S.settings.model = best; save(); render(); }
    toast(`✅ Key works. Using ${S.settings.model}`, 4);
  } catch (e) { toast('❌ ' + e.message, 5); }
}

const PERSONAS = {
  coach: ['Coach', 'a supportive but firm life coach'],
  sergeant: ['Drill Sergeant', 'a loud, tough military drill sergeant (no profanity), short barked sentences'],
  parent: ['Disappointed Parent', 'a loving but deeply disappointed parent who uses gentle guilt trips'],
  gymbro: ['Gym Bro', 'a hype gym bro who says "bro" and relates everything to gains and discipline'],
  philosopher: ['Philosopher', 'a calm Stoic philosopher who quotes Marcus Aurelius and Seneca'],
  random: ['Random', ''],
};
function pickPersona() { let p = S.settings.persona; if (p === 'random') { const k = Object.keys(PERSONAS).filter(x => x !== 'random'); p = k[Math.floor(Math.random() * k.length)]; } return p; }

function ctx() {
  const open = S.tasks.filter(t => !t.done);
  const ev = (S.cal?.events || []).filter(e => { const t = new Date(e.start).getTime(); return t > now() - 6 * HOUR && t < now() + 2 * DAY; });
  const rated = S.sessions.filter(s => s.regret === 'worth' || s.regret === 'regret');
  const recent = S.sessions.slice(-10).map(s => `${s.app} ${s.min}m (${time(s.start)})${s.regret ? ' → ' + s.regret : ''}`);
  const today = S.attempts.filter(a => a.t >= startOfDay());
  return [
    `Now: ${new Date().toLocaleString()}`,
    `Goals: ${S.goals.join('; ') || 'none set'}`,
    `Strictness: ${S.strict}/5 (5 = very hard to convince)`,
    `Earned time bank: ${S.bank}m. Free allowance left today: ${freeLeft()}m. This week used: ${weekUsed()}m${S.contract ? ` of ${S.contract.limit}m contract limit` : ''}.`,
    `MAX YOU MAY GRANT NOW: ${maxGrant()} minutes.`,
    S.contract ? `Their weekly contract promise: "${S.contract.promise}"` : '',
    `Open tasks: ${open.map(t => t.title + (t.due ? ` (due ${t.due})` : '')).join('; ') || 'none'}`,
    `Calendar soon: ${ev.map(e => `${e.title} @ ${time(e.start)}`).join('; ') || 'nothing / not connected'}`,
    `Recent sessions: ${recent.join('; ') || 'none'}`,
    `They regretted ${rated.filter(s => s.regret === 'regret').length} of ${rated.length} rated past sessions.`,
    `Unlock attempts today: ${today.length} (resisted ${today.filter(a => a.resisted).length})`,
    `Messages their past self wrote for moments like this: ${S.future.join(' | ') || 'none'}`,
  ].filter(Boolean).join('\n');
}

// ---------- photos ----------
function takePhoto(max = 1024) {
  return new Promise((res, rej) => {
    const i = $('#cam'); i.value = '';
    i.onchange = async () => {
      const f = i.files[0]; if (!f) return rej(Error('No photo taken'));
      if (now() - f.lastModified > 3 * MIN) return rej(Error('📵 Photo must be taken live with the camera right now, not from your library.'));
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
function verify(task, after, before) {
  const sys = `You verify photo proof for a strict productivity app. Strictness ${S.strict}/5. Be skeptical: fail photos that don't clearly show the task done, photos of screens or other photos, stock-looking images, or unrelated scenes. ${before ? 'You get a BEFORE and an AFTER photo: they must show the same place and a clear, real improvement.' : ''}
If it passes, award screen-time minutes by real effort: tiny 5, small 10, medium 15-20, big (full workout, 1h homework, deep clean) 30-45, max 60. feedback: one short sentence.`;
  const parts = [{ text: `Task: ${task}` }];
  if (before) parts.push({ text: 'BEFORE photo:' }, imgPart(before), { text: 'AFTER photo:' });
  parts.push(imgPart(after));
  return gem(parts, sys, { type: 'OBJECT', properties: { pass: { type: 'BOOLEAN' }, feedback: { type: 'STRING' }, minutes: { type: 'INTEGER' } }, required: ['pass', 'feedback', 'minutes'] });
}

// ---------- gate (AI gatekeeper) ----------
function startGate(app) {
  clearInterval(cdTimer); closeModal();
  app = (app || 'an app').slice(0, 40);
  G = { app, p: pickPersona(), msgs: [{ role: 'user', text: `(I just tried to open ${app}. Start the conversation.)`, hidden: true }], phase: 'wait', card: null, busy: false, left: S.settings.delay,
    fm: S.future.length ? S.future[Math.floor(Math.random() * S.future.length)] : '' };
  S.attempts.push({ app, t: now() }); save(); tab = 'gate';
  if (nuked()) { G.phase = 'nuke'; return render(); }
  if (G.left <= 0) { G.phase = 'chat'; render(); return aiTurn(); }
  render();
  cdTimer = setInterval(() => {
    G.left--; const el = $('#cd'); if (el) el.textContent = G.left;
    if (G.left <= 0) { clearInterval(cdTimer); G.phase = 'chat'; render(); aiTurn(); }
  }, 1000);
}
async function aiTurn() {
  if (!G) return;
  G.busy = true; render();
  const g = G;
  const sys = `You are the gatekeeper of the user's personal screen-time blocker. They want to open ${g.app}. Personality: ${PERSONAS[g.p][1]}. Stay in character.
Your job: talk them out of it when it's a bad idea, and grant time only when it is genuinely reasonable (work done, a real earned break, a legit need like replying to someone). Check their mood: bored, stressed, procrastinating, avoiding a task? Name it kindly and suggest a better alternative. Use their goals, open tasks, calendar, past regrets and past-self messages against weak excuses. Don't cave to repeated begging. Strictness ${S.strict}/5.
Rules: never grant more than the MAX below. If MAX is 0 you cannot grant; instead you may offer a "challenge": a quick real-world task provable with ONE photo (e.g. 20 pushups selfie, cleared desk, a page of handwritten notes), rewarding 5-20 minutes. Prefer short grants (5-20m) unless clearly earned. Reply in 1-3 short sentences.
action: "talk" = keep chatting, "grant" = give minutes now, "deny" = firm no, "challenge" = offer the task with reward minutes.

USER DATA:
${ctx()}`;
  try {
    const contents = g.msgs.filter(m => !m.err).map(m => ({ role: m.role, parts: [{ text: m.text }] }));
    const r = await gem(contents, sys, { type: 'OBJECT', properties: { reply: { type: 'STRING' }, action: { type: 'STRING', enum: ['talk', 'grant', 'deny', 'challenge'] }, minutes: { type: 'INTEGER' }, challenge: { type: 'STRING' } }, required: ['reply', 'action'] });
    g.msgs.push({ role: 'model', text: r.reply });
    const mx = maxGrant();
    g.card = r.action === 'grant' && mx > 0 ? { type: 'grant', min: Math.max(1, Math.min(r.minutes || 5, mx)) }
      : r.action === 'challenge' && r.challenge ? { type: 'challenge', text: r.challenge, min: Math.max(1, Math.min(r.minutes || 10, 30)) } : null;
  } catch (e) { g.msgs.push({ role: 'model', text: '⚠️ ' + e.message, err: true }); }
  g.busy = false; if (G === g) render();
}
function gateSend() {
  const i = $('#gin'), t = i?.value.trim(); if (!t || !G || G.busy) return;
  G.msgs.push({ role: 'user', text: t }); G.card = null; aiTurn();
}
function acceptGrant() {
  const m = G.card.min; spend(m);
  S.sessions.push({ app: G.app, min: m, start: now(), regret: null });
  const a = S.attempts.at(-1); if (a) a.granted = m;
  save(); G = null; tab = 'home'; render(); runUnlock(m);
}
async function doChallenge() {
  const c = G.card;
  try {
    const img = await takePhoto(); G.busy = true; render();
    const v = await verify(c.text, img);
    if (v.pass) { S.bank += c.min; save(); G.msgs.push({ role: 'user', text: `(✅ Challenge done with photo proof: "${c.text}". +${c.min} min added to my bank.)` }); }
    else G.msgs.push({ role: 'user', text: `(❌ My challenge photo was rejected: ${v.feedback})` });
    G.card = null; toast(v.pass ? `✅ +${c.min} min` : '❌ ' + v.feedback, 4); await aiTurn();
  } catch (e) { if (G) G.busy = false; toast(e.message, 5); render(); }
}
function cancelGate() {
  clearInterval(cdTimer);
  if (G) { const a = S.attempts.at(-1); if (a && !a.granted) a.resisted = true; save(); }
  G = null; tab = 'home'; render(); toast('💪 Resisted. Nice.');
}

// ---------- tasks ----------
function addTask(title, due) {
  title = (title ?? $('#tt').value).trim(); if (!title) return;
  S.tasks.push({ id: uid(), title, due: due ?? $('#td')?.value ?? '', ba: !!$('#tb')?.checked, before: null, done: false });
  save(); render(); toast('Task added');
}
async function takeBefore(id) {
  const t = S.tasks.find(x => x.id === id);
  try { t.before = await takePhoto(640); save(); render(); toast('📸 Before photo saved'); } catch (e) { toast(e.message, 5); }
}
async function proveTask(id) {
  const t = S.tasks.find(x => x.id === id);
  try {
    const img = await takePhoto(); toast('🔍 Checking proof…', 30);
    const v = await verify(t.title, img, t.before);
    if (!v.pass) return toast('❌ ' + v.feedback, 6);
    const m = Math.max(1, Math.min(60, v.minutes || 10));
    Object.assign(t, { done: true, doneAt: now(), reward: m, before: null }); S.bank += m; save(); render();
    const a = active();
    if (a && !nuked()) modal(`<h3>✅ ${esc(v.feedback)}</h3><p>+${m} min earned.</p><p>Your ${esc(a.app)} session has ${remaining(a)}m left.</p>
      <button onclick="extend(${m})">Add ${m}m to session now</button><button class="ghost" onclick="closeModal()">Save to bank</button>`);
    else toast(`✅ +${m} min. ${v.feedback}`, 6);
  } catch (e) { toast(e.message, 6); }
}
function extend(m) {
  closeModal(); const a = active(); if (!a) return;
  m = Math.min(m, S.bank, weekLeft()); if (m <= 0) return toast('Weekly limit reached');
  S.bank -= m; a.min += m; save(); render(); runUnlock(remaining(a));
}
function delTask(id) { if (!confirm('Delete task?')) return; S.tasks = S.tasks.filter(t => t.id !== id); save(); render(); }

// ---------- calendar ----------
function calConnect() {
  if (!S.settings.gClientId) return toast('Add your Google Client ID in Settings first', 4);
  if (!window.google?.accounts?.oauth2) return toast('Google sign-in not loaded yet, try again', 4);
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
    save(); render(); toast('📅 Calendar synced');
  } catch (e) { toast('Calendar: ' + e.message, 5); }
}

// ---------- contract / nuclear / regret / goals / report ----------
function contractModal() {
  const c = S.contract;
  modal(`<h3>📜 Weekly contract</h3><p class="dim small">Go over your limit and next week's limit shrinks by the overage and the AI gets stricter. Keep it and the AI eases up.</p>
    <label>Max screen time per week (hours)</label><input id="ch" type="number" min="1" step="0.5" value="${c ? c.base / 60 : 7}">
    <label>Your promise</label><textarea id="cp" placeholder="This week I will...">${esc(c?.promise || '')}</textarea>
    ${c ? '<p class="dim small">Limit changes start next week. Promise updates now.</p>' : ''}
    <button onclick="signContract()">✍️ Sign</button><button class="ghost" onclick="closeModal()">Cancel</button>`);
}
function signContract() {
  const base = Math.round(+$('#ch').value * 60), promise = $('#cp').value.trim();
  if (!(base > 0)) return toast('Enter hours');
  if (S.contract) { S.contract.promise = promise; if (base !== S.contract.base) S.contract.nextBase = base; }
  else S.contract = { base, limit: base, promise, signedAt: now(), note: '' };
  save(); closeModal(); render(); toast('📜 Contract signed');
}
function nukeModal() {
  modal(`<h3>☢️ Nuclear lock</h3><p>No unlocks at all. The AI won't even talk. <b>Can't be undone.</b></p>
    ${[1, 2, 3, 4, 6, 8].map(h => `<button onclick="nuke(${h})">${h}h</button>`).join('')}
    <label>Or until</label><div class="row"><input id="nt" type="time"><button onclick="nukeUntil()">Lock</button></div>
    <button class="ghost wide" onclick="closeModal()">Cancel</button>`);
}
function nukeUntil() { const v = $('#nt').value; if (!v) return; const [h, m] = v.split(':'); let t = new Date().setHours(h, m, 0, 0); if (t < now()) t += DAY; nuke((t - now()) / HOUR); }
function nuke(h) {
  if (!confirm(`Lock everything for ${fmtM(h * 60)}? No way out.`)) return;
  closeModal(); S.nuclearUntil = now() + h * HOUR;
  const a = active(); if (a) a.min = Math.max(0, Math.floor((now() - a.start) / MIN));
  save(); render(); runUnlock(0);
}
function regretCheck() {
  if (!$('#modal').hidden || tab === 'gate') return;
  const pend = S.sessions.filter(s => s.regret == null && s.min > 0 && s.start + s.min * MIN < now());
  if (!pend.length) return;
  pend.slice(0, -1).forEach(s => s.regret = 'skipped');
  const s = pend.at(-1), i = S.sessions.indexOf(s);
  modal(`<h3>Quick check</h3><p>Was your ${s.min}m on <b>${esc(s.app)}</b> (${time(s.start)}) worth it?</p>
    <button onclick="setRegret(${i},'worth')">👍 Worth it</button><button class="danger" onclick="setRegret(${i},'regret')">👎 Regret it</button>`);
}
function setRegret(i, v) { S.sessions[i].regret = v; save(); closeModal(); render(); }
function editGoals() {
  modal(`<h3>🎯 Goals</h3><p class="dim small">One per line. The AI uses these against your excuses.</p><textarea id="gl">${esc(S.goals.join('\n'))}</textarea>
    <button onclick="S.goals=$('#gl').value.split('\\n').map(x=>x.trim()).filter(Boolean);save();closeModal();render()">Save</button><button class="ghost" onclick="closeModal()">Cancel</button>`);
}
async function weeklyReport(from = weekStart(), to = now()) {
  const ss = S.sessions.filter(s => s.start >= from && s.start < to), att = S.attempts.filter(a => a.t >= from && a.t < to);
  const done = S.tasks.filter(t => t.doneAt >= from && t.doneAt < to);
  const sum = `Unlocked sessions: ${ss.map(s => `${s.app} ${s.min}m ${new Date(s.start).toLocaleString([], { weekday: 'short', hour: 'numeric' })}${s.regret ? ' (' + s.regret + ')' : ''}`).join('; ') || 'none'}
Total: ${fmtM(ss.reduce((a, s) => a + s.min, 0))}${S.contract ? ` (contract limit ${fmtM(S.contract.limit)})` : ''}
Unlock attempts: ${att.length}, resisted: ${att.filter(a => a.resisted).length}
Tasks proven done: ${done.map(t => t.title).join('; ') || 'none'}
Goals: ${S.goals.join('; ') || 'none'}`;
  try {
    toast('📊 Writing report…', 20);
    const r = await gem([{ text: sum }], `You are ${PERSONAS[pickPersona()][1]}, acting as the user's productivity coach. Write a weekly report under 150 words: what went well, weak spots and patterns (times of day, apps, excuses), and one concrete plan for next week. Plain text, no markdown.`,
      { type: 'OBJECT', properties: { report: { type: 'STRING' } }, required: ['report'] });
    S.reports.unshift({ week: from, at: now(), text: r.report }); S.reports = S.reports.slice(0, 8); save(); render(); toast('📊 Report ready');
  } catch (e) { toast('Report: ' + e.message, 5); }
}

// ---------- backup ----------
function exportData() {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(S)], { type: 'application/json' }));
  a.download = `coopsclinch-backup-${dayKey()}.json`; a.click();
}
function importData(f) {
  if (!f) return; const r = new FileReader();
  r.onload = () => { try { const s = JSON.parse(r.result); S = { ...structuredClone(DEF), ...s, settings: { ...DEF.settings, ...s.settings } }; save(); render(); toast('Imported'); } catch { toast('Bad backup file'); } };
  r.readAsText(f);
}
function resetAll() { if (confirm('Erase ALL data?') && confirm('Really? This cannot be undone.')) { localStorage.removeItem(KEY); S = load(); render(); } }

// ---------- UI ----------
function modal(h) { $("#toast").hidden = true; const m = $("#modal"); m.innerHTML = `<div class="box">${h}</div>`; m.hidden = false; }
function closeModal() { $('#modal').hidden = true; }
let toastT;
function toast(t, s = 2.5) { const el = $('#toast'); el.textContent = t; el.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => el.hidden = true, s * 1000); }
function go(t) { tab = t; render(); }
const set = (k, v) => { S.settings[k] = v; save(); };

function homeV() {
  const a = active(), n = nuked(), lc = lifeCost(), open = S.tasks.filter(t => !t.done);
  const ev = (S.cal?.events || []).filter(e => dayKey(new Date(e.start)) === dayKey());
  const wkAtt = S.attempts.filter(x => x.t >= weekStart());
  const c = S.contract, pct = c ? Math.min(100, weekUsed() / c.limit * 100) : 0;
  return `
  ${!S.settings.apiKey ? `<div class="card warn">👋 Start in <a onclick="go('settings')">Settings</a>: add your free Gemini key and follow the setup guide.</div>` : ''}
  ${n ? `<div class="card nuke center"><h3>☢️ Nuclear lock</h3><p>Until <b>${time(S.nuclearUntil)}</b>. No unlocks. No deals.</p></div>` : `<button class="nukebtn" onclick="nukeModal()">☢️ Nuclear lock: I need to lock in</button>`}
  ${a ? `<div class="card ok"><b>${esc(a.app)}</b> unlocked: ${remaining(a)}m left</div>` : ''}
  <div class="stats">
    <div><b>${S.bank}m</b><span>earned bank</span></div>
    <div><b>${freeLeft()}m</b><span>free today</span></div>
    <div><b>${wkAtt.filter(x => x.resisted).length}/${wkAtt.length}</b><span>urges resisted</span></div>
  </div>
  <div class="card"><h3>⏳ Life cost</h3>
    <p>Last 7 days: <b>${fmtM(lc.wk)}</b> unlocked.</p>
    <p>At this pace: <b>${Math.round(lc.y)} hours a year</b></p><p class="dim">= ${lc.eq}</p></div>
  <div class="card"><h3>🎯 Goals</h3>${S.goals.length ? `<ul>${S.goals.map(g => `<li>${esc(g)}</li>`).join('')}</ul>` : '<p class="dim">No goals yet.</p>'}
    <button class="ghost sm" onclick="editGoals()">Edit goals</button></div>
  <div class="card"><h3>📋 Today</h3>
    ${open.length ? open.slice(0, 6).map(t => `<div class="item"><span>${esc(t.title)}${t.due ? ` <span class="dim small">${esc(t.due)}</span>` : ''}</span><button class="sm" onclick="go('tasks')">Prove</button></div>`).join('') : '<p class="dim">No open tasks.</p>'}
    ${ev.length ? `<p class="dim small" style="margin-top:10px">CALENDAR</p>${ev.map(e => `<div class="item"><span>${e.allDay ? '' : time(e.start) + ' · '}${esc(e.title)}</span><button class="ghost sm" onclick="addTask(${esc(JSON.stringify(e.title))},'${dayKey(new Date(e.start))}')">+ task</button></div>`).join('')}` : ''}
    ${S.settings.gClientId ? `<button class="ghost sm" onclick="calFetch()">📅 ${S.cal ? 'Refresh' : 'Connect'} calendar</button>` : ''}
  </div>
  <div class="card"><h3>📜 Weekly contract</h3>
    ${c ? `<p>${fmtM(weekUsed())} / ${fmtM(c.limit)} this week · AI strictness ${S.strict}/5</p><div class="bar ${pct >= 100 ? 'over' : ''}"><i style="width:${pct}%"></i></div>
      ${c.promise ? `<p>“${esc(c.promise)}”</p>` : ''}${c.note ? `<p class="small">${esc(c.note)}</p>` : ''}
      <button class="ghost sm" onclick="contractModal()">Edit</button>`
      : `<p class="dim">Sign a weekly limit. Break it and next week gets tighter.</p><button class="sm" onclick="contractModal()">Sign contract</button>`}
  </div>
  ${S.settings.weeklyReport ? `<div class="card"><h3>📊 Weekly AI report</h3>
    ${S.reports[0] ? `<p class="dim small">Week of ${new Date(S.reports[0].week).toLocaleDateString()}</p><p>${esc(S.reports[0].text)}</p>` : '<p class="dim">Arrives every Monday.</p>'}
    <button class="ghost sm" onclick="weeklyReport()">Report on this week so far</button></div>` : ''}`;
}

function tasksV() {
  const open = S.tasks.filter(t => !t.done), done = S.tasks.filter(t => t.done).sort((a, b) => b.doneAt - a.doneAt).slice(0, 10);
  return `<div class="card"><h3>➕ New task</h3>
    <input id="tt" placeholder="e.g. Leg day workout, Math homework, Clean room" onkeydown="if(event.key==='Enter')addTask()">
    <input id="td" type="date">
    <label class="chk"><input id="tb" type="checkbox">Before & after photos (chores, cleaning)</label>
    <button onclick="addTask()">Add task</button></div>
  <div class="card"><h3>To do</h3>
    ${open.length ? open.map(t => `<div class="item"><span>${esc(t.title)}${t.due ? `<br><span class="dim small">due ${esc(t.due)}</span>` : ''}${t.ba ? `<br><span class="dim small">${t.before ? '✓ before photo taken' : 'needs before photo'}</span>` : ''}</span>
      <span class="acts">${t.ba && !t.before ? `<button class="sm" onclick="takeBefore('${t.id}')">📸 Before</button>` : `<button class="sm" onclick="proveTask('${t.id}')">📸 Prove done</button>`}
      <button class="ghost sm" onclick="delTask('${t.id}')">🗑</button></span></div>`).join('') : '<p class="dim">Nothing yet. Add tasks to earn screen time.</p>'}
    <p class="dim small">Proof must be a live camera photo. The AI checks it and pays minutes into your bank based on effort.</p></div>
  ${done.length ? `<div class="card"><h3>Done</h3>${done.map(t => `<div class="item"><span class="done">${esc(t.title)}</span><span class="dim small">+${t.reward}m</span></div>`).join('')}</div>` : ''}`;
}

function gateV() {
  if (!G) return `<div class="card"><h3>🚪 Gate</h3><p class="dim">Your Shortcuts automation opens this page when you open a blocked app. Test it here:</p>
    <input id="tapp" placeholder="App name, e.g. TikTok"><button onclick="startGate($('#tapp').value||'TikTok')">Try to unlock</button>
    <p class="dim small">Can grant up to ${maxGrant()}m right now.</p></div>`;
  if (G.phase === 'nuke') return `<div class="card nuke center"><h2>☢️ Locked</h2><p>Nuclear lock until <b>${time(S.nuclearUntil)}</b>.</p><p>No unlocks, no deals. Close ${esc(G.app)} and get back to it.</p><button class="ghost" onclick="cancelGate()">OK</button></div>`;
  if (G.phase === 'wait') return `<div class="center wait"><p class="dim">Opening ${esc(G.app)}…</p><div id="cd" class="big">${G.left}</div>
    <p>Breathe. Do you actually need this right now?</p>
    ${G.fm ? `<blockquote>“${esc(G.fm)}”<br><small class="dim">— past you</small></blockquote>` : ''}
    <button class="ghost wide" onclick="cancelGate()">Never mind, back to work 💪</button></div>`;
  const c = G.card;
  return `<div class="gatehead"><b>🚪 ${esc(G.app)}</b><span class="dim small">${PERSONAS[G.p][0]} · max ${maxGrant()}m</span></div>
  <div id="chat">${G.msgs.filter(m => !m.hidden).map(m => `<div class="msg ${m.text.startsWith('(') ? 'sys' : m.role}">${esc(m.text)}</div>`).join('')}${G.busy ? '<div class="msg model dim">…</div>' : ''}</div>
  ${c?.type === 'grant' ? `<div class="card ok"><b>Granted ${c.min} min</b><br><button onclick="acceptGrant()">🔓 Unlock ${c.min}m</button><button class="ghost" onclick="cancelGate()">Actually, no thanks 💪</button></div>` : ''}
  ${c?.type === 'challenge' ? `<div class="card"><b>Challenge:</b> ${esc(c.text)} → <b>+${c.min}m</b><br><button onclick="doChallenge()">📸 Prove it</button></div>` : ''}
  <div class="row"><input id="gin" placeholder="Make your case…" ${G.busy ? 'disabled' : ''} onkeydown="if(event.key==='Enter')gateSend()"><button onclick="gateSend()" ${G.busy ? 'disabled' : ''}>Send</button></div>
  <button class="ghost wide" onclick="cancelGate()">I'll get back to work 💪</button>`;
}

function settingsV() {
  const st = S.settings, site = location.origin + location.pathname;
  return `<div class="card"><h3>🤖 AI (free Gemini)</h3>
    <label>Gemini API key, free at <a href="https://aistudio.google.com/apikey" target="_blank">aistudio.google.com/apikey</a></label>
    <input type="password" value="${esc(st.apiKey)}" onchange="set('apiKey',this.value.trim())" placeholder="Paste key">
    <button class="sm" onclick="testKey()">Test key + pick best model</button>
    <label>Model</label><input value="${esc(st.model)}" onchange="set('model',this.value.trim())">
    <label>Gatekeeper personality</label><select onchange="set('persona',this.value)">${Object.entries(PERSONAS).map(([k, v]) => `<option value="${k}" ${st.persona === k ? 'selected' : ''}>${v[0]}</option>`).join('')}</select>
  </div>
  <div class="card"><h3>⏱ Rules</h3>
    <label>Free minutes per day (before you must earn time)</label><input type="number" min="0" value="${st.dailyFree}" onchange="set('dailyFree',Math.max(0,+this.value))">
    <label>Wait before the AI chat (seconds)</label><input type="number" min="0" value="${st.delay}" onchange="set('delay',Math.max(0,+this.value))">
    <label class="chk"><input type="checkbox" ${st.weeklyReport ? 'checked' : ''} onchange="set('weeklyReport',this.checked);render()">Weekly AI report</label>
  </div>
  <div class="card"><h3>💌 Messages to future you</h3><p class="dim small">Write these when you're motivated. One per line. Shown when you try to unlock, and the AI uses them.</p>
    <textarea onchange="S.future=this.value.split('\\n').map(x=>x.trim()).filter(Boolean);save()" placeholder="You said you'd make varsity. Scrolling won't get you there.">${esc(S.future.join('\n'))}</textarea></div>
  <div class="card"><h3>🔗 Connections</h3>
    <label>Shortcut name for unlocking</label><input value="${esc(st.shortcut)}" onchange="set('shortcut',this.value.trim())">
    <button class="ghost sm" onclick="runUnlock(0)">Test: run Unlock (0 min)</button>
    <label>Google Calendar OAuth Client ID (optional)</label><input value="${esc(st.gClientId)}" onchange="set('gClientId',this.value.trim());render()" placeholder="xxxx.apps.googleusercontent.com">
  </div>
  <div class="card"><details><summary>📖 Setup guide (iPhone blocker)</summary>
    <p><b>1. Open this site in Safari.</b> Share → Add to Home Screen. Turn <b>OFF “Open as Web App”</b> if it shows, so the icon and the blocker share the same data.</p>
    <p><b>2. Shortcut “${esc(st.shortcut)}”</b> (Shortcuts app → +):</p>
    <ol><li>Tap ⓘ (shortcut details) → set it to receive <b>Text</b> input. If there's no input: <b>Continue</b>.</li>
      <li>Add <b>Adjust Date</b>: <i>Add</i> [Shortcut Input] <i>minutes</i> to <b>Current Date</b>.</li>
      <li>Add <b>Save File</b>: save [Adjusted Date] to folder <b>Shortcuts</b>, subpath <code>lockin.txt</code>, <i>Ask Where to Save</i> OFF, <i>Overwrite</i> ON.</li>
      <li>Name it <b>${esc(st.shortcut)}</b>. Tap “Test: run Unlock” above once so the file exists.</li></ol>
    <p><b>3. Automation</b> (Shortcuts → Automation → + → App): pick TikTok, Instagram, etc. → <i>Is Opened</i> → <b>Run Immediately</b> → New Blank Automation:</p>
    <ol><li><b>Get File</b> from Shortcuts folder, path <code>lockin.txt</code> (Error If Not Found: OFF).</li>
      <li><b>Get Dates from</b> [File].</li>
      <li><b>If</b> [Current Date] <i>is after</i> [Dates]:</li>
      <li>  → <b>Open URLs</b>: <code>${esc(site)}?gate=Social</code></li>
      <li><b>End If</b>.</li></ol>
    <p class="dim small">Want the AI to know which app? Make one automation per app and change <code>?gate=TikTok</code> etc.</p>
    <p><b>4. Calendar (optional):</b> console.cloud.google.com → new project → enable <i>Google Calendar API</i> → OAuth consent screen (External, add yourself as test user) → Credentials → OAuth client ID → Web application → Authorized JavaScript origin <code>${esc(location.origin)}</code> → paste Client ID above.</p>
    <p class="dim small">Honest limit: you can switch off the automation in Settings. Pair it with a Screen Time passcode someone else sets for extra lock.</p>
  </details></div>
  <div class="card"><h3>💾 Data</h3><p class="dim small">Everything is saved only on this phone (Safari). Back up sometimes.</p>
    <button class="ghost sm" onclick="exportData()">Export backup</button><button class="ghost sm" onclick="$('#imp').click()">Import</button><button class="danger sm" onclick="resetAll()">Reset all</button></div>`;
}

function render() {
  rollover();
  $('#view').innerHTML = { home: homeV, tasks: tasksV, gate: gateV, settings: settingsV }[tab]();
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
  const ch = $('#chat'); if (ch) ch.scrollTop = ch.scrollHeight;
  if (tab === 'gate' && G && !G.busy) $('#gin')?.focus();
  regretCheck();
}

// ---------- init ----------
document.querySelectorAll('#tabs button').forEach(b => b.onclick = () => go(b.dataset.tab));
setInterval(() => { if (tab === 'home' && $('#modal').hidden && document.activeElement.tagName !== 'INPUT') render(); }, 30000);
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
const q = new URLSearchParams(location.search).get('gate');
if (q) { history.replaceState(null, '', location.pathname); startGate(q); } else render();
