// Runs on the browser's audio thread while you hold the mic: turns the sound into
// 16 kHz, 16-bit audio and hands it to app.js in pieces of about a tenth of a second.
class MicWorklet extends AudioWorkletProcessor {
  constructor(){
    super();
    this.step = sampleRate / 16000;   // input samples per output sample
    this.out = new Int16Array(1600);
    this.n = 0; this.sum = 0; this.count = 0; this.pos = 0;
    this.port.onmessage = ()=>{ this.send(); this.port.postMessage('end'); };   // the mic was released
  }
  send(){
    if(!this.n) return;
    const piece = this.out.slice(0, this.n);
    this.n = 0;
    this.port.postMessage(piece.buffer, [piece.buffer]);
  }
  process(inputs){
    const input = inputs[0] && inputs[0][0];
    if(!input) return true;
    for(let i = 0; i < input.length; i++){
      this.sum += input[i]; this.count++; this.pos++;   // average neighbouring samples, which also softens hiss
      if(this.pos >= this.step){
        this.pos -= this.step;
        const v = Math.max(-1, Math.min(1, this.sum / this.count));
        this.sum = this.count = 0;
        this.out[this.n++] = v * 32767;
        if(this.n === this.out.length) this.send();
      }
    }
    return true;
  }
}
registerProcessor('jarvis-mic', MicWorklet);
