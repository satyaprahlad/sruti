// Hindustani vibhag marks: X and the later numbers are claps, 0 is a wave.
// Rupak's sam is itself the wave. Carnatic angas use a clap, finger counts,
// and a wave. Chapu talas clap at the start of each group.

const TAALS = [
  hindi("teentaal", "Teentaal", [
    [4, "X", "sam"],
    [4, "2", "tali"],
    [4, "0", "khali"],
    [4, "3", "tali"],
  ]),
  hindi("keherwa", "Keherwa", [
    [4, "X", "sam"],
    [4, "0", "khali"],
  ]),
  hindi("dadra", "Dadra", [
    [3, "X", "sam"],
    [3, "0", "khali"],
  ]),
  hindi("rupak", "Rupak", [
    [3, "0", "open-sam"],
    [2, "2", "tali"],
    [2, "3", "tali"],
  ]),
  hindi("jhaptaal", "Jhaptaal", [
    [2, "X", "sam"],
    [3, "2", "tali"],
    [2, "0", "khali"],
    [3, "3", "tali"],
  ]),
  hindi("ektaal", "Ektaal", [
    [2, "X", "sam"],
    [2, "0", "khali"],
    [2, "2", "tali"],
    [2, "0", "khali"],
    [2, "3", "tali"],
    [2, "4", "tali"],
  ]),
  carnatic("adi", "Adi", [
    [4, "sam", "finger"],
    [2, "clap", "wave"],
    [2, "clap", "wave"],
  ]),
  carnatic("rupakam", "Rupakam", [
    [2, "sam", "wave"],
    [4, "clap", "finger"],
  ]),
  carnatic("misra-chapu", "Misra Chapu", [
    [3, "sam", "pulse"],
    [2, "clap", "pulse"],
    [2, "clap", "pulse"],
  ]),
  carnatic("khanda-chapu", "Khanda Chapu", [
    [2, "sam", "pulse"],
    [3, "clap", "pulse"],
  ]),
];

const saved = load();
const state = {
  on: Boolean(saved.on),
  tradition: saved.tradition === "carnatic" ? "carnatic" : "hindustani",
  id: TAALS.some((taal) => taal.id === saved.id) ? saved.id : "teentaal",
  bpm: clamp(saved.bpm ?? 72, 30, 200),
};

let audio;
let noise;
let withMusic = false;
let running = false;
let nextAt = 0;
let place = 0;
let shown = -1;
let token = 0;
let timer = 0;
let paints = [];

export function bindTaal() {
  const markup = `
    <div class="field">
      <span class="field-label"><span>Taal <em class="taal-name"></em></span></span>
      <div class="segment two taal-power">
        <button type="button" data-power="off">Off</button>
        <button type="button" data-power="on">On</button>
      </div>
    </div>
    <div class="segment two taal-tradition">
      <button type="button" data-tradition="hindustani">Hindustani</button>
      <button type="button" data-tradition="carnatic">Carnatic</button>
    </div>
    <div class="taal-list"></div>
    <div class="taal-cycle" aria-live="polite"></div>
    <p class="taal-note"></p>
    <label class="slider">
      <span>Taal tempo <strong class="taal-tempo-read"></strong></span>
      <input class="taal-tempo" type="range" min="30" max="200" step="1" />
    </label>
  `;

  for (const panel of document.querySelectorAll(".taal-panel")) {
    panel.innerHTML = markup;
    panel.addEventListener("click", onClick);
    panel.querySelector(".taal-tempo").addEventListener("input", onTempo);
  }
  state.id = current().id;
  render();
}

export function setAccompaniment(playing) {
  withMusic = playing;
  if (playing && state.on) begin();
  else halt();
}

function onClick(event) {
  const power = event.target.closest("[data-power]")?.dataset.power;
  const tradition = event.target.closest("[data-tradition]")?.dataset.tradition;
  const id = event.target.closest("[data-taal]")?.dataset.taal;
  if (power) {
    state.on = power === "on";
    persist();
    render();
    if (state.on && withMusic) begin();
    else halt();
  } else if (tradition) {
    state.tradition = tradition;
    if (current()?.tradition !== tradition) {
      state.id = TAALS.find((taal) => taal.tradition === tradition).id;
    }
    persist();
    render();
    if (running) begin();
  } else if (id && TAALS.some((taal) => taal.id === id)) {
    state.id = id;
    persist();
    render();
    if (running) begin();
  }
}

