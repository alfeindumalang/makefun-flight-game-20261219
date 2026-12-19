// Tiny WebAudio synth: prop engine hum tied to throttle, ring chime, warning
// beep and a crash thud. No audio files, starts only after a user gesture.

export class FlightAudio {
  constructor() {
    this.ctx = null;
    this.muted = false;
  }

  ensure() {
    if (this.ctx) { if (this.ctx.state === "suspended") this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    const ctx = this.ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.5;
    this.master.connect(ctx.destination);
    // Engine: two detuned saws through a lowpass, pitch follows throttle.
    this.engineOsc = ctx.createOscillator();
    this.engineOsc.type = "sawtooth";
    this.engineOsc2 = ctx.createOscillator();
    this.engineOsc2.type = "square";
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = 420;
    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0;
    this.engineOsc.connect(filter);
    this.engineOsc2.connect(filter);
    filter.connect(this.engineGain);
    this.engineGain.connect(this.master);
    this.engineOsc.start();
    this.engineOsc2.start();
  }

  setEngine(throttle, speed, running) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const rpm = running ? 52 + throttle * 74 + speed * 0.25 : 0;
    this.engineOsc.frequency.setTargetAtTime(Math.max(30, rpm), t, 0.08);
    this.engineOsc2.frequency.setTargetAtTime(Math.max(30, rpm * 1.5 + 2), t, 0.08);
    this.engineGain.gain.setTargetAtTime(running ? 0.05 + throttle * 0.075 : 0, t, 0.12);
  }

  blip(freq, dur, type = "sine", vol = 0.22, slideTo = null) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, ctx.currentTime);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, ctx.currentTime + dur);
    gain.gain.setValueAtTime(vol, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + dur);
    osc.connect(gain); gain.connect(this.master);
    osc.start(); osc.stop(ctx.currentTime + dur + 0.02);
  }

  ring() { this.blip(880, 0.16, "sine", 0.25); setTimeout(() => this.blip(1318, 0.24, "sine", 0.25), 70); }
  miss() { this.blip(220, 0.3, "triangle", 0.2, 140); }
  warn() { this.blip(1180, 0.09, "square", 0.07); }
  level() { [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => this.blip(f, 0.28, "triangle", 0.24), i * 110)); }
  crash() {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const len = ctx.sampleRate * 0.7;
    const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(900, ctx.currentTime);
    filter.frequency.exponentialRampToValueAtTime(70, ctx.currentTime + 0.65);
    const gain = ctx.createGain();
    gain.gain.value = 0.55;
    src.connect(filter); filter.connect(gain); gain.connect(this.master);
    src.start();
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.master) this.master.gain.value = this.muted ? 0 : 0.5;
    return this.muted;
  }
}
