// Joi: Mira's rigged 3D model, body and head (rig.js, models/Joi-3D.glb), driven
// by Joi's voice. The rig takes a face pose (named blend shape weights, head
// turn/nod/roll) and a body pose from the model's clips, and draws it with WebGL2.
// She walks on when the page is ready, then stands; she talks with her hands
// while speaking. Scroll or double-click to see all of her or come closer.
//
// The page drives it with the same calls as Joi's first avatar:
//   load(onProgress)        download and set up the model
//   setMood(state)          idle / listening / thinking / speaking
//   speak(keys, clock)      lip sync from Kokoro's timed sounds (lipsync.js)
//   setLevel(v)             loudness, for speech without timing
//   gesture(name)           nod, shake, tilt, wink, shrug, eyeroll, smile,
//                           grin, laugh, surprise, pout, ooh
import { loadRig } from './rig.js?v=3';

const unit = (x) => Math.max(0, Math.min(1, x));
// Camera framings: all of her, or from the hips up for talking.
const FULL = { target: 0.9, height: 2.05 }, CLOSE = { target: 1.37, height: 0.98 };
const ENTRANCE = 'Elegant', FADE = 0.6;
const ease = (x) => x * x * (3 - 2 * x);

// Joi's mouth shapes (lipsync.js) as Mira's fitted speech poses
// (Mira-Visemes.json). Jaw Open is in rig units: 1 = 12 degrees.
const V = (ah = 0, ee = 0, oh = 0, fv = 0, jawDeg = 0) => ({ 'Pose Ah': ah, 'Pose Ee': ee, 'Pose Oh': oh, 'Pose F V': fv, 'Jaw Open': jawDeg / 12 });
const VISEMES = {
  rest: V(), mbp: V(),
  aa: V(1, 0, 0, 0, 7.5),
  e: V(0.4, 0.54, 0, 0, 3.1),
  i: V(0, 1, 0, 0, 0.2),
  o: V(0, 0, 1, 0, 3.8),
  u: V(0, 0, 0.87, 0, 3.3),
  er: V(0.22, 0, 0.57, 0, 3.8),
  schwa: V(0.45, 0.15, 0, 0, 3),
  fv: V(0, 0, 0, 1, 0.55),
  th: V(0.24, 0.32, 0, 0, 1.9),
  tdn: V(0.23, 0.43, 0, 0, 1.8),
  s: V(0, 0.68, 0, 0.25, 0.27),
  sh: V(0, 0, 0.42, 0.42, 1.8),
  k: V(0.51, 0.19, 0, 0, 3.9),
};
const SPEECH = Object.keys(VISEMES.aa);

// Facial expressions (Mira's fitted poses, from poses.json).
const EXPRESSIONS = {
  smile: { 'Pose Smile': 1 },
  grin: { 'Pose Grin': 1, 'Jaw Open': 0.18 },
  laugh: { 'Pose Laugh': 1, 'Jaw Open': 0.52 },
  wink: { 'Pose Wink': 1 },
  surprise: { 'Pose Surprise': 1, 'Jaw Open': 0.7 },
  pout: { 'Pose Pout': 1 },
  ooh: { 'Pose Oh': 1, 'Jaw Open': 0.32 },
};
const HOLD = { smile: 3.5, grin: 3, laugh: 2.2, wink: 1.2, surprise: 2, pout: 2.5, ooh: 1.6 };

// Head gestures: a function of time since the start (s) returning offsets,
// and how long they last.
const GESTURES = {
  nod: [1.3, (t) => ({ nod: 0.11 * Math.sin(t * 2 * Math.PI * 1.6) * (1 - t / 1.3) })],
  shake: [1.4, (t) => ({ turn: 0.16 * Math.sin(t * 2 * Math.PI * 1.8) * (1 - t / 1.4) })],
  tilt: [2, (t) => ({ roll: 0.13 * Math.sin(Math.PI * t / 2), 'Brow L': 0.4 * Math.sin(Math.PI * t / 2) })],
  shrug: [1.6, (t) => { const k = Math.sin(Math.PI * t / 1.6); return { roll: -0.07 * k, 'Brow L': 0.8 * k, 'Brow R': 0.8 * k, 'Pose Pout': 0.35 * k }; }],
  eyeroll: [1.5, (t) => { const a = Math.PI * t / 1.5; return { 'Gaze Up': Math.sin(a), 'Gaze Left': Math.max(0, Math.cos(a * 2)) * Math.sin(a), nod: -0.04 * Math.sin(a) }; }],
};

export class Avatar {
  constructor(canvas) {
    this.canvas = canvas;
    this.rig = null;
    this.mood = 'idle';
    this.level = 0;
    this.keys = null; this.clock = null;
    this.expr = null;        // {name, until}
    this.moves = [];         // [{fn, start, length}]
    this.current = {};
    this.speechMix = 0;
    this.nextBlink = 2.5;
    this.start = performance.now();
    this.last = this.start;
    this.cover = 0;
    this.act = null;         // {clip, start} : the body clip being played
    this.from = null;        // the body pose being faded out of
    this.shown = null;       // the body pose on screen
    this.entered = false;
    this.close = null;       // null: follow the scene; 0..1: chosen by the visitor
    this.framing = 0;
    this.talkTurn = 0;
  }

