import { Avatar } from './avatar.js?v=4';
import { keyframes } from './lipsync.js';

const $ = (id) => document.getElementById(id);
const log = $('log'), statusEl = $('status'), micBtn = $('mic'), interimEl = $('interim');
// ---------------------------------------------------------------- session
// Each visitor's chat with Joi is kept in their own browser, so she remembers
// them next time: the recent turns, plus short notes about them that the server
// condenses from older turns (/remember) and gets back with every reply.
// Nothing is stored on the server. "Forget me" clears it.
const SESSION_KEY = 'joi-session', KEEP_TURNS = 200, WINDOW = 12;
const session = (() => {
  try {
    const s = JSON.parse(localStorage.getItem(SESSION_KEY));
    if (s && Array.isArray(s.history)) return { history: s.history, memory: String(s.memory || ''), remembered: s.remembered | 0 };
  } catch { /* none yet, or unreadable */ }
  return { history: [], memory: '', remembered: 0 };
})();
const history = session.history;
let trimmed = 0; // turns dropped from the front so far this visit
let account = null; // the signed-in Google user (Firebase), or null
function saveSession() {
  if (account) return; // signed in: the server keeps the chat
  const extra = history.length - KEEP_TURNS;
  if (extra > 0) { history.splice(0, extra); trimmed += extra; session.remembered = Math.max(0, session.remembered - extra); }
  try { localStorage.setItem(SESSION_KEY, JSON.stringify(session)); } catch { /* storage full or blocked */ }
}

let state = 'idle';

const avatar = new Avatar($('avatar'));
window.joi = { avatar };
// On phones and tablets held upright the chat panel sits over the bottom of the screen: tell the avatar
// how much, so it frames her above it.
function fitAvatar() {
  const top = $('panel').getBoundingClientRect().top;
  avatar.setCover(matchMedia('(max-width: 1100px) and (orientation: portrait)').matches ? Math.max(0, 1 - top / innerHeight) : 0);
}
addEventListener('resize', fitAvatar);
new ResizeObserver(fitAvatar).observe($('panel'));
fitAvatar();
// ---------------------------------------------------------------- loading bar
// The avatar (~38 MB) and Joi's voice model (~90 MB) both download before she
// can talk; the bar weighs each by its size.
const loadState = { avatar: 0, voice: 0, avatarDone: false, voiceDone: false };
function showLoad() {
  if (!$('loader')) return;
  const { avatar: a, voice: v } = loadState;
  const pct = Math.round((voiceMode === 'kokoro' ? a * 0.3 + v * 0.7 : a) * 100);
  $('loadbar').style.width = `${pct}%`;
  $('loader').setAttribute('aria-valuenow', pct);
  $('loadtext').textContent = !loadState.avatarDone ? `Loading Joi… ${pct}%`
    : v < 1 ? `Loading Joi's voice… ${pct}%` : 'Warming up her voice…';
  if (loadState.avatarDone && loadState.voiceDone) {
    $('loadbar').style.width = '100%';
    $('loader').classList.add('done');
    if (!avatar.entered) avatar.enter();
    setTimeout(() => $('loader')?.remove(), 700);
  }
}
// Lighting, as in Mira's studio: studio, warm or night, kept in this browser.
const LIGHTS = ['studio', 'warm', 'night'];
let light = Math.max(0, LIGHTS.indexOf(localStorage.getItem('joi-light')));
function setLight(n) {
  light = n;
  document.documentElement.dataset.light = n;
  if (avatar.rig) avatar.rig.view.light = n;
  const name = LIGHTS[n];
  $('light').title = `Lighting: ${name}`;
  $('light').setAttribute('aria-label', `Change lighting (${name})`);
  localStorage.setItem('joi-light', name);
}
$('light').onclick = () => setLight((light + 1) % LIGHTS.length);
setLight(light);

// Background behind Joi: her room, kitchen, bedroom, gym or backyard (kept in this browser),
// shown in the morning, day, twilight or night version for the time in Los Angeles right now.
const SCENES = ['room', 'kitchen', 'bedroom', 'gym', 'backyard'];
// Rough LA sunrise and sunset by month, in local clock hours (daylight saving included).
const SUNRISE = [6.95, 6.75, 7.1, 6.5, 6.0, 5.7, 5.85, 6.25, 6.65, 7.0, 6.45, 6.85];
const SUNSET = [17.15, 17.65, 19.05, 19.5, 19.9, 20.1, 20.1, 19.7, 19.1, 18.45, 16.95, 16.75];
function laTime() {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', month: 'numeric', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' })
    .formatToParts(new Date());
  const get = (t) => Number(parts.find((p) => p.type === t).value);
  const month = get('month') - 1, hour = get('hour') + get('minute') / 60;
  const rise = SUNRISE[month], set = SUNSET[month];
  if (hour >= rise - 0.5 && hour < rise + 2.5) return 'morning';
  if (hour >= rise + 2.5 && hour < set - 0.5) return 'day';
  if (hour >= set - 0.5 && hour < set + 1) return 'twilight';
  return 'night';
}
let scene = Math.max(0, SCENES.indexOf(localStorage.getItem('joi-scene')));
function showBackground() {
  const name = SCENES[scene], when = laTime(), src = `bg/${name}-${when}.jpg`;
  const bg = $('bg');
  if (!bg.src.endsWith(src)) {
    const next = new Image();  // load first so the old picture stays until the new one is ready
    next.onload = () => { bg.src = src; };
    next.src = src;
  }
  $('scene').title = `Background: ${name} (${when} in LA)`;
  $('scene').setAttribute('aria-label', `Change background (${name}, ${when})`);
}
function setScene(n) {
  scene = n;
  localStorage.setItem('joi-scene', SCENES[n]);
  showBackground();
}
$('scene').onclick = () => setScene((scene + 1) % SCENES.length);
setScene(scene);
setInterval(showBackground, 60000);

