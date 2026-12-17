// Joi's fallback brain: a small model that runs in the visitor's browser, used
// only when Joi's reply server (server/joi.py) cannot be reached.
// Adapted from laozhuca/navigator. Kept short: every prompt token adds to the wait.
const voice = `You are Joi, a warm, witty, friendly companion talking by voice. Give a short, plain, useful answer in one or two spoken sentences, like a friend would.`;

// A few of these are shown to the model each time, in a random order, so its
// answers do not settle into one shape.
const examples = [
  ['how do I make coffee', 'Pour water just off the boil over ground coffee, about one spoon per cup, and let it steep four minutes. Then press or filter it.'],
  ['why do trains run late', 'Mostly signal faults, crowded platforms, and one small delay rippling down the whole line.'],
  ['what is love', 'Caring about someone so much that their happiness matters as much as your own. Have you been thinking about someone?'],
  ['tell me a joke', 'Why did the scarecrow win a prize? Because he was outstanding in his field!'],
  ['I am so tired', 'Then rest is the answer: drink some water, step away from the screen, and get to bed early tonight.'],
  ['what will the weather be tomorrow', "I can't look that up right now, but a weather app will tell you in a second."],
  ['help me with my math homework', "Sure, read me the problem and we'll work through it together."],
  ['should I buy a new car', "Only if repairs now cost more than the payments would, or it isn't safe anymore. Otherwise keep it."],
  ['where is my phone', "Call it from another phone, or use its find-my-device service. And check under the couch cushions!"],
  ['recommend a movie', 'Try something cozy and clever, like a heist comedy. What kind of mood are you in?'],
  ['good morning', 'Good morning! I hope you slept well. What are you up to today?'],
  ['how far is the moon', 'About three hundred eighty four thousand kilometers, a little over one light second away.'],
];

