import { startChords } from "./chords.js";
import { bindTaal, setAccompaniment } from "./taal.js";

const NOTES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const MIN_MIDI = 45; // A2
const MAX_MIDI = 60; // C4

// Pitches are ratios of the Sa you sing. The low Sa is an octave down.
// Pa, Ma, and Ni replace the first string. Sa Pa Sa is the same notes
// in the order singers use: low Sa, Pa, then the two Sa strings.
const LOW_SA = { name: "Sa", ratio: 1 / 2, low: true, bright: 0.42 };
const JODI = [
  { name: "Sa", ratio: 1, cents: -2, bright: 1 },
  { name: "Sa", ratio: 1, cents: 4, bright: 1 },
];

const TUNINGS = {
  Pa: [{ name: "Pa", ratio: 3 / 4, bright: 1 }, LOW_SA, ...JODI],
  Ma: [{ name: "Ma", ratio: 2 / 3, bright: 1 }, LOW_SA, ...JODI],
  Ni: [{ name: "Ni", ratio: 15 / 16, bright: 1 }, LOW_SA, ...JODI],
  ni: [{ name: "ni", ratio: 8 / 9, bright: 1 }, LOW_SA, ...JODI],
  SaPaSa: [
    LOW_SA,
    { name: "Pa", ratio: 3 / 4, bright: 1 },
    ...JODI,
  ],
};

const saved = load();
const state = {
  midi: clamp(saved.midi ?? 48, MIN_MIDI, MAX_MIDI),
  cents: clamp(saved.cents ?? 0, -50, 50),
  first: TUNINGS[saved.first] ? saved.first : "Pa",
  gap: clamp(saved.gap ?? 1, 0.45, 1.5),
  jawari: clamp(saved.jawari ?? 0.72, 0, 1),
  volume: clamp(saved.volume ?? 0.75, 0, 1),
  randomSa: Boolean(saved.randomSa),
  randomEvery: clamp(saved.randomEvery ?? 30, 10, 300),
  hideKey: Boolean(saved.hideKey),
  playing: false,
};

const $ = (id) => document.getElementById(id);

let audio;
let engine;
let gain;
let randomTimer = 0;
let countdownTimer = 0;
let nextChangeAt = 0;

$("sa-down").addEventListener("click", () => stepSa(-1));
$("sa-up").addEventListener("click", () => stepSa(1));
$("cents").addEventListener("input", (event) => {
  state.cents = Number(event.target.value);
  commit();
});
$("gap").addEventListener("input", (event) => {
  state.gap = Number(event.target.value);
  commit();
});
$("jawari").addEventListener("input", (event) => {
  state.jawari = Number(event.target.value) / 100;
  commit();
});
$("volume").addEventListener("input", (event) => {
  state.volume = Number(event.target.value) / 100;
  commit();
});
$("random-sa").addEventListener("click", (event) => {
  const choice = event.target.closest("button")?.dataset.random;
  if (!choice) return;
  state.randomSa = choice === "on";
  commit();
  scheduleRandomSa();
});
$("random-every").addEventListener("input", (event) => {
  state.randomEvery = Number(event.target.value);
  commit();
  scheduleRandomSa();
});
$("first-string").addEventListener("click", (event) => {
  const choice = event.target.closest("button")?.dataset.first;
  if (!choice || !TUNINGS[choice]) return;
  state.first = choice;
  commit();
  if (state.playing) engine?.port.postMessage({ type: "start" });
});
$("play").addEventListener("click", toggle);
$("key-toggle").addEventListener("click", () => {
  state.hideKey = !state.hideKey;
  commit();
});
window.addEventListener("keydown", (event) => {
  if (event.target instanceof HTMLInputElement) return;
  if ($("view-chords") && !$("view-chords").hidden) return;
  if (event.key === "ArrowLeft") stepSa(-1);
  if (event.key === "ArrowRight") stepSa(1);
  if (event.key === " " && event.target !== $("key-toggle")) {
    event.preventDefault();
    toggle();
  }
});

render();
bindTaal();
startChords(stopTanpura);

function stepSa(direction) {
  state.midi = Math.min(MAX_MIDI, Math.max(MIN_MIDI, state.midi + direction));
  commit();
  scheduleRandomSa();
}

function commit() {
  persist();
  render();
  sendParams();
}

function render() {
  const sa = saFreq();
  const readout = $("sa-name").closest(".sa-readout");
  readout.classList.toggle("is-covered", state.hideKey);
  $("sa-name").textContent = state.hideKey ? "•••" : noteName(state.midi);
  $("sa-hz").textContent = state.hideKey ? "\u00a0" : `${sa.toFixed(1)} Hz`;
  const keyToggle = $("key-toggle");
  keyToggle.setAttribute("aria-pressed", String(state.hideKey));
  keyToggle.setAttribute("aria-label", state.hideKey ? "Show key" : "Hide key");
  $("cents").value = String(state.cents);
  $("cents-read").textContent = `${state.cents > 0 ? "+" : ""}${state.cents} cents`;
  $("gap").value = String(state.gap);
  $("gap-read").textContent = `${state.gap.toFixed(2)} s`;
  $("jawari").value = String(Math.round(state.jawari * 100));
  $("jawari-read").textContent = String(Math.round(state.jawari * 100));
  $("volume").value = String(Math.round(state.volume * 100));
  $("volume-read").textContent = String(Math.round(state.volume * 100));
  $("random-every").value = String(state.randomEvery);
  $("random-every-read").textContent = formatSeconds(state.randomEvery);
  for (const button of $("random-sa").querySelectorAll("button")) {
    button.classList.toggle("active", (button.dataset.random === "on") === state.randomSa);
  }
  tuning().forEach((string, i) => {
    const column = $(`col${i}`);
    column.classList.toggle("kharaj", Boolean(string.low));
    const label = $(`label${i}`);
    label.querySelector("b").textContent = string.name;
    const dot = label.querySelector(".dot");
    if (string.low && !dot) {
      const mark = document.createElement("i");
      mark.className = "dot";
      label.append(mark);
    } else if (!string.low && dot) {
      dot.remove();
    }
  });
  $("cycle").textContent = tuning().map((string) => string.name).join("  ·  ");

  for (const button of $("first-string").querySelectorAll("button")) {
    button.classList.toggle("active", button.dataset.first === state.first);
  }

  const play = $("play");
  play.textContent = state.playing ? "Stop" : "Play";
  play.classList.toggle("is-on", state.playing);
  if (gain) gain.gain.value = state.volume;
  renderCountdown();
}