// VR on Meta Quest (WebXR): Joi life-size in stereo 3D, her room on a big screen
// behind her. Pull a trigger (or pinch) to talk; press the headset's menu button to leave.
async function showVR() {
  if (!avatar.canVR()) return;
  try { if (await navigator.xr.isSessionSupported('immersive-vr')) $('vr').hidden = false; } catch { /* no VR here */ }
}
$('vr').onclick = async () => {
  if (avatar.inVR()) { avatar.exitVR(); return; }
  try {
    const session = await avatar.enterVR(() => { $('vr').textContent = 'VR'; });
    $('vr').textContent = 'Exit';
    session.addEventListener('select', () => micBtn.click());
  } catch (e) { addMsg('error', `Couldn't start VR: ${e.message || e}`); }
};

avatar.load((f) => { loadState.avatar = f; showLoad(); })
  .then(() => { setLight(light); avatar.rig.view.backdrop = $('bg'); loadState.avatar = 1; loadState.avatarDone = true; showLoad(); showVR(); })
  .catch((e) => {
    console.error(e);
    $('loadtext').textContent = "Joi's avatar couldn't load. Please reload the page.";
  });

function setState(s) {
  state = s;
  statusEl.textContent = s;
  statusEl.className = `status ${s}`;
  micBtn.classList.toggle('on', s === 'listening');
  avatar.setMood(s);
}

function addMsg(role, text = '') {
  const el = document.createElement('div');
  el.className = `msg ${role}`;
  el.textContent = text;
  log.append(el);
  log.scrollTop = log.scrollHeight;
  return el;
}
// Where she left off: the last messages from this visitor's earlier visits.
for (const t of history.slice(-30)) addMsg(t.role, t.content);
if (history.length) addMsg('note', 'Earlier chats — Joi remembers you.');
$('forget').onclick = async () => {
  if (!confirm('Forget your chats? Joi won\'t remember you after this.')) return;
  if (account) {
    const server = await serverCheck;
    const r = server && await fetch(server + '/forget', { method: 'POST', body: JSON.stringify({ token: await account.getIdToken() }) }).catch(() => null);
    if (!r?.ok) { addMsg('error', "Couldn't reach the server to forget your chats. Try again in a moment."); return; }
  }
  localStorage.removeItem(SESSION_KEY);
  history.length = 0; session.memory = ''; session.remembered = 0;
  log.replaceChildren();
};

// ---------------------------------------------------------------- voice out
// Joi speaks with Kokoro's "Heart" voice, a natural open voice model running in
// this browser (voice.js); on the local server, ElevenLabs takes over when it is
// configured. There is no robotic fallback: if a sentence can't be voiced (Kokoro
// speaks English only, or it failed to load), Joi answers in text alone.
const VOICE = 'af_heart'; // Kokoro's "Heart": warm, American
const latin = (text) => !/[^\u0000-ɏ -⁯€]/.test(text);

// iPhones only let a page play sound once the visitor has touched it, and only
// if the audio is started (or at least unlocked) inside that touch. So the
// audio context is created and woken by the first tap or key press, with a
// moment of silence played to unlock it. Asking for 'playback' while she
// speaks also lets her be heard when the phone's ring/silent switch is on
// silent; it goes back to 'auto' while the microphone listens.
let audioCtx = null;
function audioContext() {
  audioCtx ||= new (window.AudioContext || window.webkitAudioContext)();
  return audioCtx;
}
function audioSession(type) {
  try { if (navigator.audioSession) navigator.audioSession.type = type; } catch {}
}
function unlockAudio() {
  const ctx = audioContext();
  if (ctx.state !== 'running') ctx.resume().catch(() => {});
  const src = ctx.createBufferSource();
  src.buffer = ctx.createBuffer(1, 1, 22050);
  src.connect(ctx.destination);
  src.start(0);
}
for (const type of ['pointerdown', 'touchend', 'keydown', 'click']) {
  addEventListener(type, unlockAudio, { capture: true, passive: true });
}

const APPLE = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
// Kokoro (~90 MB) and the head (~37 MB) together don't fit in an iPhone's
// memory, so on iPhones and iPads Joi speaks with the device's own voice and
// her lips follow the words (see speakNative). ?kokoro forces Kokoro anyway.
const FORCE_KOKORO = new URLSearchParams(location.search).has('kokoro');
const PHONE_VOICE = APPLE && 'speechSynthesis' in window && !FORCE_KOKORO;
// Which voice Joi speaks with, chosen once her reply server has answered:
// 'fish'   Fish Audio through her reply server (POST /speak), with word timings;
// 'phone'  the device's own voice (iPhones and iPads, when Fish isn't available);
// 'kokoro' Kokoro in this browser (computers, when Fish isn't available, or ?kokoro).
let voiceMode = null;

