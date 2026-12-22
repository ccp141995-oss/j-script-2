// Runs inside the sealed box (see wake.html). JARVIS hands it the engine and models it has already
// checked; it starts them on a separate thread. Sound comes in through one private channel, and
// only two numbers go back: how much it sounds like "Hey Jarvis", and whether anyone is speaking.
'use strict';
const workerCode = `
{
let run = null, port = null, chain = Promise.resolve();
const FRAME = 1280;                       // 80 thousandths of a second at 16 kHz
const T = (data, dims) => new ort.Tensor('float32', data, dims);

async function start(files){
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmBinary = files.wasm;
  const open = b => ort.InferenceSession.create(new Uint8Array(b), { executionProviders: ['wasm'] });
  const mel = await open(files.sound), emb = await open(files.features), wake = await open(files.word), vad = await open(files.speech);
  let recent, mels, feats, seen, h, c;
  const reset = ()=>{
    recent = new Float32Array(FRAME + 480); mels = new Float32Array(76 * 32).fill(1); feats = new Float32Array(16 * 96); seen = 0;
    h = T(new Float32Array(128), [2, 1, 64]); c = T(new Float32Array(128), [2, 1, 64]);
  };
  reset();
  const sr = new ort.Tensor('int64', BigInt64Array.from([16000n]), []);
  const out = (session, result) => result[session.outputNames[0]].data;
  async function frame(pcm){              // pcm: 1280 samples as 16-bit numbers
    recent.copyWithin(0, FRAME); recent.set(pcm, 480);
    // The same steps as openWakeWord: sound -> spectrogram -> features -> score.
    const m = out(mel, await mel.run({ [mel.inputNames[0]]: T(recent.slice(), [1, recent.length]) }));
    mels.copyWithin(0, m.length);
    for(let i = 0; i < m.length; i++) mels[mels.length - m.length + i] = m[i] / 10 + 2;
    const f = out(emb, await emb.run({ [emb.inputNames[0]]: T(mels.slice(), [1, 76, 32, 1]) }));
    feats.copyWithin(0, 96); feats.set(f, 15 * 96);
    const score = out(wake, await wake.run({ [wake.inputNames[0]]: T(feats.slice(), [1, 16, 96]) }))[0];
    // Silero speech detector, in two halves
    let speech = 0;
    for(let k = 0; k < 2; k++){
      const x = new Float32Array(640); for(let i = 0; i < 640; i++) x[i] = pcm[k * 640 + i] / 32768;
      const r = await vad.run({ input: T(x, [1, 640]), sr, h, c });
      h = r.hn; c = r.cn; speech = Math.max(speech, r.output.data[0]);
    }
    return [++seen > 16 ? score : 0, speech];   // ignore the first moments, before it has heard enough
  }
  return { frame, reset };
}
let left = new Float32Array(0), waiting = 0;
self.onmessage = async e =>{
  port = e.data.port;
  try{ run = await start(e.data.files); }catch(err){ port.postMessage({ error: String(err && err.message || err) }); return; }
  port.onmessage = m =>{
    if(m.data === 'reset'){ chain = chain.then(()=>{ run.reset(); left = new Float32Array(0); }); return; }
    if(waiting > 25){ return; }              // the phone can't keep up: skip sound rather than fall behind
    waiting++;
    chain = chain.then(async ()=>{
      const piece = new Int16Array(m.data), all = new Float32Array(left.length + piece.length);
      all.set(left); all.set(piece, left.length);
      let at = 0;
      for(; at + FRAME <= all.length; at += FRAME){ const t = performance.now(), [score, speech] = await run.frame(all.subarray(at, at + FRAME)); port.postMessage({ score, speech, ms: performance.now() - t }); }
      left = all.slice(at);
    }).catch(err => port.postMessage({ error: String(err && err.message || err) })).finally(()=>{ waiting--; });
  };
  port.postMessage({ ready: true });
};
}
`;
window.addEventListener('message', function once(e){
  if(e.source !== parent || !e.data || !e.data.files) return;
  window.removeEventListener('message', once);
  const { files, port } = e.data;
  // Join the engine and the code above into one script: its final "export { a as B }" becomes "const ort = { B: a }".
  const engine = files.engine.replace(/export\s*\{([^}]*)\};?\s*$/, (_, list) => 'const ort = {' + list.split(',').map(x => x.trim().split(/\s+as\s+/).reverse().join(': ')).join(', ') + '};\n')
    .replaceAll('import.meta.url', 'self.location.href');   // a sealed frame can only start plain scripts, not modules
  delete files.engine;
  const worker = new Worker(URL.createObjectURL(new Blob(["'use strict';\n", engine, workerCode], { type: 'text/javascript' })));
  worker.onerror = err => { console.error('wake box:', err.message); parent.postMessage({ wakeBox: 'failed', why: err.message || 'could not start' }, '*'); };
  worker.postMessage({ files, port }, [port, files.wasm, files.sound, files.features, files.word, files.speech]);
});
parent.postMessage({ wakeBox: 'open' }, '*');
