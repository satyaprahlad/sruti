import { setAccompaniment } from "./taal.js";

const NOTES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const FLATS = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];
// Standard guitar tuning, low string first: E A D G B E.
const OPEN = [40, 45, 50, 55, 59, 64];

const OPEN_MAJOR = {
  0: [-1, 3, 2, 0, 1, 0],
  2: [-1, -1, 0, 2, 3, 2],
  4: [0, 2, 2, 1, 0, 0],
  7: [3, 2, 0, 0, 0, 3],
  9: [-1, 0, 2, 2, 2, 0],
};

const OPEN_MINOR = {
  2: [-1, -1, 0, 2, 3, 1],
  4: [0, 2, 2, 0, 0, 0],
  9: [-1, 0, 2, 2, 1, 0],
};

const $ = (id) => document.getElementById(id);

const saved = load();
const state = {
  root: clamp(saved.root ?? 0, 0, 11),
  minor: Boolean(saved.minor),
  bpm: clamp(saved.bpm ?? 96, 30, 168),
  random: Boolean(saved.random),
  every: clamp(saved.every ?? 30, 10, 120),
  volume: clamp(saved.volume ?? 0.8, 0, 1),
  hideKey: Boolean(saved.hideKey),
  playing: false,
};

let audio;
let gain;
let nextStrumAt = 0;
let strumTimer = 0;
const ringing = Array.from({ length: 6 }, () => null);
const buffers = new Map();
let randomTimer = 0;
let countdownTimer = 0;
let nextChangeAt = 0;

export function startChords(stopTanpura) {
  $("to-chords").addEventListener("click", () => {
    stopTanpura();
    show("chords");
  });
  $("to-tanpura").addEventListener("click", () => {
    stopGuitar();
    show("tanpura");
  });
  $("chord-down").addEventListener("click", () => stepRoot(-1));
  $("chord-up").addEventListener("click", () => stepRoot(1));
  $("chord-quality-switch").addEventListener("click", (event) => {
    const quality = event.target.closest("button")?.dataset.quality;
    if (!quality) return;
    state.minor = quality === "minor";
    commit(true);
  });
  $("bpm").addEventListener("input", (event) => {
    state.bpm = Number(event.target.value);
    commit(false);
  });
  $("random-chord").addEventListener("click", (event) => {
    const choice = event.target.closest("button")?.dataset.random;
    if (!choice) return;
    state.random = choice === "on";
    commit(false);
    scheduleRandom();
  });
  $("chord-every").addEventListener("input", (event) => {
    state.every = Number(event.target.value);
    commit(false);
    scheduleRandom();
  });
  $("chord-volume").addEventListener("input", (event) => {
    state.volume = Number(event.target.value) / 100;
    commit(false);
  });
  $("chord-play").addEventListener("click", toggle);
  $("chord-key-toggle").addEventListener("click", () => {
    state.hideKey = !state.hideKey;
    commit(false);
  });
  window.addEventListener("keydown", (event) => {
    if ($("view-chords").hidden || event.target instanceof HTMLInputElement) return;
    if (event.key === "ArrowLeft") stepRoot(-1);
    if (event.key === "ArrowRight") stepRoot(1);
    if (event.key === " ") {
      event.preventDefault();
      toggle();
    }
  });
  render();
}

function show(which) {
  const chords = which === "chords";
  $("view-tanpura").hidden = chords;
  $("view-chords").hidden = !chords;
  document.title = chords ? "Sruti — Chords" : "Sruti — Tanpura";
}

function stepRoot(direction) {
  state.root = (state.root + direction + 12) % 12;
  commit(true);
}

function commit(restrum) {
  persist();
  render();
  if (restrum && state.playing) restartStrum();
}

function render() {
  const frets = shape(state.root, state.minor);
  const readout = $("chord-readout");
  readout.classList.toggle("is-covered", state.hideKey);
  $("chord-name").textContent = state.hideKey ? "•••" : NOTES[state.root];
  $("chord-quality").textContent = state.minor ? "minor" : "major";
  $("chord-notes").textContent = state.hideKey ? "\u00a0" : noteNames(frets).join("  ·  ");
  $("fretboard").classList.toggle("is-covered", state.hideKey);
  const keyToggle = $("chord-key-toggle");
  keyToggle.setAttribute("aria-pressed", String(state.hideKey));
  keyToggle.setAttribute("aria-label", state.hideKey ? "Show key" : "Hide key");
  $("bpm").value = String(state.bpm);
  $("bpm-read").textContent = `${state.bpm} bpm`;
  $("chord-every").value = String(state.every);
  $("chord-every-read").textContent = formatSeconds(state.every);
  $("chord-volume").value = String(Math.round(state.volume * 100));
  $("chord-volume-read").textContent = String(Math.round(state.volume * 100));
  for (const button of $("chord-quality-switch").querySelectorAll("button")) {
    button.classList.toggle("active", (button.dataset.quality === "minor") === state.minor);
  }
  for (const button of $("random-chord").querySelectorAll("button")) {
    button.classList.toggle("active", (button.dataset.random === "on") === state.random);
  }
  const play = $("chord-play");
  play.textContent = state.playing ? "Stop" : "Play";
  play.classList.toggle("is-on", state.playing);
  if (gain) gain.gain.value = state.volume * 0.7;
  drawFretboard(frets);
  renderCountdown();
}