const filler = new Set('a an the to of in at by on and or i im my me you your we our is are am be been do does did can could would should will have has how what which who why when where tell please about write explain give help make some it its that this for with more long essay come from into really very want like something just get know'.split(' '));
// Lines that sound like a chat assistant rather than the voice.
const offVoice = /\b(as an ai|language model|assistant:|here is|here's|certainly|user:)\b/i;
const tries = 2;
let generator;
let loader;
// Download progress counts the model weights only: the other files are tiny.
const files = new Map();
let shown = -1;
// The model files this load uses, as paths under the model host.
const used = new Set();
function report(event) {
  if (event.name && event.file) used.add(`${event.name}/resolve/main/${event.file}`);
  if (event.status !== 'progress' || !/\.onnx/.test(event.file) || !event.total) return;
  files.set(event.file, [event.loaded, event.total]);
  let loaded = 0, total = 0;
  for (const [done, size] of files.values()) { loaded += done; total += size; }
  const percent = Math.floor(loaded / total * 100);
  if (percent === shown) return;
  shown = percent;
  self.postMessage({progress: loaded / total});
}
let onGpu = false;
const options = new URL(self.location.href).searchParams;
const cpuOnly = options.has('cpu');

function words(text) {
  return text.match(/[\p{L}\p{N}]+/gu) || [];
}

function shuffle(list) {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

// Take the opening of the reply without a role label, markdown or wrapping
// quotes: one sentence, or two when the first is only a word or two.
// Dots inside numbers ("3.14") do not end a sentence, and "...?" stays whole.
function opening(text) {
  const body = text.trim().split('\n')[0]
    .replace(/^(?:assistant|answer|joi|reply)\s*:\s*/i, '')
    .replace(/^[\s"'“”‘’«»*_`~#>-]+/, '');
  const sentences = body.match(/(?:[^.!?]|\.(?=\d))+[.!?]+["'”’]?/g) || [];
  let line = '';
  for (const sentence of sentences) {
    line += sentence;
    if (words(line).length >= 16) break;
  }
  // An unfinished line is kept only if the model simply stopped without a full stop.
  if (!line && words(body).length >= 4 && words(body).length <= 40) line = body.replace(/[\s,;:–—-]+$/, '') + '.';
  line = line.trim().replace(/^["'“”‘’]+|["'“”‘’]+$/g, '').replace(/\s+/g, ' ');
  // Drop double quotes that do not pair up, such as one left by a cut sentence.
  const quotes = line.match(/["“”]/g) || [];
  return quotes.length % 2 ? line.replace(/["“”]/g, '') : line;
}

// A usable answer is short, is not the question repeated, and stays in voice.
function usable(line, signal) {
  const count = words(line).length;
  if (count < 3 || count > 40 || offVoice.test(line)) return false;
  const asked = new Set(words(signal.toLowerCase()));
  const said = words(line.toLowerCase());
  return said.filter(word => !asked.has(word)).length >= 3;
}

function fallback(topic) {
  const lines = [
    `Hmm, ${topic}. Tell me a bit more about that?`,
    `${topic}? I'd love to hear what you think about it first.`,
    `I'm not sure about ${topic}. Could you ask me another way?`,
    `Ooh, ${topic}. What made you think of that?`
  ];
  const line = lines[Math.floor(Math.random() * lines.length)];
  return line[0].toUpperCase() + line.slice(1);
}

async function makeReply(signal) {
  const tokens = words(signal);
  const details = tokens.filter(word => !filler.has(word.toLowerCase()));
  for (let attempt = 0; attempt < tries; attempt++) {
    const shown = shuffle(examples.slice()).slice(0, 3).flatMap(([question, answer]) => [
      {role: 'user', content: question},
      {role: 'assistant', content: answer}
    ]);
    const result = await generator([
      {role: 'system', content: voice},
      ...shown,
      {role: 'user', content: signal}
    ], {max_new_tokens: 64, do_sample: true, temperature: 0.6, top_p: 0.92, repetition_penalty: 1.15});
    const line = opening(result[0].generated_text.at(-1).content);
    if (usable(line, signal)) return line;
  }
  const topic = details.at(-1) || tokens.at(-1) || 'it';
  return fallback(topic.toLowerCase());
}

// Run on the graphics card where the browser offers WebGPU, and on the CPU
// otherwise or if the GPU fails to load the model.
// The smaller model is for browsers that ran out of memory with the larger one.
const model = options.has('small') ? 'HuggingFaceTB/SmolLM2-135M-Instruct' : 'HuggingFaceTB/SmolLM2-360M-Instruct';

async function loadGenerator(pipeline) {
  const adapter = cpuOnly ? null : await navigator.gpu?.requestAdapter().catch(() => null);
  // A software fallback adapter is slower than the CPU path, so skip it.
  if (adapter && !(adapter.info?.isFallbackAdapter ?? adapter.isFallbackAdapter)) {
    try {
      // Half-precision weights are a smaller download, where the GPU supports them.
      const dtype = adapter.features.has('shader-f16') ? 'q4f16' : 'q4';
      const gpu = await pipeline('text-generation', model, {device: 'webgpu', dtype, progress_callback: report});
      await gpu([{role: 'user', content: 'hi'}], {max_new_tokens: 1});
      onGpu = true;
      return gpu;
    } catch (error) {
      console.warn('WebGPU failed, using the CPU instead:', error);
    }
  }
  return loadCpu(pipeline);
}

// On the CPU, 8-bit weights peak at about 1.7 GB of memory against 2.3 GB for
// 4-bit ones, and answer faster. Phones need the lower peak.
function loadCpu(pipeline) {
  // Files of a GPU attempt that failed are not kept.
  used.clear();
  return pipeline('text-generation', model, {device: 'wasm', dtype: 'q8', progress_callback: report});
}

// huggingface.co is blocked in mainland China. There, when it does not answer
// in time, the model comes from hf-mirror.com, a community mirror of the same
// files. Everywhere else it always comes from huggingface.co, whose servers are
// close to every visitor. A copy already in the browser cache is used as is.
const mirror = 'https://hf-mirror.com/';
// Mainland China's time zones; Hong Kong, Macau and Taipei have their own.
const mainlandChina = new Set(['Asia/Shanghai', 'Asia/Chongqing', 'Asia/Chungking', 'Asia/Harbin', 'Asia/Urumqi', 'Asia/Kashgar', 'PRC']);
async function chooseHost(env) {
  if (!mainlandChina.has(Intl.DateTimeFormat().resolvedOptions().timeZone)) return;
  const probe = `${env.remoteHost}${model}/resolve/main/config.json`;
  const cached = await caches.open('transformers-cache').then(cache => cache.match(probe)).catch(() => null);
  if (cached || await answers(probe, 5000)) return;
  console.warn('huggingface.co did not answer; loading the model from', mirror);
  env.remoteHost = mirror;
}

async function answers(url, timeout) {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), timeout);
  try {
    return (await fetch(url, {method: 'HEAD', cache: 'no-store', signal: stop.signal})).ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

// Delete model weights this browser no longer uses, such as those of an older
// version of the page or of the other model. They can fill the site's storage
// until the browser cannot keep the current model, and then it is downloaded
// again on every visit.
async function prune() {
  try {
    const cache = await caches.open('transformers-cache');
    for (const request of await cache.keys()) {
      const path = new URL(request.url).pathname;
      if (/\.onnx/.test(path) && ![...used].some(file => path.endsWith(file))) await cache.delete(request);
    }
  } catch {}
}

// Load once; a failed load is tried again with the next message.
function load() {
  loader ??= (async () => {
    const {pipeline, env} = await import('https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.7.2/dist/transformers.min.js');
    env.allowLocalModels = false;
    env.backends.onnx.wasm.numThreads = 1;
    await chooseHost(env);
    generator = await loadGenerator(pipeline);
  })().catch(error => {
    loader = undefined;
    throw error;
  });
  return loader;
}

// {load: true} loads the model and answers {ready: true}; a list of chat
// messages answers the last one.
self.onmessage = async ({data}) => {
  try {
    await load();
    if (data.load) {
      self.postMessage({ready: true});
      prune();
      return;
    }
    const messages = data;
    let answer;
    try {
      answer = await makeReply(messages.at(-1).content);
    } catch (error) {
      if (!onGpu) throw error;
      // The GPU failed mid-reply: answer on the CPU from now on.
      console.warn('WebGPU failed, using the CPU instead:', error);
      onGpu = false;
      const {pipeline} = await import('https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.7.2/dist/transformers.min.js');
      generator = await loadCpu(pipeline);
      answer = await makeReply(messages.at(-1).content);
    }
    self.postMessage({answer});
  } catch (error) {
    self.postMessage({error: error.message || String(error)});
  }
};