function onTempo(event) {
  state.bpm = clamp(Number(event.target.value), 30, 200);
  persist();
  for (const input of document.querySelectorAll(".taal-tempo")) input.value = String(state.bpm);
  for (const read of document.querySelectorAll(".taal-tempo-read")) read.textContent = `${state.bpm} bpm`;
}

function render() {
  const taal = current();
  for (const panel of document.querySelectorAll(".taal-panel")) {
    panel.querySelector(".taal-name").textContent = taal.name;
    for (const button of panel.querySelectorAll("[data-power]")) {
      button.classList.toggle("active", (button.dataset.power === "on") === state.on);
    }
    for (const button of panel.querySelectorAll("[data-tradition]")) {
      button.classList.toggle("active", button.dataset.tradition === state.tradition);
    }
    const list = panel.querySelector(".taal-list");
    list.replaceChildren();
    for (const choice of TAALS.filter((item) => item.tradition === state.tradition)) {
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.taal = choice.id;
      button.textContent = choice.name;
      button.classList.toggle("active", choice.id === taal.id);
      list.append(button);
    }
    const cycle = panel.querySelector(".taal-cycle");
    cycle.replaceChildren();
    let beat = 0;
    for (const group of taal.groups) {
      const row = document.createElement("div");
      row.className = "vibhag";
      for (const step of group) {
        const cell = document.createElement("span");
        cell.className = "beat";
        cell.dataset.index = String(beat);
        cell.classList.toggle("is-sam", step.role === "sam" || step.role === "open-sam");
        cell.classList.toggle("is-open", step.role === "khali" || step.role === "wave" || step.role === "open-sam");
        cell.title = step.title;
        const number = document.createElement("b");
        number.textContent = String(beat + 1);
        const mark = document.createElement("i");
        mark.textContent = step.mark || "\u00a0";
        cell.append(number, mark);
        row.append(cell);
        beat += 1;
      }
      cycle.append(row);
    }
    panel.querySelector(".taal-note").textContent = taal.note;
    panel.querySelector(".taal-tempo").value = String(state.bpm);
    panel.querySelector(".taal-tempo-read").textContent = `${state.bpm} bpm`;
  }
  apply();
}

function paint(index) {
  shown = index;
  apply();
}

function apply() {
  document.querySelectorAll(".taal-panel .beat").forEach((cell) => {
    cell.classList.toggle("is-now", Number(cell.dataset.index) === shown);
  });
}

function begin() {
  halt();
  if (!state.on || !withMusic) return;
  running = true;
  place = 0;
  const mine = ++token;
  ensure().then(() => {
    if (!running || mine !== token) return;
    nextAt = audio.currentTime + 0.06;
    arm();
  });
}

function halt() {
  running = false;
  token += 1;
  window.clearTimeout(timer);
  paints.forEach((id) => window.clearTimeout(id));
  paints = [];
  paint(-1);
}

function arm() {
  const wait = Math.max(0.02, nextAt - audio.currentTime - 0.06);
  timer = window.setTimeout(() => {
    if (!running) return;
    const at = Math.max(nextAt, audio.currentTime + 0.005);
    const index = place;
    try {
      strike(current().flat[index].role, at);
    } catch (error) {
      console.error(error);
    }
    const paintId = window.setTimeout(() => {
      if (running) paint(index);
    }, Math.max(0, (at - audio.currentTime) * 1000));
    paints.push(paintId);
    place = (index + 1) % current().flat.length;
    nextAt = at + 60 / state.bpm;
    arm();
  }, wait * 1000);
}