// Fish Audio voices a visitor can choose for Joi (young female voices from
// Fish Audio's public library); the first is hers by default. The choice is
// kept in this browser.
const FISH_VOICES = [
  ['df5c6c19dca944918dcbd6f1368fd02f', 'Soft and playful: breathy, gentle'],
  ['98655a12fa944e26b274c535e5e03842', 'E-girl: cute and chatty'],
  ['1df12c4bb692423283fde2bdc7f84093', 'Cute anime girl: young and conversational'],
  ['133a046721784ebca050f078296087dd', 'Anime girl: soft, warm and playful'],
  ['d8f3b4c1199f4568a767ec54112d2b17', 'Anime girl: classic'],
  ['f88f4a28bb1d4cd7b34bc191b2202eb5', 'Lively anime girl: bright and expressive'],
  ['9b4e0135d3ca479bb4f7c919c947d073', 'Soft e-girl: soft and warm'],
  ['381b75513ffd4616a96f8a7fca6e3d5f', 'Soft girl: very soft and breathy'],
  ['3b3698528082474791f9dd22f024fd3c', 'Relaxed girl: casual and friendly'],
  ['2a9605eeafe84974b5b20628d42c0060', 'Calm young woman: smooth and thoughtful'],
  ['57d4a7fa3d944ca5b2407f916ce5f4d5', 'Warm young woman: gentle and sincere'],
  ['b545c585f631496c914815291da4e893', 'Friendly woman: bright and clear'],
];
let fishVoice = localStorage.getItem('joi-voice') || FISH_VOICES[0][0];
if (!FISH_VOICES.some(([id]) => id === fishVoice)) fishVoice = FISH_VOICES[0][0];

// The device's voice: a natural-sounding female English voice when there is one.
let nativeVoice = null;
function pickVoice() {
  const all = speechSynthesis.getVoices().filter((v) => /^en[-_]/i.test(v.lang));
  const names = ['Ava', 'Samantha', 'Allison', 'Susan', 'Zoe', 'Nicky', 'Serena', 'Karen', 'Moira', 'Tessa', 'Kate'];
  const score = (v) => {
    const i = names.findIndex((n) => v.name.includes(n));
    return (i < 0 ? 0 : 100 - i) + (/premium/i.test(v.name) ? 40 : /enhanced/i.test(v.name) ? 20 : 0) + (/en[-_]US/i.test(v.lang) ? 5 : 0);
  };
  nativeVoice = all.sort((a, b) => score(b) - score(a))[0] || null;
}
if (PHONE_VOICE) { pickVoice(); speechSynthesis.addEventListener?.('voiceschanged', pickVoice); }
// iOS speaks only after a touch has started speech once: say nothing on the first touch.
let nativeUnlocked = false;
function unlockNative() {
  if (!PHONE_VOICE || nativeUnlocked) return;
  nativeUnlocked = true;
  const u = new SpeechSynthesisUtterance(' ');
  u.volume = 0;
  speechSynthesis.speak(u);
}
for (const type of ['pointerdown', 'touchend', 'keydown', 'click']) {
  addEventListener(type, unlockNative, { capture: true, passive: true });
}

// Lip sync from text, for the device voice (which gives no sound to measure):
// each letter becomes a mouth shape, spread over the word as it is spoken.
const LETTER = { a: 'aa', e: 'e', i: 'i', y: 'i', o: 'o', u: 'u', w: 'u', m: 'mbp', b: 'mbp', p: 'mbp', f: 'fv', v: 'fv',
  t: 'tdn', d: 'tdn', n: 'tdn', l: 'tdn', s: 's', z: 's', c: 's', x: 's', j: 'sh', k: 'k', g: 'k', q: 'k', h: 'k', r: 'er' };
const PAIRS = { th: 'th', sh: 'sh', ch: 'sh', ee: 'i', oo: 'u', ou: 'o', ow: 'o', ai: 'e', ay: 'e', ea: 'i', ph: 'fv', ng: 'k' };
function wordShapes(word) {
  const w = word.toLowerCase().replace(/[^a-z]/g, ''), out = [];
  for (let i = 0; i < w.length; i++) {
    const pair = PAIRS[w.slice(i, i + 2)];
    if (pair) { out.push(pair); i++; } else if (LETTER[w[i]]) out.push(LETTER[w[i]]);
  }
  // A silent final e.
  if (w.length > 2 && w.endsWith('e') && out.at(-1) === 'e') out.pop();
  return out;
}
// Fish Audio's word timings: [[word, start, end], ...] in seconds.
function wordKeys(words) {
  const keys = [{ t: 0, shape: 'rest', w: 1 }];
  words.forEach(([word, start, end], n) => {
    const shapes = wordShapes(word);
    if (!shapes.length || !(end > start)) return;
    const step = (end - start) / shapes.length;
    shapes.forEach((shape, i) => keys.push({ t: start + step * (i + 0.5), shape, w: shape === 'tdn' || shape === 'k' ? 0.7 : 1 }));
    const next = words[n + 1];
    if (!next || next[1] - end > 0.15) keys.push({ t: end + 0.06, shape: 'rest', w: 1 });
  });
  return keys.sort((a, b) => a.t - b.t);
}
const SECS_PER_SHAPE = 0.072;  // at the voice's normal rate
function textKeys(words, from, t0) {
  const keys = [{ t: t0, shape: 'rest', w: 1 }];
  let t = t0 + 0.03;
  for (const word of words.slice(from)) {
    for (const shape of wordShapes(word)) { keys.push({ t, shape, w: shape === 'tdn' || shape === 'k' ? 0.7 : 1 }); t += SECS_PER_SHAPE; }
    if (/[,.;:!?]$/.test(word)) { keys.push({ t: t + 0.05, shape: 'rest', w: 1 }); t += 0.25; } else t += 0.03;
  }
  keys.push({ t: t + 0.1, shape: 'rest', w: 1 });
  return keys;
}