function saFreq() {
  return 440 * 2 ** ((state.midi - 69 + state.cents / 100) / 12);
}

function tuning() {
  return TUNINGS[state.first];
}

function stringFreqs() {
  const sa = saFreq();
  return tuning().map((string) => sa * string.ratio * 2 ** ((string.cents || 0) / 1200));
}

function noteName(midi) {
  const name = NOTES[((midi % 12) + 12) % 12];
  const octave = Math.floor(midi / 12) - 1;
  return name + octave;
}

function stopTanpura() {
  if (state.playing) {
    engine?.port.postMessage({ type: "stop" });
    state.playing = false;
    scheduleRandomSa();
    render();
  }
  setAccompaniment(false);
  audio?.suspend();
}

async function toggle() {
  if (state.playing) {
    stopTanpura();
    return;
  }

  try {
    await ensureAudio();
    sendParams();
    engine.port.postMessage({ type: "start" });
    state.playing = true;
    setAccompaniment(true);
    $("status").hidden = true;
    scheduleRandomSa();
    render();
  } catch (error) {
    state.playing = false;
    render();
    const status = $("status");
    status.hidden = false;
    status.textContent =
      location.protocol === "file:"
        ? "Open this page from a local server. The sound engine cannot start from a file link."
        : "The sound engine did not start.";
    console.error(error);
  }
}

async function ensureAudio() {
  if (!audio) {
    audio = new AudioContext();
    await audio.audioWorklet.addModule("tanpura-processor.js?v=jawari");
    engine = new AudioWorkletNode(audio, "tanpura");
    gain = audio.createGain();
    gain.gain.value = state.volume;
    engine.connect(gain).connect(audio.destination);
    engine.port.onmessage = (event) => highlight(event.data.pluck);
  }
  if (audio.state === "suspended") await audio.resume();
}

function sendParams() {
  if (!engine) return;
  engine.port.postMessage({
    type: "params",
    freqs: stringFreqs(),
    brightness: tuning().map((string) => string.bright),
    interval: state.gap,
    jawari: state.jawari,
  });
}

function highlight(index) {
  const wire = $(`wire${index}`);
  if (!wire) return;
  wire.classList.remove("plucked");
  void wire.offsetWidth;
  wire.classList.add("plucked");
}

function persist() {
  localStorage.setItem(
    "sruti-tanpura",
    JSON.stringify({
      midi: state.midi,
      cents: state.cents,
      first: state.first,
      gap: state.gap,
      jawari: state.jawari,
      volume: state.volume,
      randomSa: state.randomSa,
      randomEvery: state.randomEvery,
      hideKey: state.hideKey,
    }),
  );
}

function load() {
  try {
    return JSON.parse(localStorage.getItem("sruti-tanpura")) ?? {};
  } catch {
    return {};
  }
}

function scheduleRandomSa() {
  window.clearTimeout(randomTimer);
  window.clearInterval(countdownTimer);
  randomTimer = 0;
  countdownTimer = 0;
  nextChangeAt = 0;

  if (state.playing && state.randomSa) {
    nextChangeAt = Date.now() + state.randomEvery * 1000;
    randomTimer = window.setTimeout(pickRandomSa, state.randomEvery * 1000);
    countdownTimer = window.setInterval(renderCountdown, 250);
  }
  renderCountdown();
}

function pickRandomSa() {
  const choices = [];
  for (let midi = MIN_MIDI; midi <= MAX_MIDI; midi++) {
    if (midi !== state.midi) choices.push(midi);
  }
  state.midi = choices[Math.floor(Math.random() * choices.length)];
  commit();
  const name = $("sa-name");
  name.classList.remove("changed");
  void name.offsetWidth;
  name.classList.add("changed");
  if (state.playing) engine?.port.postMessage({ type: "start" });
  scheduleRandomSa();
}

function renderCountdown() {
  const countdown = $("countdown");
  if (!state.randomSa) {
    countdown.hidden = true;
    return;
  }
  countdown.hidden = false;
  if (!state.playing || !nextChangeAt) {
    countdown.textContent = "The note changes after you press Play";
    return;
  }
  const left = Math.max(0, nextChangeAt - Date.now());
  countdown.textContent = `Next Sa in ${formatSeconds(left / 1000)}`;
}

function formatSeconds(seconds) {
  const whole = Math.max(0, Math.ceil(seconds));
  const minutes = Math.floor(whole / 60);
  const rest = whole % 60;
  if (minutes === 0) return `${rest} s`;
  return `${minutes}:${String(rest).padStart(2, "0")}`;
}

function clamp(value, min, max) {
  const number = Number(value);
  if (Number.isNaN(number)) return min;
  return Math.min(max, Math.max(min, number));
}
