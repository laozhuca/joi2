// Lip sync: turns Kokoro's timed IPA sounds into mouth shapes over time.
//
// Each sound maps to a mouth shape (a viseme). A shape is a set of amounts:
//   jaw   how far the jaw drops, in metres at the lips
//   lift  how far the upper lip lifts, in metres
//   wide  corners pulled out (a smile, "ee"), 0..1
//   round lips pushed forward and together ("oo"), 0..1
//   press lips pressed shut (m, b, p), 0..1
//   fv    lower lip tucked under the upper teeth (f, v), 0..1
// The mouth moves from the middle of one sound to the middle of the next, which
// blends neighbouring sounds the way real speech does; closures (m, b, p) and
// lip-teeth sounds (f, v) still reach their shape, since they matter most to the eye.

const S = (jaw, lift, wide = 0, round = 0, press = 0, fv = 0) => ({ jaw, lift, wide, round, press, fv });

export const SHAPES = {
  rest: S(0, 0),
  aa: S(0.0115, 0.0022, 0.15),        // father, cat, cut
  e: S(0.0072, 0.0018, 0.5),          // bed, say
  i: S(0.0032, 0.0014, 0.85),         // see, sit, yes
  o: S(0.0085, 0.0016, 0, 0.65),      // law, go
  u: S(0.0035, 0.0008, 0, 1),         // food, put, we
  er: S(0.0045, 0.0012, 0, 0.45),     // bird, red
  schwa: S(0.0055, 0.0012, 0.1),      // about
  mbp: S(0, 0, 0, 0, 1),              // m, b, p
  fv: S(0.0018, 0.0012, 0.1, 0, 0, 1),// f, v
  th: S(0.0035, 0.0014, 0.15),        // think, this
  tdn: S(0.0042, 0.0012, 0.25),       // t, d, n, l
  s: S(0.0022, 0.0014, 0.5),          // s, z
  sh: S(0.0035, 0.0016, 0, 0.55),     // she, church, judge
  k: S(0.0055, 0.0012, 0.15),         // k, g, ng, h
};

// Kokoro's espeak-style IPA characters. Stress and length marks are skipped and
// the sound before them simply lasts longer.
const MAP = {};
const set = (shape, chars) => { for (const c of chars) MAP[c] = shape; };
set('aa', 'aɑɐæʌɒAIW');
set('e', 'eɛ');
set('i', 'iɪjᵻɨyʝ');
set('o', 'oɔøœOY');
set('u', 'uʊwɯʉɥ');
set('er', 'ɚɜɹɻrʁ');
set('schwa', 'əᵊɤ');
set('mbp', 'mbpɸβ');
set('fv', 'fvʋ');
set('th', 'θð');
set('tdn', 'tdnlɾɖʈɳɲɫʎ');
set('s', 'szʂçʦʣ');
set('sh', 'ʃʒʧʤɕʑʥʨ');
set('k', 'kgɡŋxɣχhʔɴq');
const SKIP = new Set('ˈˌːʰʲ̃↓→↗↘');
// Brief sounds that would never be seen: shown at part strength.
const LIGHT = { tdn: 0.75, k: 0.7, s: 0.85 };

// phones: [char, start, end, ...] in seconds. Returns keyframes [{t, shape, w}].
export function keyframes(phones) {
  const keys = [{ t: 0, shape: 'rest', w: 1 }];
  let prev = null;
  for (let i = 0; i < phones.length; i += 3) {
    const [c, a, b] = [phones[i], phones[i + 1], phones[i + 2]];
    if (SKIP.has(c)) { if (prev) prev.end = b; continue; }
    const shape = MAP[c] ?? (/\s/.test(c) ? 'gap' : 'rest');
    if (shape === 'gap') {
      // A space between words: no keyframe, the mouth flows on; a long pause
      // (punctuation) relaxes it.
      prev = null;
      continue;
    }
    const k = { start: a, end: b, shape, w: LIGHT[shape] ?? 1 };
    if (shape === 'rest' && b - a < 0.12) continue;  // short punctuation
    keys.push(k);
    prev = k;
  }
  for (const k of keys.slice(1)) k.t = (k.start + k.end) / 2;
  const last = keys.at(-1);
  keys.push({ t: (last.end ?? 0) + 0.12, shape: 'rest', w: 1 });
  // Closures hold through their whole duration rather than flashing past.
  const out = [];
  for (const k of keys) {
    if ((k.shape === 'mbp' || k.shape === 'fv') && k.end - k.start > 0.05) {
      out.push({ t: k.start + 0.02, shape: k.shape, w: 1 }, { t: k.end - 0.02, shape: k.shape, w: 1 });
    } else out.push({ t: k.t, shape: k.shape, w: k.w });
  }
  return out.sort((x, y) => x.t - y.t);
}

const ease = (x) => x * x * (3 - 2 * x);
const blank = () => S(0, 0);

// The mouth shape at time t (seconds from the start of the sentence).
export function shapeAt(keys, t, out = blank()) {
  let i = 0;
  while (i < keys.length - 1 && keys[i + 1].t <= t) i++;
  const a = keys[i], b = keys[Math.min(i + 1, keys.length - 1)];
  const f = b.t > a.t ? ease(Math.min(1, Math.max(0, (t - a.t) / (b.t - a.t)))) : 0;
  const A = SHAPES[a.shape], B = SHAPES[b.shape];
  for (const p in out) out[p] = A[p] * a.w * (1 - f) + B[p] * b.w * f;
  return out;
}

export { blank as emptyShape };
