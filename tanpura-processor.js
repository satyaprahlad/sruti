// Four tanpura strings. Each one is sounded in turn and keeps ringing.
// Higher partials bloom after the stroke: that is the jawari.
// The two Sa strings sit a few cents apart, so the drone slowly wavers.

const HARMONICS = 16;
const TABLE = 2048;
const WAVE = new Float32Array(TABLE + 1);

for (let i = 0; i < TABLE; i++) {
  WAVE[i] = Math.sin((2 * Math.PI * i) / TABLE);
}
WAVE[TABLE] = WAVE[0];

const BRIGHTNESS = [1, 0.42, 1, 1];
const SWING = [1, 1.012, 0.988, 1.015];

class Resonator {
  constructor(sampleRate, freq, q) {
    const w0 = (2 * Math.PI * freq) / sampleRate;
    const alpha = Math.sin(w0) / (2 * q);
    const a0 = 1 + alpha;
    this.b0 = alpha / a0;
    this.b2 = -alpha / a0;
    this.a1 = (-2 * Math.cos(w0)) / a0;
    this.a2 = (1 - alpha) / a0;
    this.x1 = 0;
    this.x2 = 0;
    this.y1 = 0;
    this.y2 = 0;
  }

  run(x) {
    const y = this.b0 * x + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1;
    this.x1 = x;
    this.y2 = this.y1;
    this.y1 = y;
    return y;
  }
}

class Voice {
  constructor(sampleRate, brightness) {
    this.sampleRate = sampleRate;
    this.brightness = brightness;
    this.env = new Float32Array(HARMONICS);
    this.phase = new Float32Array(HARMONICS);
    this.inc = new Float32Array(HARMONICS);
    this.weight = new Float32Array(HARMONICS);
    this.base = new Float32Array(HARMONICS);
    this.f0 = 0;
    this.born = 0;
    this.on = false;
  }

  pluck(f0, when) {
    this.f0 = f0;
    this.on = true;
    this.born = when;

    const stiffness = 0.00008;
    for (let h = 0; h < HARMONICS; h++) {
      const n = h + 1;
      const freq = f0 * n * Math.sqrt(1 + stiffness * n * n);
      if (freq > this.sampleRate * 0.45) {
        this.base[h] = 0;
        this.inc[h] = 0;
        continue;
      }
      const slope = 1.35 - 0.45 * this.brightness;
      this.base[h] = Math.pow(n, -slope);
      this.inc[h] = freq / this.sampleRate;
    }
    this.refresh(when, 0);
  }

  retune(f0) {
    if (!this.on || this.f0 <= 0 || f0 <= 0) return;
    const ratio = f0 / this.f0;
    this.f0 = f0;
    for (let h = 0; h < HARMONICS; h++) this.inc[h] *= ratio;
  }

  refresh(now, jawari) {
    if (!this.on) return;
    const t = (now - this.born) / this.sampleRate;
    for (let h = 0; h < HARMONICS; h++) {
      const n = h + 1;
      this.env[h] = this.base[h] * envelope(n, t, jawari, this.brightness);
    }
  }

  sample() {
    if (!this.on) return 0;
    let y = 0;
    for (let h = 0; h < HARMONICS; h++) {
      const gain = this.env[h];
      if (gain === 0) continue;
      let p = this.phase[h] + this.inc[h];
      if (p >= 1) p -= 1;
      this.phase[h] = p;
      const idx = p * TABLE;
      const i0 = idx | 0;
      const frac = idx - i0;
      const a = WAVE[i0];
      y += gain * (a + (WAVE[i0 + 1] - a) * frac);
    }
    return y;
  }
}

function envelope(n, t, jawari, brightness) {
  const attack = n === 1 ? 0.01 : (0.045 + n * 0.032) * (0.35 + jawari);
  const decay = 8.2 / Math.pow(n, 0.36);
  const rise = 1 - Math.exp(-t / attack);
  const fall = Math.exp(-t / decay);
  let shape = 1;
  if (n >= 3) {
    const center = 0.16 + n * 0.034 * (0.45 + jawari);
    const width = 0.26 + jawari * 0.38;
    const bump = Math.exp(-((t - center) * (t - center)) / (2 * width * width));
    const plain = 0.22 + 0.3 * brightness;
    shape = plain * (1 - jawari) + jawari * (0.12 + bump);
  }
  return rise * fall * shape;
}

class TanpuraProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.voices = BRIGHTNESS.map((brightness) => new Voice(sampleRate, brightness));
    this.freqs = [196, 130.8, 261.6, 261.6];
    this.interval = sampleRate;
    this.jawari = 0.72;
    this.playing = false;
    this.step = 0;
    this.next = 0;
    this.time = 0;
    this.bodyLow = new Resonator(sampleRate, 150, 1.1);
    this.bodyHigh = new Resonator(sampleRate, 340, 1.3);
    this.dcX = 0;
    this.dcY = 0;
    this.level = 0;
    this.port.onmessage = (event) => this.onMessage(event.data);
  }

  onMessage(data) {
    if (data.type === "params") {
      this.interval = Math.max(0.45, data.interval) * sampleRate;
      this.jawari = data.jawari;
      data.freqs.forEach((freq, i) => {
        this.voices[i].retune(freq);
        this.freqs[i] = freq;
        if (data.brightness) this.voices[i].brightness = data.brightness[i];
      });
    } else if (data.type === "start") {
      const fresh = !this.playing;
      this.playing = true;
      if (fresh) {
        this.step = 0;
        this.next = this.time;
      }
    } else if (data.type === "stop") {
      this.playing = false;
    }
  }

  process(_inputs, outputs) {
    const left = outputs[0][0];
    if (!left) return true;

    const frames = left.length;
    let voiced = -1;

    for (let i = 0; i < frames; i++) {
      const now = this.time + i;
      if (this.playing && now >= this.next) {
        const index = this.step;
        this.voices[index].pluck(this.freqs[index], now);
        voiced = index;
        this.next = now + this.interval * SWING[index];
        this.step = (index + 1) % this.voices.length;
      }

      for (const voice of this.voices) voice.refresh(now, this.jawari);

      let y = 0;
      for (const voice of this.voices) y += voice.sample();

      const body = y + this.bodyLow.run(y) * 0.28 + this.bodyHigh.run(y) * 0.16;
      const level = 0.2 / (1 + this.jawari * 0.75);
      const dc = body - this.dcX + 0.995 * this.dcY;
      this.dcX = body;
      this.dcY = dc;
      const fade = 1 / (sampleRate * (this.playing ? 0.05 : 0.12));
      this.level = this.playing ? Math.min(1, this.level + fade) : Math.max(0, this.level - fade);
      left[i] = Math.tanh(dc * level * 3.2) * this.level;
    }

    if (!this.playing && this.level === 0) {
      for (const voice of this.voices) voice.on = false;
    }

    for (let c = 1; c < outputs[0].length; c++) outputs[0][c].set(left);
    this.time += frames;
    if (voiced >= 0) this.port.postMessage({ pluck: voiced });
    return true;
  }
}

registerProcessor("tanpura", TanpuraProcessor);