async function ensure() {
  if (!audio) {
    audio = new AudioContext();
    const length = Math.floor(audio.sampleRate * 0.08);
    noise = audio.createBuffer(1, length, audio.sampleRate);
    const data = noise.getChannelData(0);
    for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
  }
  if (audio.state === "suspended") await audio.resume();
}

function strike(role, when) {
  if (role === "sam") {
    thump(when, 180, 55, 0.95, 0.16);
    click(when, 0.7, 0.05);
  } else if (role === "open-sam") {
    thump(when, 110, 48, 0.62, 0.14);
    click(when, 0.28, 0.04);
  } else if (role === "tali" || role === "clap") {
    thump(when, 240, 80, 0.72, 0.1);
    click(when, 0.55, 0.04);
  } else if (role === "khali" || role === "wave") {
    thump(when, 95, 46, 0.5, 0.12);
    click(when, 0.22, 0.035);
  } else {
    thump(when, 320, 120, 0.38, 0.06);
    click(when, 0.42, 0.03);
  }
}

function thump(when, startFreq, endFreq, amount, decay) {
  const osc = audio.createOscillator();
  const gain = audio.createGain();
  osc.type = "sine";
  osc.frequency.setValueAtTime(startFreq, when);
  osc.frequency.exponentialRampToValueAtTime(endFreq, when + decay);
  gain.gain.setValueAtTime(0.0001, when);
  gain.gain.exponentialRampToValueAtTime(amount, when + 0.003);
  gain.gain.exponentialRampToValueAtTime(0.0001, when + decay);
  osc.connect(gain).connect(audio.destination);
  osc.start(when);
  osc.stop(when + decay + 0.02);
}

function click(when, amount, decay) {
  const source = audio.createBufferSource();
  source.buffer = noise;
  const filter = audio.createBiquadFilter();
  filter.type = "highpass";
  filter.frequency.setValueAtTime(900, when);
  const gain = audio.createGain();
  gain.gain.setValueAtTime(amount, when);
  gain.gain.exponentialRampToValueAtTime(0.0001, when + decay);
  source.connect(filter).connect(gain).connect(audio.destination);
  source.start(when);
  source.stop(when + decay + 0.01);
}

function current() {
  return TAALS.find((taal) => taal.id === state.id && taal.tradition === state.tradition) ?? TAALS.find((taal) => taal.tradition === state.tradition);
}

function hindi(id, name, groups) {
  return make(id, name, "hindustani", "X and the numbers are claps. 0 is a wave.", groups.map(([count, mark, role]) => fill(count, role, mark, "matra", "")));
}

function carnatic(id, name, angas) {
  return make(
    id,
    name,
    "carnatic",
    "● clap · fingers counted · ○ wave.",
    angas.map(([count, role, rest]) => fill(count, role, role === "wave" ? "○" : "●", rest, rest === "finger" ? null : rest === "wave" ? "○" : "·")),
  );
}

function fill(count, role, mark, rest, restMark) {
  const beats = [{ role, mark, title: titleFor(role) }];
  for (let i = 1; i < count; i++) {
    const shown = restMark === null ? String(i) : restMark;
    beats.push({ role: rest, mark: shown, title: titleFor(rest, i) });
  }
  return beats;
}

function make(id, name, tradition, note, groups) {
  return { id, name, tradition, note, groups, flat: groups.flat() };
}

function titleFor(role, finger) {
  if (role === "sam") return "Sam, clap";
  if (role === "open-sam") return "Sam, wave";
  if (role === "tali" || role === "clap") return "Clap";
  if (role === "khali" || role === "wave") return "Wave";
  if (role === "finger") return `Finger ${finger}`;
  return "Beat";
}

function persist() {
  localStorage.setItem(
    "sruti-taal",
    JSON.stringify({
      on: state.on,
      tradition: state.tradition,
      id: state.id,
      bpm: state.bpm,
    }),
  );
}

function load() {
  try {
    return JSON.parse(localStorage.getItem("sruti-taal")) ?? {};
  } catch {
    return {};
  }
}

function clamp(value, min, max) {
  const number = Number(value);
  if (Number.isNaN(number)) return min;
  return Math.min(max, Math.max(min, number));
}
