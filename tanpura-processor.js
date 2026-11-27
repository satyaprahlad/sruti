// Four tanpura strings.
// Each pluck is a set of partials. Higher ones bloom late, which is the jawari buzz.
// The two Sa strings are a few cents apart so the drone slowly beats.

const HARMONICS = 16;
const TABLE = 2048;
const WAVE = new Float32Array(TABLE + 1);

for (let i = 0; i < TABLE; i++) {
  WAVE[i] = Math.sin((2 * Math.PI * i) / TABLE);
}
WAVE[TABLE] = WAVE[0];

const BRIGHTNESS = [1, 0.42, 1, 1];
const SWING = [1, 1.012, 0.988, 1.018];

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
    this.noise = new Float32Array(Math.floor(sampleRate * 0.04));
    this.noisePos = this.noise.length;
    this.f0 = 0;
    this.born = 0;
    this.on = false;
  }

  pluck(f0, when, jawari) {
    this.f0 = f0;
    this.born = when;
    this.on = true;
    this.noisePos = 0;

    let previous = 0;
    for (let i = 0; i < this.noise.length; i++) {
      const white = Math.random() * 2 - 1;
      previous = previous * 0.72 + white * 0.28;
      const tick = Math.exp(-i / (this.sampleRate * 0.008));
      this.noise[i] = previous * tick * 0.35;
    }

    const stiffness = 0.00006;
    for (let h = 0; h < HARMONICS; h++) {
      const n = h + 1;
      const freq = f0 * n * Math.sqrt(1 + stiffness * n * n);
      if (freq > this.sampleRate * 0.45) {
        this.weight[h] = 0;
        this.inc[h] = 0;
        continue;
      }
      const slope = 1.45 - 0.55 * this.brightness;
      let weight = Math.pow(n, -slope);
      if (n >= 4 && n <= 11) weight *= 1 + jawari * this.brightness * 1.35;
      this.weight[h] = weight;
      this.inc[h] = freq / this.sampleRate;
      this.phase[h] = 0;
      this.env[h] = 0;
    }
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
    if (t > 12) {
      this.on = false;
      return;
    }
    for (let h = 0; h < HARMONICS; h++) {
      this.env[h] = this.weight[h] * envelope(h + 1, t, jawari, this.brightness);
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
    if (this.noisePos < this.noise.length) y += this.noise[this.noisePos++];
    return y;
  }
}

function envelope(n, t, jawari, brightness) {
  const attack = n === 1 ? 0.004 : (0.025 + n * 0.028) * (0.35 + jawari);
  const decay = 7.4 / Math.pow(n, 0.4);
  const rise = 1 - Math.exp(-t / attack);
  const fall = Math.exp(-t / decay);
  let shape = 1;
  if (n >= 3) {
    const center = 0.12 + n * 0.03 * (0.45 + jawari);
    const width = 0.22 + jawari * 0.3;
    const bump = Math.exp(-((t - center) * (t - center)) / (2 * width * width));
    const plain = 0.4 + 0.6 * brightness;
    shape = plain * (1 - jawari) + jawari * (0.2 + bump);
  }
  return rise * fall * shape;
}

class TanpuraProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.voices = BRIGHTNESS.map((brightness) => new Voice(sampleRate, brightness));
    this.freqs = [196, 130.8, 261.6, 261.6];
    this.interval = 0.9 * sampleRate;
    this.jawari = 0.72;
    this.playing = false;
    this.step = 0;
    this.next = 0;
    this.time = 0;
    this.bodyLow = new Resonator(sampleRate, 150, 1.1);
    this.bodyHigh = new Resonator(sampleRate, 340, 1.3);
    this.dcX = 0;
    this.dcY = 0;
    this.port.onmessage = (event) => this.onMessage(event.data);
  }

  onMessage(data) {
    if (data.type === "params") {
      this.interval = Math.max(0.3, data.interval) * sampleRate;
      this.jawari = data.jawari;
      data.freqs.forEach((freq, i) => {
        this.voices[i].retune(freq);
        this.freqs[i] = freq;
        if (data.brightness) this.voices[i].brightness = data.brightness[i];
      });
    } else if (data.type === "start") {
      this.playing = true;
      this.step = 0;
      this.next = this.time;
    } else if (data.type === "stop") {
      this.playing = false;
    }
  }

  process(_inputs, outputs) {
    const left = outputs[0][0];
    if (!left) return true;

    const frames = left.length;
    let plucked = -1;

    for (const voice of this.voices) voice.refresh(this.time, this.jawari);

    for (let i = 0; i < frames; i++) {
      const now = this.time + i;
      if (this.playing && now >= this.next) {
        this.voices[this.step].pluck(this.freqs[this.step], now, this.jawari);
        plucked = this.step;
        this.next = now + this.interval * SWING[this.step];
        this.step = (this.step + 1) % 4;
      }

      let y = 0;
      for (const voice of this.voices) y += voice.sample();

      const body = y + this.bodyLow.run(y) * 0.28 + this.bodyHigh.run(y) * 0.16;
      const level = 0.2 / (1 + this.jawari * 0.75);
      const dc = body - this.dcX + 0.995 * this.dcY;
      this.dcX = body;
      this.dcY = dc;
      left[i] = Math.tanh(dc * level * 3.2);
    }

    for (let c = 1; c < outputs[0].length; c++) outputs[0][c].set(left);
    this.time += frames;
    if (plucked >= 0) this.port.postMessage({ pluck: plucked });
    return true;
  }
}

registerProcessor("tanpura", TanpuraProcessor);