  // Called once the page is ready: she walks on from the back left.
  enter() {
    const now = (performance.now() - this.start) / 1000;
    this.entered = true;
    this.play(ENTRANCE, now);
    this.from = null;
  }

  play(clip, t) {
    this.from = this.shown;
    this.act = clip ? { clip, start: t } : null;
    this.changed = t;
  }

  // Which body clip should be playing, and the pose it gives.
  bodyAt(t, speaking) {
    const rig = this.rig;
    if (!this.entered) return rig.sample(ENTRANCE, 0);
    const act = this.act, age = act ? t - act.start : 0;
    const talking = act && act.clip !== ENTRANCE;
    // The entrance finishes its walk before she starts gesturing.
    if (speaking && !talking && (!act || age > 3.5)) this.play(this.talkTurn++ % 2 ? 'Gesture' : 'Talk', t);
    else if (talking && !speaking) this.play(null, t);
    else if (act && age > rig.clips[act.clip].duration) this.play(speaking ? (this.talkTurn++ % 2 ? 'Gesture' : 'Talk') : null, t);
    let pose = this.act ? rig.sample(this.act.clip, t - this.act.start) : rig.sample('Talk', 0);
    const w = (t - this.changed) / FADE;
    if (this.from && w < 1) pose = rig.mix(this.from, pose, ease(unit(w)));
    return (this.shown = pose);
  }

  async load(onProgress) {
    this.rig = await loadRig(this.canvas, onProgress);
    this.names = [...new Set(['Jaw Open', 'Lip Part', ...this.rig.names])];
    // In VR the headset drives the frames instead (enterVR).
    const tick = (ms) => { requestAnimationFrame(tick); if (!this.rig.inXR()) this.tick(ms); };
    requestAnimationFrame(tick);
    // Drag to look around her; she turns back when let go.
    const c = this.canvas, view = this.rig.view;
    let drag = null;
    c.addEventListener('pointerdown', (e) => { c.setPointerCapture(e.pointerId); drag = [e.clientX, e.clientY, view.yaw, view.tilt]; });
    c.addEventListener('pointermove', (e) => {
      if (!drag) return;
      view.yaw = Math.max(-1.4, Math.min(1.4, drag[2] + (e.clientX - drag[0]) * 0.008));
      view.tilt = Math.max(-0.5, Math.min(0.5, drag[3] + (e.clientY - drag[1]) * 0.006));
    });
    c.addEventListener('lostpointercapture', () => { drag = null; });
    this.dragging = () => !!drag;
    c.addEventListener('wheel', (e) => { e.preventDefault(); this.close = unit((this.close ?? this.framing) - e.deltaY * 0.0012); }, { passive: false });
    c.addEventListener('dblclick', () => { this.close = (this.close ?? this.framing) > 0.5 ? 0 : 1; });
  }

  // Meta Quest and other headsets: stereo 3D, one view per eye.
  canVR() { return !!this.rig?.enterXR; }
  inVR() { return !!this.rig?.inXR(); }
  enterVR(onEnd) { return this.rig.enterXR((ms) => this.tick(ms), onEnd); }
  exitVR() { this.rig?.exitXR(); }

  setCover(f) { this.cover = f; }
  setMood(m) { this.mood = m; }
  setLevel(v) { this.level = v; }
  speak(keys, clock) { this.keys = keys; this.clock = clock; }

  gesture(name) {
    const now = (performance.now() - this.start) / 1000;
    if (EXPRESSIONS[name]) { this.expr = { name, until: now + HOLD[name] }; return; }
    const g = GESTURES[name];
    if (g) this.moves.push({ fn: g[1], start: now, length: g[0] });
  }

  // The speech pose at time t, from Kokoro's keyframes: neighbouring sounds
  // blend from the middle of one to the middle of the next.
  visemeAt(t) {
    const keys = this.keys;
    let i = 0;
    while (i < keys.length - 1 && keys[i + 1].t <= t) i++;
    const a = keys[i], b = keys[Math.min(i + 1, keys.length - 1)];
    const f = b.t > a.t ? ease(unit((t - a.t) / (b.t - a.t))) : 0;
    const A = VISEMES[a.shape] || VISEMES.rest, B = VISEMES[b.shape] || VISEMES.rest, out = {};
    for (const n of SPEECH) out[n] = (A[n] * a.w) * (1 - f) + (B[n] * b.w) * f;
    return out;
  }