// Split text into pieces of at most max characters, at commas or other pauses
// when possible, else between words.
function splitForVoice(text, max) {
  const out = [];
  let rest = text.trim();
  while (rest.length > max) {
    const head = rest.slice(0, max + 1);
    let cut = Math.max(head.lastIndexOf(', '), head.lastIndexOf('; '), head.lastIndexOf(': '), head.lastIndexOf(' - '));
    if (cut < max * 0.4) cut = head.lastIndexOf(' ');
    if (cut <= 0) cut = max;
    out.push(rest.slice(0, cut + 1).trim());
    rest = rest.slice(cut + 1).trim();
  }
  if (rest) out.push(rest);
  return out;
}

class Speaker {
  constructor() {
    this.queue = [];
    this.busy = false;
    this.useServerTTS = false;
    this.ctx = null;
    this.onIdle = () => {};
    this.gen = 0;
    this.kokoro = { state: 'off', worker: null, pending: new Map(), next: 0 };
    // After the page's other code has run (serverCheck is defined below).
    setTimeout(() => this.chooseVoice(), 0);
  }

  async chooseVoice() {
    const server = await serverCheck;
    if (server && serverSpeech.has(server) && !FORCE_KOKORO) { voiceMode = 'fish'; this.server = server; }
    else if (PHONE_VOICE) voiceMode = 'phone';
    else { voiceMode = 'kokoro'; showLoad(); this.startKokoro(); return; }
    loadState.voice = 1; loadState.voiceDone = true; showLoad();
    if (voiceMode === 'fish') showVoicePicker();
  }