function shape(root, minor) {
  const open = minor ? OPEN_MINOR : OPEN_MAJOR;
  if (open[root]) return open[root];
  const eFret = (root - 4 + 12) % 12;
  const aFret = (root - 9 + 12) % 12;
  const useE = eFret > 0 && (aFret === 0 || eFret <= aFret);
  if (useE) {
    return minor
      ? [eFret, eFret + 2, eFret + 2, eFret, eFret, eFret]
      : [eFret, eFret + 2, eFret + 2, eFret + 1, eFret, eFret];
  }
  return minor
    ? [-1, aFret, aFret + 2, aFret + 2, aFret + 1, aFret]
    : [-1, aFret, aFret + 2, aFret + 2, aFret + 2, aFret];
}

function chordNotes() {
  const notes = [];
  shape(state.root, state.minor).forEach((fret, index) => {
    if (fret >= 0) notes.push({ index, midi: OPEN[index] + fret });
  });
  return notes;
}

function noteNames(frets) {
  const pcs = new Set();
  frets.forEach((fret, index) => {
    if (fret >= 0) pcs.add((OPEN[index] + fret) % 12);
  });
  return [...pcs]
    .sort((a, b) => ((a - state.root + 12) % 12) - ((b - state.root + 12) % 12))
    .map((pc) => spell(pc));
}

function spell(pc) {
  const interval = (pc - state.root + 12) % 12;
  const sharpRoot = NOTES[state.root].includes("#");
  if (state.minor && interval === 3 && !sharpRoot && NOTES[pc].includes("#")) return FLATS[pc];
  return NOTES[pc];
}

function drawFretboard(frets) {
  const board = $("fretboard");
  const played = frets.filter((fret) => fret > 0);
  const highest = played.length ? Math.max(...played) : 1;
  const start = highest > 4 ? Math.min(...played) : 1;
  board.replaceChildren();

  if (start > 1) {
    const marker = document.createElement("p");
    marker.className = "fret-no";
    marker.textContent = `fret ${start}`;
    board.append(marker);
  }

  const marks = document.createElement("div");
  marks.className = "nut-marks";
  frets.forEach((fret) => {
    const mark = document.createElement("span");
    if (fret < 0) mark.textContent = "×";
    else if (fret === 0) mark.textContent = "○";
    marks.append(mark);
  });
  board.append(marks);

  const neck = document.createElement("div");
  neck.className = start === 1 ? "neck has-nut" : "neck";
  neck.id = "neck";
  for (let row = 0; row < 4; row++) {
    frets.forEach((fret) => {
      const cell = document.createElement("i");
      if (fret === start + row) cell.className = "finger";
      neck.append(cell);
    });
  }
  board.append(neck);
}

function flashStrum() {
  const neck = $("neck");
  if (!neck) return;
  neck.classList.remove("strum");
  void neck.offsetWidth;
  neck.classList.add("strum");
}

async function toggle() {
  if (state.playing) {
    stopGuitar();
    return;
  }
  const status = $("chord-status");
  status.hidden = false;
  status.classList.add("loading");
  status.textContent = "Loading the guitar…";
  try {
    await ensureAudio();
    state.playing = true;
    setAccompaniment(true);
    restartStrum();
    status.hidden = true;
    status.classList.remove("loading");
    scheduleRandom();
    render();
  } catch (error) {
    state.playing = false;
    render();
    const status = $("chord-status");
    status.hidden = false;
    status.textContent =
      location.protocol === "file:"
        ? "Open this page from a local server. The sound engine cannot start from a file link."
        : "The sound engine did not start.";
    console.error(error);
  }
}

function stopGuitar() {
  window.clearTimeout(strumTimer);
  strumTimer = 0;
  setAccompaniment(false);
  if (state.playing) {
    state.playing = false;
    releaseStrings(audio ? audio.currentTime : 0);
    scheduleRandom();
    render();
  }
  audio?.suspend();
}

async function ensureAudio() {
  if (!audio) {
    audio = new AudioContext();
    gain = audio.createGain();
    gain.connect(audio.destination);
    await loadSamples();
  }
  gain.gain.value = state.volume * 0.7;
  if (audio.state === "suspended") await audio.resume();
}

async function loadSamples() {
  const names = await fetch("samples/guitar/index.json").then((response) => response.json());
  await Promise.all(
    names.map(async (name) => {
      const response = await fetch(`samples/guitar/${name}.m4a`);
      if (!response.ok) return;
      try {
        const data = await audio.decodeAudioData(await response.arrayBuffer());
        buffers.set(name, data);
      } catch (error) {
        console.error(name, error);
      }
    }),
  );
  if (buffers.size === 0) throw new Error("No guitar samples loaded");
}