  tick(ms) {
    if (!this.rig) return;
    const t = (ms - this.start) / 1000;
    const dt = Math.min(0.1, (ms - this.last) / 1000);
    this.last = ms;
    const goal = {};
    for (const n of this.names) goal[n] = 0;

    // Expression: held for a while, then she relaxes to a soft smile.
    if (this.expr && t > this.expr.until) this.expr = null;
    const ex = this.expr ? EXPRESSIONS[this.expr.name] : null;
    if (ex) Object.assign(goal, ex);
    else if (this.mood === 'speaking' || this.mood === 'idle') goal['Pose Smile'] = 0.18;
    if (this.mood === 'thinking' && !ex) { goal['Gaze Up'] = 0.55; goal['Gaze Left'] = 0.35; goal['Brows Knit'] = 0.25; }
    if (this.mood === 'listening') { goal['Eyes Wide'] = 0.25; goal['Brow L'] = goal['Brow R'] = 0.3; }

    // Speech.
    let talking = false;
    if (this.keys && this.clock) {
      const s = this.visemeAt(this.clock());
      talking = true;
      for (const n of SPEECH) goal[n] = n === 'Jaw Open' ? s[n] + (goal[n] || 0) * 0.3 : s[n];
    } else if (this.level > 0.02) {
      const l = unit(this.level);
      talking = true;
      goal['Pose Ah'] = 0.7 * l; goal['Pose Ee'] = 0.25 * l; goal['Jaw Open'] = 0.5 * l;
    }

    // Ease toward the goal (fast for speech, slower for expressions).
    const pose = {};
    for (const n of this.names) {
      const rate = talking && SPEECH.includes(n) ? 38 : 7;
      const c = this.current[n] || 0;
      this.current[n] = goal[n] + (c - goal[n]) * Math.exp(-dt * rate);
      pose[n] = this.current[n];
    }
    this.speechMix = (talking ? 1 : 0) + (this.speechMix - (talking ? 1 : 0)) * Math.exp(-dt * (talking ? 30 : 8));
    pose.speechMix = this.speechMix;
    // The fitted speech poses move the eyes too; keep a quarter of that.
    pose.speechEyes = Object.fromEntries(SPEECH.filter((n) => n.startsWith('Pose')).map((n) => [n, 0.25 * pose[n]]));

    // Idle life: breathing, small head drift, hair sway, glances, ear twitches.
    const say = talking ? 1 : 0;
    pose.breath = 0.78 * Math.sin(t * 1.97);
    pose.turn = 0.042 * Math.sin(t * 1.5) + say * 0.05 * Math.sin(t * 3.1);
    pose.nod = 0.013 * Math.cos(t * 1.77) + say * 0.022 * Math.cos(t * 5.3);
    pose.roll = 0.022 * Math.sin(t * 1.18) + (this.mood === 'listening' ? 0.05 : 0);
    pose['Hair Sway'] += 0.14 * (1 + Math.sin(t * 1.5));
    pose['Gaze Left'] += 0.12 * Math.max(0, Math.tanh(4 * Math.sin(t * 0.9)));
    pose['Gaze Right'] += 0.1 * Math.max(0, -Math.tanh(4 * Math.sin(t * 0.9)));
    const ear = this.mood === 'listening' ? 0.6 : 0;
    pose['Ear R'] += ear + 0.29 * Math.pow(Math.max(0, Math.cos(t * 1.12 + 2)), 55);
    pose['Ear L'] += ear + 0.25 * Math.pow(Math.max(0, Math.cos(t * 0.83)), 60);

    // Gestures.
    this.moves = this.moves.filter((m) => t - m.start < m.length);
    for (const m of this.moves) for (const [k, v] of Object.entries(m.fn(t - m.start))) pose[k] = (pose[k] || 0) + v;

    // Blinks (none during a wink).
    if (t > this.nextBlink + 0.22) this.nextBlink = t + 2.8 + Math.random() * 3;
    const blink = this.expr?.name === 'wink' ? 0 : Math.max(0, 1 - Math.abs(t - this.nextBlink) / (t < this.nextBlink ? 0.097 : 0.149));
    if (blink > 0) {
      pose.Squint *= 1 - blink; pose['Eyes Wide'] *= 1 - blink;
      for (const n of ['Blink L', 'Blink R']) pose[n] += (1 - pose[n]) * blink;
    }

    // Turn back to face the visitor after a drag.
    const view = this.rig.view;
    if (!this.dragging()) { view.yaw *= Math.exp(-dt * 1.5); view.tilt *= Math.exp(-dt * 1.5); }
    const body = this.bodyAt(t, this.mood === 'speaking' || talking);
    // All of her while she walks on, then closer for the conversation.
    const arrived = this.entered && (!this.act || this.act.clip !== ENTRANCE || t - this.act.start > 4.5);
    this.framing += ((this.close ?? (arrived ? 1 : 0)) - this.framing) * (1 - Math.exp(-dt * 2.2));
    const k = ease(unit(this.framing));
    view.target = FULL.target + (CLOSE.target - FULL.target) * k;
    view.height = FULL.height + (CLOSE.height - FULL.height) * k;
    this.rig.render(pose, body);
  }
}