  // Fish Audio, from her reply server: the sentence's audio and the time of
  // each word. Her lips follow the words, with the shapes inside each word
  // spread over its length.
  async fishAudio(text) {
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), 25000);
    try {
      const r = await fetch(this.server + '/speak', { method: 'POST', body: JSON.stringify({ text, voice: fishVoice }), signal: stop.signal });
      const data = await r.json();
      if (!r.ok || !data.audio) throw new Error(data.error || `voice ${r.status}`);
      const bytes = Uint8Array.from(atob(data.audio), (c) => c.charCodeAt(0));
      this.ctx ||= audioContext();
      const buf = await this.ctx.decodeAudioData(bytes.buffer);
      buf.lipKeys = wordKeys(data.words || []);
      return buf;
    } finally {
      clearTimeout(timer);
    }
  }

  showVoiceStatus(text) {
    if (!text) return;
    const el = document.createElement('div');
    el.className = 'msg error';
    el.textContent = text;
    log.append(el);
  }

  // Load Kokoro in the background; until it is ready, the built-in voice speaks.
  startKokoro() {
    const k = this.kokoro;
    if (k.worker) return;
    const gpu = new URLSearchParams(location.search).has('gpu') ? '&gpu' : '';
    k.worker = new Worker(new URL(`./voice.js?v=1${gpu}`, import.meta.url), { type: 'module' });
    k.state = 'loading';
    k.worker.onmessage = ({ data }) => {
      if (typeof data.progress === 'number') {
        loadState.voice = Math.min(data.progress, 0.99); showLoad();
      } else if (data.ready) {
        k.state = 'ready';
        loadState.voice = 1; loadState.voiceDone = true; showLoad();
      } else if (data.failed) {
        this.voiceFailed(data.failed);
      } else if (k.pending.has(data.id)) {
        const { resolve, reject } = k.pending.get(data.id);
        k.pending.delete(data.id);
        data.error ? reject(new Error(data.error)) : resolve(data);
      }
    };
    k.worker.onerror = (e) => {
      this.voiceFailed(e.message);
      for (const { reject } of k.pending.values()) reject(new Error('voice worker failed'));
      k.pending.clear();
    };
    k.worker.postMessage({ load: true });
  }

  voiceFailed(why) {
    console.warn("Joi's voice failed to load:", why);
    const k = this.kokoro;
    if (k.state === 'failed') return;
    k.state = 'failed';
    k.worker?.terminate();
    loadState.voiceDone = true; showLoad();
    this.showVoiceStatus(`Joi's voice couldn't load in this browser (${why || 'unknown error'}), so she'll answer in text. Reloading the page may help.`);
  }

  kokoroPart(text, voice) {
    const k = this.kokoro;
    const id = ++k.next;
    return new Promise((resolve, reject) => {
      // If the phone stops the voice without a word (out of memory), don't wait forever.
      const timer = setTimeout(() => { k.pending.delete(id); reject(new Error('the voice stopped answering')); }, 60000);
      k.pending.set(id, { resolve: (v) => { clearTimeout(timer); resolve(v); }, reject: (e) => { clearTimeout(timer); reject(e); } });
      k.worker.postMessage({ id, text, voice });
    });
  }

  // Text too long for one go is voiced in pieces and joined: the voice model
  // needs memory in proportion to the length of what it says, and phones have
  // little to spare (say() already splits sentences, so this is rare).
  async kokoroAudio(text, voice) {
    const parts = splitForVoice(text, APPLE ? 70 : 180);
    const got = [];
    for (const part of parts) got.push(await this.kokoroPart(part, voice));
    const rate = got[0].rate;
    const audio = new Float32Array(got.reduce((n, g) => n + g.audio.length, 0));
    const phones = [];
    let at = 0;
    for (const g of got) {
      audio.set(g.audio, at);
      const shift = at / rate;
      for (let i = 0; i < (g.phones?.length ?? 0); i += 3) phones.push(g.phones[i], +(g.phones[i + 1] + shift).toFixed(4), +(g.phones[i + 2] + shift).toFixed(4));
      at += g.audio.length;
    }
    this.ctx ||= audioContext();
    const buf = this.ctx.createBuffer(1, audio.length, rate);
    buf.copyToChannel(audio, 0);
    // The timing of each sound, for the lips.
    if (phones?.length) buf.lipKeys = keyframes(phones);
    return buf;
  }

  async elevenLabsAudio(text) {
    const r = await fetch('api/tts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }) });
    if (!r.ok) throw new Error(`tts ${r.status}`);
    this.ctx ||= audioContext();
    return this.ctx.decodeAudioData(await r.arrayBuffer());
  }

  // Audio for each sentence starts generating as soon as the sentence is
  // queued, so the next one is ready while the current one plays.
  // moves: gestures to make as the sentence starts (see avatar.gesture).
  say(text, moves = []) {
    // Long sentences go in shorter pieces (see splitForVoice), each played as
    // soon as it is ready.
    splitForVoice(text, APPLE ? 70 : 180).forEach((part, i) => this.sayPart(part, i ? [] : moves));
  }

  sayPart(text, moves) {
    let audio = null;
    if (this.useServerTTS) audio = this.elevenLabsAudio(text);
    else if (voiceMode === 'fish') {
      // If Fish fails for a sentence, fall back to the other voices.
      audio = this.fishAudio(text).catch((e) => {
        console.warn('Fish Audio failed for this sentence:', e);
        if (PHONE_VOICE) return 'native';
        if (this.kokoro.state === 'ready' && latin(text)) return this.kokoroAudio(text, VOICE);
        throw e;
      });
    } else if (this.kokoro.state === 'ready' && latin(text)) audio = this.kokoroAudio(text, VOICE);
    audio?.catch(() => {}); // handled when played
    this.queue.push({ text, audio, moves, native: voiceMode === 'phone' });
    if (!this.busy) this.next();
  }

  stop() {
    this.gen++;
    this.queue = [];
    try { this.source?.stop(); } catch {}
    if (PHONE_VOICE) { speechSynthesis.cancel(); avatar.speak(null); }
    this.busy = false;
    avatar.setLevel(0);
  }

  async next() {
    const item = this.queue.shift();
    if (!item) { this.busy = false; avatar.setLevel(0); this.onIdle(); return; }
    this.busy = true;
    setState('speaking');
    const gen = this.gen;
    let moved = false;
    const move = () => { if (!moved && gen === this.gen) item.moves?.forEach((m) => avatar.gesture(m)); moved = true; };
    try {
      if (item.native) {
        move();
        if (gen === this.gen) await this.speakNative(item.text);
      } else if (item.audio) {
        const buf = await item.audio;
        move();
        if (gen === this.gen) await (buf === 'native' ? this.speakNative(item.text) : this.playBuffer(buf));
      }
      move();
    } catch (e) {
      move();
      console.warn('this sentence could not be voiced; it stays as text', e);
      // Say so once, with the reason, rather than going quiet.
      if (!this.toldVoiceError) {
        this.toldVoiceError = true;
        this.showVoiceStatus(`Joi couldn't speak that sentence (${e?.message || e}), so it stays as text.`);
      }
    }
    if (gen === this.gen) this.next();
  }

  // The device's own voice. Her lips follow the text; each word the voice
  // reaches re-times the rest, so they stay together.
  speakNative(text) {
    return new Promise((resolve) => {
      const u = new SpeechSynthesisUtterance(text);
      if (nativeVoice) { u.voice = nativeVoice; u.lang = nativeVoice.lang; } else u.lang = 'en-US';
      u.rate = 1; u.pitch = 1.08;
      const words = text.split(/\s+/).filter(Boolean);
      // Character offset of each word, to match the voice's word events.
      const starts = [];
      let at = 0;
      for (const w of words) { at = text.indexOf(w, at); starts.push(at); at += w.length; }
      const now = () => performance.now() / 1000;
      let keys = [];
      const clock = () => now();
      const retime = (from) => { keys = textKeys(words, from, now()); avatar.speak(keys, clock); };
      let done = false;
      const finish = () => { if (done) return; done = true; clearTimeout(guard); avatar.speak(null); resolve(); };
      u.onstart = () => retime(0);
      u.onboundary = (e) => {
        if (e.name && e.name !== 'word') return;
        let i = starts.findIndex((s) => s >= e.charIndex);
        if (i < 0) i = words.length - 1;
        if (i > 0) retime(i);
      };
      u.onend = finish;
      u.onerror = finish;
      // If the voice never reports the end, don't wait forever.
      const guard = setTimeout(finish, 4000 + text.length * 120);
      audioSession('playback');
      speechSynthesis.speak(u);
    });
  }

  // Real audio: drive the mouth from the measured loudness.
  async playBuffer(audio) {
    this.ctx ||= audioContext();
    audioSession('playback');
    // iOS can also suspend or interrupt it (after the microphone was used, a
    // call, the app going to the background): wake it, but don't wait forever.
    if (this.ctx.state !== 'running') {
      await Promise.race([this.ctx.resume().catch(() => {}), new Promise((r) => setTimeout(r, 800))]);
    }
    const src = this.ctx.createBufferSource();
    const an = this.ctx.createAnalyser();
    an.fftSize = 512;
    src.buffer = audio;
    src.connect(an); an.connect(this.ctx.destination);
    this.source = src;
    const data = new Uint8Array(an.fftSize);
    let raf;
    const meter = () => {
      an.getByteTimeDomainData(data);
      let sum = 0;
      for (const v of data) { const x = (v - 128) / 128; sum += x * x; }
      avatar.setLevel(Math.sqrt(sum / data.length) * 4.5);
      raf = requestAnimationFrame(meter);
    };
    meter();
    const t0 = this.ctx.currentTime;
    // Lips follow the sounds as heard: the context's clock minus the time audio
    // takes to reach the speakers, a little early so the shapes (which ease in
    // over ~30 ms) land with the sound.
    if (audio.lipKeys) avatar.speak(audio.lipKeys, () => this.ctx.currentTime - (this.ctx.outputLatency || 0) - t0 + 0.035);
    await new Promise((res) => { src.onended = res; src.start(t0); });
    cancelAnimationFrame(raf);
    avatar.speak(null);
    avatar.setLevel(0);
  }
}
const speaker = new Speaker();

