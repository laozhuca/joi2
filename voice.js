// Joi's natural voice: Kokoro-82M (https://huggingface.co/hexgrad/Kokoro-82M),
// a small open text-to-speech model that runs in the visitor's browser.
// Runs in a worker so speech is generated without freezing the avatar.
//
// Messages in:  {load: true}                      -> {ready: true, device}
//               {id, text, voice, speed}          -> {id, audio: Float32Array, rate, phones}
// phones is the timing of every sound Joi says, for lip sync: a flat list of
// [IPA character, start s, end s, ...]. The 8-bit model is served from this site
// (models/kokoro) with one change to the original: its internal per-sound
// durations are an extra output, so the timing is exact, not guessed.
// Messages out also include {progress: 0..1} while the model downloads.
const KOKORO = 'https://cdn.jsdelivr.net/npm/kokoro-js@1.2.1/dist/kokoro.web.js';
const MODEL = 'onnx-community/Kokoro-82M-v1.0-ONNX'; // the full-precision GPU weights
const LOCAL = 'joi/kokoro-82m-durations';            // served from models/kokoro
const HOP = 600;                                      // audio samples per duration unit

let tts, loader, device = 'wasm';

// Download progress of the model weights (the other files are tiny).
const files = new Map();
let shown = -1;
function report(event) {
  if (event.status !== 'progress' || !/\.onnx/.test(event.file || '') || !event.total) return;
  files.set(event.file, [event.loaded, event.total]);
  let loaded = 0, total = 0;
  for (const [done, size] of files.values()) { loaded += done; total += size; }
  const percent = Math.floor((loaded / total) * 100);
  if (percent === shown) return;
  shown = percent;
  self.postMessage({ progress: loaded / total });
}

// 8-bit weights on the CPU: an ~90 MB download that runs everywhere. A browser
// can ask for the graphics card with ?gpu, which needs the ~330 MB full-precision
// weights (the model is only accurate on WebGPU at full precision).
const wantGpu = new URL(self.location.href).searchParams.has('gpu');

async function loadModel() {
  const { KokoroTTS } = await import(KOKORO);
  const adapter = wantGpu ? await navigator.gpu?.requestAdapter().catch(() => null) : null;
  if (adapter && !(adapter.info?.isFallbackAdapter ?? adapter.isFallbackAdapter)) {
    try {
      const gpu = await KokoroTTS.from_pretrained(MODEL, { dtype: 'fp32', device: 'webgpu', progress_callback: report });
      await gpu.generate('Hi.', { voice: 'af_heart' });
      device = 'webgpu';
      return gpu;
    } catch (error) {
      console.warn('Kokoro on WebGPU failed, using the CPU instead:', error);
      files.clear();
    }
  }
  return KokoroTTS.from_pretrained(LOCAL, { dtype: 'q8', device: 'wasm', progress_callback: report });
}

// kokoro-js only downloads from Hugging Face, so requests for the LOCAL model
// are answered from this site. The made-up name also keeps browsers from using
// a cached copy of the original model, which has no durations.
const hub = `https://huggingface.co/${LOCAL}/resolve/main/`;
const site = new URL('models/kokoro/', self.location.href).href;
const fetchFile = self.fetch.bind(self);
self.fetch = (url, options) => {
  const u = url instanceof Request ? url.url : String(url);
  return fetchFile(u.startsWith(hub) ? site + u.slice(hub.length) : url, options);
};

// Remember the token ids and durations of the latest generation: kokoro-js
// keeps only the waveform.
let last;
function watch(model) {
  const forward = model.forward.bind(model);
  model.forward = async (inputs) => {
    const out = await forward(inputs);
    last = { ids: inputs.input_ids?.data, durations: out.durations?.data };
    return out;
  };
}

// Token id -> IPA character, from the tokenizer's vocabulary.
let chars;
function timeline(rate) {
  if (!last?.ids || !last?.durations) return null;
  if (!chars) {
    chars = {};
    const vocab = tts.tokenizer.model?.tokens_to_ids;
    for (const [c, i] of vocab instanceof Map ? vocab : Object.entries(vocab ?? {})) chars[i] = c;
  }
  const phones = [];
  let t = 0;
  for (let i = 0; i < last.ids.length; i++) {
    const d = (Number(last.durations[i]) * HOP) / rate;
    const id = Number(last.ids[i]);
    if (id !== 0) phones.push(chars[id] ?? ' ', +t.toFixed(4), +(t + d).toFixed(4));
    t += d;
  }
  return phones;
}

// Load once; a failed load is tried again with the next request.
function load() {
  loader ??= loadModel().then((model) => { tts = model; watch(model.model); }).catch((error) => {
    loader = undefined;
    throw error;
  });
  return loader;
}

// One sentence at a time: the model can't run two generations at once.
let queue = Promise.resolve();

self.onmessage = ({ data }) => {
  if (data.load) {
    load().then(() => self.postMessage({ ready: true, device }))
      .catch((error) => self.postMessage({ failed: error.message || String(error) }));
    return;
  }
  const { id, text, voice = 'af_heart', speed = 1 } = data;
  queue = queue.then(async () => {
    try {
      await load();
      last = null;
      const audio = await tts.generate(text, { voice, speed });
      const phones = timeline(audio.sampling_rate);
      self.postMessage({ id, audio: audio.audio, rate: audio.sampling_rate, phones }, [audio.audio.buffer]);
    } catch (error) {
      self.postMessage({ id, error: error.message || String(error) });
    }
  });
};