function restartStrum() {
  window.clearTimeout(strumTimer);
  const when = audio.currentTime + 0.03;
  playStrum(when);
  nextStrumAt = when + 60 / state.bpm;
  armNextStrum();
}

function armNextStrum() {
  const delay = Math.max(0.02, nextStrumAt - audio.currentTime - 0.08);
  strumTimer = window.setTimeout(() => {
    if (!state.playing) return;
    playStrum(nextStrumAt);
    nextStrumAt += 60 / state.bpm;
    armNextStrum();
  }, delay * 1000);
}

function playStrum(when) {
  window.setTimeout(flashStrum, Math.max(0, (when - audio.currentTime) * 1000));
  accentBeat(when);
  chordNotes().forEach((note, step) => {
    playNote(note.index, note.midi, when + step * 0.012);
  });
}

function accentBeat(when) {
  const level = state.volume * 0.7;
  const now = Math.max(audio.currentTime, when - 0.05);
  gain.gain.cancelScheduledValues(now);
  gain.gain.setValueAtTime(level, now);
  gain.gain.linearRampToValueAtTime(level * 0.4, when);
  gain.gain.linearRampToValueAtTime(level * 1.2, when + 0.03);
  gain.gain.linearRampToValueAtTime(level, when + 0.16);
}

function playNote(index, midi, when) {
  const buffer = buffers.get(`${index}-${midi}`);
  if (!buffer) return;
  const source = audio.createBufferSource();
  source.buffer = buffer;
  const noteGain = audio.createGain();
  noteGain.gain.setValueAtTime(0.001, when);
  noteGain.gain.exponentialRampToValueAtTime(1, when + 0.006);
  source.connect(noteGain);
  noteGain.connect(gain);
  const previous = ringing[index];
  if (previous) {
    const now = Math.max(when, audio.currentTime);
    try {
      previous.gain.gain.cancelScheduledValues(now);
      previous.gain.gain.setValueAtTime(Math.max(0.001, previous.gain.gain.value), now);
      previous.gain.gain.linearRampToValueAtTime(0.001, now + 0.03);
      previous.source.stop(now + 0.04);
    } catch {
      // The previous note already finished.
    }
  }
  source.start(when);
  source.stop(when + buffer.duration);
  ringing[index] = { source, gain: noteGain };
}

function releaseStrings(when) {
  ringing.forEach((note) => {
    if (!note) return;
    note.gain.gain.cancelScheduledValues(when);
    note.gain.gain.setValueAtTime(Math.max(0.001, note.gain.gain.value), when);
    note.gain.gain.linearRampToValueAtTime(0.001, when + 0.05);
    note.source.stop(when + 0.06);
  });
  ringing.fill(null);
}

function scheduleRandom() {
  window.clearTimeout(randomTimer);
  window.clearInterval(countdownTimer);
  randomTimer = 0;
  countdownTimer = 0;
  nextChangeAt = 0;
  if (state.playing && state.random) {
    nextChangeAt = Date.now() + state.every * 1000;
    randomTimer = window.setTimeout(pickRandom, state.every * 1000);
    countdownTimer = window.setInterval(renderCountdown, 250);
  }
  renderCountdown();
}

function pickRandom() {
  const choices = NOTES.map((_, index) => index).filter((index) => index !== state.root);
  state.root = choices[Math.floor(Math.random() * choices.length)];
  commit(true);
  const name = $("chord-name");
  name.classList.remove("changed");
  void name.offsetWidth;
  name.classList.add("changed");
  scheduleRandom();
}

function renderCountdown() {
  const countdown = $("chord-countdown");
  if (!state.random) {
    countdown.hidden = true;
    return;
  }
  countdown.hidden = false;
  if (!state.playing || !nextChangeAt) {
    countdown.textContent = "The chord changes after you press Play";
    return;
  }
  const left = Math.max(0, nextChangeAt - Date.now());
  countdown.textContent = `Next chord in ${formatSeconds(left / 1000)}`;
}

function formatSeconds(seconds) {
  const whole = Math.max(0, Math.ceil(seconds));
  const minutes = Math.floor(whole / 60);
  const rest = whole % 60;
  if (minutes === 0) return `${rest} s`;
  return `${minutes}:${String(rest).padStart(2, "0")}`;
}

function persist() {
  localStorage.setItem(
    "sruti-chords",
    JSON.stringify({
      root: state.root,
      minor: state.minor,
      bpm: state.bpm,
      random: state.random,
      every: state.every,
      volume: state.volume,
      hideKey: state.hideKey,
    }),
  );
}

function load() {
  try {
    return JSON.parse(localStorage.getItem("sruti-chords")) ?? {};
  } catch {
    return {};
  }
}

function clamp(value, min, max) {
  const number = Number(value);
  if (Number.isNaN(number)) return min;
  return Math.min(max, Math.max(min, number));
}