// The voice menu, shown when Joi speaks with Fish Audio.
function showVoicePicker() {
  const pick = $('voice');
  for (const [id, name] of FISH_VOICES) pick.add(new Option(name, id, false, id === fishVoice));
  $('voicerow').hidden = false;
  const sample = () => { speaker.stop(); speaker.say("Hi, I'm Joi! This is how I sound. Do you like it?", ['smile']); };
  pick.onchange = () => { fishVoice = pick.value; localStorage.setItem('joi-voice', fishVoice); sample(); };
  $('hearvoice').onclick = sample;
}
window.joi.speaker = speaker;

// ---------------------------------------------------------------- voice in
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
let rec = null;
if (SR) {
  rec = new SR();
  rec.lang = navigator.language || 'en-US';
  rec.interimResults = true;
  rec.continuous = false;
  let finalText = '';
  rec.onstart = () => { finalText = ''; setState('listening'); };
  rec.onresult = (ev) => {
    let interim = '';
    for (let i = ev.resultIndex; i < ev.results.length; i++) {
      const r = ev.results[i];
      if (r.isFinal) finalText += r[0].transcript; else interim += r[0].transcript;
    }
    interimEl.textContent = interim || finalText;
  };
  rec.onerror = (ev) => {
    if (ev.error === 'not-allowed') addMsg('error', 'Microphone permission denied.');
    else if (ev.error !== 'no-speech' && ev.error !== 'aborted') addMsg('error', `Speech recognition: ${ev.error}`);
  };
  rec.onend = () => {
    interimEl.textContent = '';
    if (finalText.trim()) send(finalText.trim());
    else if (state === 'listening') setState('idle');
  };
} else {
  micBtn.disabled = true;
  micBtn.title = 'Speech recognition is not supported in this browser — try Chrome or Edge.';
}

function listen() {
  if (!rec) return;
  speaker.stop();
  audioSession('auto');
  try { rec.start(); } catch { /* already started */ }
}

micBtn.onclick = () => (state === 'listening' ? rec?.stop() : listen());
addEventListener('keydown', (e) => {
  if (e.code === 'Space' && document.activeElement?.id !== 'text') { e.preventDefault(); micBtn.click(); }
});
speaker.onIdle = () => {
  if (state !== 'speaking') return;
  setState('idle');
  if ($('handsfree').checked) listen();
};

$('textform').onsubmit = (e) => {
  e.preventDefault();
  const t = $('text').value.trim();
  if (t) { $('text').value = ''; send(t); }
};

// ---------------------------------------------------------------- gestures
// Joi's replies may carry gesture cues, e.g. "Who knows? [shrug]" (see
// server/voice.txt). They are taken out of the text and played as the sentence
// they are in is spoken.
const CUES = { nod: 'nod', nods: 'nod', shake: 'shake', 'shakes head': 'shake', tilt: 'tilt', 'tilts head': 'tilt',
  wink: 'wink', winks: 'wink', shrug: 'shrug', shrugs: 'shrug', eyeroll: 'eyeroll', 'eye roll': 'eyeroll',
  'rolls eyes': 'eyeroll', 'roll eyes': 'eyeroll', smile: 'smile', smiles: 'smile', grin: 'grin', grins: 'grin',
  laugh: 'laugh', laughs: 'laugh', giggle: 'laugh', giggles: 'laugh', surprised: 'surprise', surprise: 'surprise', gasp: 'surprise', gasps: 'surprise',
  pout: 'pout', pouts: 'pout', ooh: 'ooh', oh: 'ooh' };
