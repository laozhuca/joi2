// Joi's talking head: Mira's rigged 3D model (rig.js, Mira-3D.glb from
// laozhuca/mira) driven by Joi's voice. The rig takes a pose, a set of named
// blend shape weights plus head turn/nod/roll, and draws it with WebGL2.
//
// The page drives it with the same calls as Joi's first avatar:
//   load(onProgress)        download and set up the model
//   setMood(state)          idle / listening / thinking / speaking
//   speak(keys, clock)      lip sync from Kokoro's timed sounds (lipsync.js)
//   setLevel(v)             loudness, for speech without timing
//   gesture(name)           nod, shake, tilt, wink, shrug, eyeroll, smile,
//                           grin, laugh, surprise, pout, ooh
import { loadRig } from './rig.js';

const unit = (x) => Math.max(0, Math.min(1, x));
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
    // Where she looks: 0 = her resting pose (head tipped down, eyes lowered),
    // 1 = eye contact with the visitor. See attend().
    this.look = 0; this.lookGoal = 0; this.lift = 0; this.liftGoal = 0;
    this.nextLook = 2; this.lookUntil = 0;
  }

  async load(onProgress) {
    this.rig = await loadRig(this.canvas, onProgress);
    this.names = [...new Set(['Jaw Open', 'Lip Part', ...this.rig.names])];
    this.rig.view.zoom = 1;
    const tick = (ms) => { requestAnimationFrame(tick); this.tick(ms); };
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
  }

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

  // Eye contact comes and goes: in her resting pose she looks a little down,
  // and glances up at the visitor now and then, with her eyes alone or lifting
  // her head too. Speaking, she holds eye contact most of the time and looks
  // away only briefly; listening, a little more than at rest.
  attend(t, talking) {
    const mode = talking || this.mood === 'speaking' ? 'speaking' : this.mood === 'listening' ? 'listening' : 'idle';
    if (mode !== this.lookMode) { this.lookMode = mode; this.nextLook = Math.min(this.nextLook, t + 0.3); }
    if (t >= this.nextLook) {
      const r = Math.random();
      if (mode === 'speaking') {
        // Mostly looking at you, with a short glance down or aside.
        const away = this.lookGoal > 0.5 && r < 0.6;
        this.lookGoal = away ? 0.15 : 1; this.liftGoal = away ? 0.2 : 0.75;
        this.lookAside = away && Math.random() < 0.5 ? (Math.random() < 0.5 ? -1 : 1) : 0;
        this.nextLook = t + (away ? 0.6 + Math.random() * 0.7 : 2.2 + Math.random() * 2.8);
      } else if (this.lookGoal > 0.5) {
        // Back to the resting pose.
        this.lookGoal = 0; this.liftGoal = 0; this.lookAside = 0;
        this.nextLook = t + (mode === 'listening' ? 1.2 + Math.random() * 2 : 2.5 + Math.random() * 4.5);
      } else {
        // A glance at you: eyes only, or the head lifts too.
        this.lookGoal = 1; this.liftGoal = r < (mode === 'listening' ? 0.6 : 0.4) ? 0.8 : 0.25; this.lookAside = 0;
        this.nextLook = t + (mode === 'listening' ? 2 + Math.random() * 2.5 : 1.1 + Math.random() * 1.6);
      }
    }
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

    // Gaze: her resting pose looks a little down; eye contact now and then.
    this.attend(t, talking);
    this.look += (this.lookGoal - this.look) * (1 - Math.exp(-dt * 6));   // eyes move quickly
    this.lift += (this.liftGoal - this.lift) * (1 - Math.exp(-dt * 2.6)); // the head follows slowly
    const HEAD_DOWN = 0.18, down = HEAD_DOWN * (1 - this.lift);
    const thinking = this.mood === 'thinking';
    if (!thinking) {
      // Eyes lowered at rest; to meet your eyes, they rise by what the head still tips down.
      pose['Gaze Down'] += 1.0 * (1 - this.look);
      pose['Gaze Up'] += this.look * Math.min(1.2, down / 0.15);
      if (this.lookAside) pose[this.lookAside > 0 ? 'Gaze Left' : 'Gaze Right'] += 0.3 * (1 - this.look);
    }

    // Idle life: breathing, small head drift, hair sway, glances, ear twitches.
    const say = talking ? 1 : 0;
    pose.breath = 0.78 * Math.sin(t * 1.97);
    pose.turn = 0.042 * Math.sin(t * 1.5) + say * 0.05 * Math.sin(t * 3.1);
    pose.nod = down + 0.013 * Math.cos(t * 1.77) + say * 0.022 * Math.cos(t * 5.3);
    pose.roll = 0.022 * Math.sin(t * 1.18) + (this.mood === 'listening' ? 0.05 : 0);
    pose['Hair Sway'] += 0.14 * (1 + Math.sin(t * 1.5));
    const wander = 1 - this.look;
    pose['Gaze Left'] += wander * 0.12 * Math.max(0, Math.tanh(4 * Math.sin(t * 0.9)));
    pose['Gaze Right'] += wander * 0.1 * Math.max(0, -Math.tanh(4 * Math.sin(t * 0.9)));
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
    this.rig.render(pose);
  }
}