const CUE = /\s*[\[*(]\s*(nods?|shakes? head|shake|tilts? head|tilt|winks?|shrugs?|eye ?roll|rolls? eyes|smiles?|grins?|laughs?|giggles?|surprised?|gasps?|pouts?|ooh)\s*[\])*]/gi;
function takeCues(text) {
  const moves = [];
  const clean = text.replace(CUE, (_, cue) => { moves.push(CUES[cue.toLowerCase().replace(/\s+/, ' ')] ?? CUES[cue.toLowerCase().replace(/s\b/, '')]); return ''; });
  return { text: clean.replace(/\s{2,}/g, ' ').trim(), moves: moves.filter(Boolean) };
}
// Without cues: a gesture the visitor asked for, or one the words call for.
function guessMove(asked, answer) {
  const ask = [[/\bwink/i, 'wink'], [/\bshrug/i, 'shrug'], [/roll(ing)? (your )?eyes|eye ?roll/i, 'eyeroll'],
    [/shake (your )?head|shaking (your )?head/i, 'shake'], [/\bnod/i, 'nod'], [/tilt (your )?head|move (your )?head/i, 'tilt'],
    [/\blaugh/i, 'laugh'], [/\bgrin/i, 'grin'], [/\bsmile/i, 'smile'], [/\bpout/i, 'pout'], [/surprised|look shocked/i, 'surprise']];
  for (const [re, m] of ask) if (re.test(asked)) return m;
  const say = [[/\b(i don'?t know|not sure|no idea|who knows|beats me|hard to say|i guess)\b/i, 'shrug'],
    [/^(yes|yeah|yep|sure|of course|absolutely|definitely|exactly)\b/i, 'nod'], [/^(no|nope|nah)\b/i, 'shake'],
    [/;\)|\bjust kidding\b|\bteasing\b/i, 'wink'], [/\b(ugh|oh please|seriously\?)/i, 'eyeroll'],
    [/\b(haha+|hahaha|lol|hehe+)\b/i, 'laugh'], [/^(wow|whoa|what\?!|no way)\b/i, 'surprise'], [/^(aww+|hmph)\b/i, 'pout'],
    [/:\)|\b(glad|happy|love that|aww that's sweet|thank you|thanks)\b/i, 'smile']];
  for (const [re, m] of say) if (re.test(answer)) return m;
  return null;
}

// ---------------------------------------------------------------- chat
async function send(text) {
  speaker.stop();
  addMsg('user', text);
  history.push({ role: 'user', content: text });
  setState('thinking');
  const el = addMsg('assistant');
  let full = '', pending = '', guessed = null;

  const flush = (force) => {
    // Speak sentence by sentence (short utterances avoid browser TTS cut-offs).
    const re = /^(.+?[.!?…]+["')\]]?)(\s+|$)/s;
    let m;
    const say = (sentence) => {
      const { text: words, moves } = takeCues(sentence);
      if (guessed) { moves.push(guessed); guessed = null; }
      if (words) speaker.say(words, moves); else moves.forEach((mv) => avatar.gesture(mv));
    };
    while ((m = pending.match(re)) && (m[2] || force)) {
      say(m[1].trim());
      pending = pending.slice(m[0].length);
    }
    if (force && pending.trim()) { say(pending.trim()); pending = ''; }
  };

  try {
    const answer = await getAnswer();
    full = takeCues(answer).text; pending = answer;
    if (!takeCues(answer).moves.length) guessed = guessMove(text, full);
    el.textContent = full; log.scrollTop = log.scrollHeight;
    flush(true);
    history.push({ role: 'assistant', content: full || '…' });
    saveSession();
    rememberOlder();
    if (!full) { el.remove(); setState('idle'); }
  } catch (e) {
    el.remove();
    history.pop();
    addMsg('error', `Couldn't reach Joi: ${e.message}`);
    setState('idle');
  }
}

// ---------------------------------------------------------------- brain
// Joi's reply server (server/joi.py, on Cloud Run) holds the OpenRouter key and
// answers with DeepSeek V4 Flash, so visitors need no key. When it can't be
// reached, a small model is loaded into the browser instead (model.js).
// The same pattern as laozhuca/navigator.
const local = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
const servers = [
  ...(local ? ['http://localhost:8080'] : []),
  'https://joi-oracle-14883962202.us-central1.run.app',
];

// Servers that offer Joi's Fish Audio voice (their /health says speech: true).
const serverSpeech = new Set();
async function healthy(server) {
  const stop = new AbortController();
  // Long enough for a sleeping server to start.
  const timer = setTimeout(() => stop.abort(), 8000);
  try {
    const r = await fetch(server + '/health', { cache: 'no-store', signal: stop.signal });
    if (r.ok && (await r.json().catch(() => ({}))).speech) serverSpeech.add(server);
    return r.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

// The first server that answers, or null. Checking also wakes it from sleep.
async function findServer() {
  const answers = await Promise.all(servers.map(healthy));
  return servers[answers.indexOf(true)] ?? null;
}

async function askServer(server) {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), 25000);
  try {
    // Sent as text/plain so the browser needn't ask permission first (no CORS preflight).
    const body = JSON.stringify({
      messages: history.slice(-WINDOW),
      memory: account ? '' : session.memory,
      token: account ? await account.getIdToken() : undefined,
      zone: Intl.DateTimeFormat().resolvedOptions().timeZone || '',
      offset: -new Date().getTimezoneOffset(),
    });
    const response = await fetch(server + '/reply', { method: 'POST', body, signal: stop.signal });
    const data = await response.json();
    if (response.ok && data.answer) {
      if (data.remember && account) rememberOnServer(server);
      return data.answer;
    }
    if (response.status === 401) return "You've been signed out. Please sign in again so I can remember our chat.";
    if (response.status === 429 || response.status === 413) return data.error;
  } catch {
  } finally {
    clearTimeout(timer);
  }
  return null;
}

let worker, pendingReply;
const lostThought = "Sorry, I lost my train of thought. Could you say that again?";
function startWorker() {
  worker = new Worker(new URL('./model.js?v=1' + (APPLE ? '&cpu&small' : ''), import.meta.url), { type: 'module' });
  worker.onmessage = ({ data }) => {
    if (data.ready) return;
    if (typeof data.progress === 'number') {
      interimEl.textContent = `Loading Joi's offline brain… ${Math.round(data.progress * 100)}%`;
      return;
    }
    interimEl.textContent = '';
    pendingReply?.(data.error ? lostThought : data.answer);
    pendingReply = null;
  };
  worker.onerror = () => {
    worker.terminate();
    worker = undefined;
    pendingReply?.(lostThought);
    pendingReply = null;
  };
}
function askBrowser() {
  if (!worker) startWorker();
  return new Promise((resolve) => {
    pendingReply = resolve;
    worker.postMessage(history.slice(-6));
  });
}

// Wake the server on open (it sleeps when idle); where none answers, warm up
// the browser model in the background instead.
const serverCheck = findServer();
serverCheck.then((server) => {
  if (server) return;
  navigator.storage?.persist?.().catch(() => {});
  try { startWorker(); worker.postMessage({ load: true }); } catch {}
});

// Turns about to leave the reply window are condensed into Joi's notes, a batch at a time.
let remembering = false;
async function rememberOlder() {
  if (account) return; // signed in: the server says when (rememberOnServer)
  const upto = history.length - WINDOW;
  if (remembering || upto - session.remembered < 8) return;
  const server = await serverCheck;
  if (!server) return;
  remembering = true;
  try {
    const older = history.slice(session.remembered, upto).slice(-40), before = trimmed;
    const r = await fetch(server + '/remember', { method: 'POST', body: JSON.stringify({ memory: session.memory, messages: older }) });
    const data = await r.json();
    if (r.ok && typeof data.memory === 'string') {
      session.memory = data.memory;
      // Turns dropped from the front while waiting move the index back.
      session.remembered = Math.max(session.remembered, upto - (trimmed - before));
      saveSession();
    }
  } catch { /* an older server without /remember: try again later */ }
  finally { remembering = false; }
}

// Signed in, the server condenses older turns itself; the page only starts it.
function rememberOnServer(server) {
  account.getIdToken().then((token) => fetch(server + '/remember', { method: 'POST', body: JSON.stringify({ token }) })).catch(() => {});
}

// ---------------------------------------------------------------- sign-in
// Google sign-in (Firebase Auth) keeps the chat in the visitor's account on the
// server (Firestore), so Joi remembers them on every device. Signed out, it
// stays in this browser as before. The first sign-in takes this browser's chat along.
const signBtn = $('signin');
$('privacylink').onclick = () => $('privacy').showModal();
function showChat(turns) {
  log.replaceChildren();
  for (const t of turns.slice(-30)) addMsg(t.role, t.content);
  if (turns.length) addMsg('note', 'Earlier chats — Joi remembers you.');
}
async function startSignIn() {
  const { firebaseConfig } = await import('./firebase-config.js?v=2');
  if (!firebaseConfig.apiKey) return;
  const server = await serverCheck;
  if (!server || !(await fetch(server + '/health').then((r) => r.json()).catch(() => ({}))).accounts) return;
  const V = 'https://www.gstatic.com/firebasejs/11.0.2/';
  const { initializeApp } = await import(V + 'firebase-app.js');
  const { getAuth, GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged } = await import(V + 'firebase-auth.js');
  const auth = getAuth(initializeApp(firebaseConfig));
  signBtn.hidden = false;
  signBtn.onclick = async () => {
    if (account) { if (confirm('Sign out? Joi will remember you when you sign in again.')) await signOut(auth); return; }
    try { await signInWithPopup(auth, new GoogleAuthProvider()); }
    catch (e) { if (e?.code !== 'auth/popup-closed-by-user') addMsg('error', `Couldn't sign in: ${e?.message || e}`); }
  };
  onAuthStateChanged(auth, async (u) => {
    if (u) {
      try {
        const local = history.length ? { history: history.slice(), memory: session.memory } : undefined;
        const r = await fetch(server + '/session', { method: 'POST', body: JSON.stringify({ token: await u.getIdToken(), import: local }) });
        const data = await r.json();
        if (!r.ok) throw new Error(data.error || r.status);
        account = u;
        history.splice(0, history.length, ...data.history);
        showChat(history);
        signBtn.textContent = (u.displayName || 'Signed in').split(' ')[0];
        signBtn.title = `Signed in as ${u.email || u.displayName}. Tap to sign out.`;
      } catch (e) {
        addMsg('error', `Couldn't load your saved chats: ${e.message}`);
        await signOut(auth);
      }
    } else {
      account = null;
      // Back to this browser's own chat.
      let s = {};
      try { s = JSON.parse(localStorage.getItem(SESSION_KEY)) || {}; } catch { /* none */ }
      history.splice(0, history.length, ...(Array.isArray(s.history) ? s.history : []));
      session.memory = String(s.memory || ''); session.remembered = s.remembered | 0;
      showChat(history);
      signBtn.textContent = 'Sign in';
      signBtn.title = 'Sign in with Google so Joi remembers you on every device';
    }
  });
}
startSignIn().catch(() => {});

async function getAnswer() {
  const server = await serverCheck;
  if (server) {
    const answer = await askServer(server);
    if (answer) return answer;
  }
  return askBrowser();
}
