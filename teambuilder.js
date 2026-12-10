// Team Up! Pokemon team builder. Live data from PokeAPI (https://pokeapi.co), chart drawn with d3.js.

const API = "https://pokeapi.co/api/v2/";
const MAX_TEAM = 6;
const MAX_POKEMON = 1025;
const MAX_STAT = 150; // outer ring of the radar chart

const TYPES = ["normal","fire","water","electric","grass","ice","fighting","poison","ground",
  "flying","psychic","bug","rock","ghost","dragon","dark","steel","fairy"];

const TYPE_COLORS = {
  normal:"#e2dfd0", fire:"#ffc9a8", water:"#b3d4ff", electric:"#fff09e", grass:"#c4f0b4", ice:"#c8f2f0",
  fighting:"#ffb8b0", poison:"#e6bff0", ground:"#f0dcae", flying:"#d4ccff", psychic:"#ffc2d9", bug:"#dff0a0",
  rock:"#e6dca8", ghost:"#d2c0ec", dragon:"#c9b8ff", dark:"#d4c4bc", steel:"#d8dbe8", fairy:"#ffd0e8",
};

const STATS = [["hp","HP"],["attack","Attack"],["defense","Defense"],
  ["special-attack","Sp. Atk"],["special-defense","Sp. Def"],["speed","Speed"]];

const $ = (id) => document.getElementById(id);
let team = [];
const typeData = {}; // type name -> which types hit it for double / half / zero damage

// ---------- music + sound effects (Web Audio API, no audio files needed) ----------
// 0 = rest. Numbers are MIDI notes. 32 steps = 4 chords (C, Am, F, G), 8 steps each.
const LEAD = [72,0,76,0,79,0,76,72,  69,0,72,0,76,0,72,69,  65,0,69,0,72,0,69,65,  67,0,71,0,74,71,67,0];
const BASS = [].concat(...[48, 45, 41, 43].map((r) => [r,0,r+12,0,r,0,r+12,0]));
const STEP = 60 / 140 / 2; // eighth notes at 140 bpm
const audio = { ctx: null, music: false, sfx: true, step: 0, next: 0, timer: null };
const hz = (n) => 440 * Math.pow(2, (n - 69) / 12);

function audioCtx() {
  if (!audio.ctx) audio.ctx = new (window.AudioContext || window.webkitAudioContext)();
  if (audio.ctx.state === "suspended") audio.ctx.resume();
  return audio.ctx;
}

function tone(freq, start, dur, type, vol) {
  const c = audio.ctx, o = c.createOscillator(), g = c.createGain();
  o.type = type;
  o.frequency.value = freq;
  g.gain.setValueAtTime(vol, start);
  g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
  o.connect(g).connect(c.destination);
  o.start(start);
  o.stop(start + dur + 0.02);
}

// Looks a little ahead and schedules the next few notes so the loop stays in time.
function schedule() {
  while (audio.next < audio.ctx.currentTime + 0.3) {
    const i = audio.step % LEAD.length;
    if (LEAD[i]) tone(hz(LEAD[i]), audio.next, STEP * 0.9, "square", 0.05);
    if (BASS[i]) tone(hz(BASS[i]), audio.next, STEP * 1.8, "triangle", 0.09);
    audio.next += STEP;
    audio.step++;
  }
}

function setMusic(on) {
  audio.music = on;
  clearInterval(audio.timer);
  if (on) {
    try {
      audio.next = audioCtx().currentTime + 0.05;
      audio.timer = setInterval(schedule, 100);
    } catch (e) { audio.music = false; }
  }
  $("music-btn").setAttribute("aria-pressed", String(audio.music));
}

// Short blips: "add", "remove", "error"
function sfx(kind) {
  if (!audio.sfx) return;
  try {
    const c = audioCtx(), t = c.currentTime;
    const notes = { add: [76, 83], remove: [76, 64], error: [52, 48] }[kind] || [72];
    notes.forEach((n, i) => tone(hz(n), t + i * 0.09, 0.12, "square", 0.07));
  } catch (e) { /* audio not supported, ignore */ }
}

$("music-btn").addEventListener("click", () => setMusic(!audio.music));
$("sfx-btn").addEventListener("click", () => {
  audio.sfx = !audio.sfx;
  $("sfx-btn").setAttribute("aria-pressed", String(audio.sfx));
  sfx("add");
});

// ---------- API ----------
async function api(path) {
  let res;
  try { res = await fetch(API + path); } catch (e) { throw new Error("network"); }
  if (res.status === 404) throw new Error("notfound");
  if (!res.ok) throw new Error("server");
  return res.json();
}

async function loadTypes() {
  await Promise.all(TYPES.map(async (t) => {
    const r = (await api("type/" + t)).damage_relations;
    typeData[t] = {
      double: r.double_damage_from.map((x) => x.name),
      half: r.half_damage_from.map((x) => x.name),
      none: r.no_damage_from.map((x) => x.name),
    };
  }));
}

async function addPokemon(query) {
  if (team.length >= MAX_TEAM) return setStatus("Your team is full! Remove someone to add a new friend.");
  setStatus("Looking for your Pokémon…");
  try {
    const p = await api("pokemon/" + encodeURIComponent(String(query).toLowerCase().trim()));
    if (team.some((m) => m.id === p.id)) return setStatus(p.name + " is already on your team!");
    team.push({
      id: p.id,
      name: p.name.replace("-", " "),
      art: p.sprites.other["official-artwork"].front_default || p.sprites.front_default,
      types: p.types.map((t) => t.type.name),
      stats: Object.fromEntries(p.stats.map((s) => [s.stat.name, s.base_stat])),
    });
    sfx("add");
    setStatus("Added " + p.name.replace("-", " ") + "!");
    update();
  } catch (err) {
    sfx("error");
    setStatus(err.message === "notfound" ? "Hmm, no Pokémon with that name or number. Check the spelling!"
      : err.message === "network" ? "Can't reach PokéAPI. Check your internet and open this in a regular browser tab."
      : "PokéAPI had a problem. Try again in a moment.");
  }
}

function setStatus(text) { $("status").textContent = text; }

// ---------- type math ----------
// How much damage does an attack of `attackType` do to one team member? (0, 0.25, 0.5, 1, 2, 4)
function multiplier(attackType, member) {
  let m = 1;
  for (const def of member.types) {
    const d = typeData[def];
    if (d.double.includes(attackType)) m *= 2;
    else if (d.half.includes(attackType)) m *= 0.5;
    else if (d.none.includes(attackType)) m *= 0;
  }
  return m;
}

// ---------- team slots ----------
function renderTeam() {
  let html = "";
  for (let i = 0; i < MAX_TEAM; i++) {
    const m = team[i];
    html += m
      ? `<div class="slot"><button class="remove" data-i="${i}" aria-label="Remove ${m.name}">×</button>
           <img src="${m.art}" alt="${m.name}"><div class="name">${m.name}</div>
           ${m.types.map((t) => `<span class="type" style="background:${TYPE_COLORS[t]}">${t}</span>`).join("")}</div>`
      : `<div class="slot empty" aria-label="Empty slot">?</div>`;
  }
  $("team").innerHTML = html;
}

// ---------- d3 radar chart ----------
const SIZE = 420, CENTER = SIZE / 2, RADIUS = 140;
const angle = (i) => (i * 2 * Math.PI) / STATS.length;
const rScale = d3.scaleLinear().domain([0, MAX_STAT]).range([0, RADIUS]);
const pos = (i, v) => [rScale(v) * Math.sin(angle(i)), -rScale(v) * Math.cos(angle(i))];
const shape = d3.lineRadial().angle((d, i) => angle(i)).radius((d) => rScale(d)).curve(d3.curveLinearClosed);

const svg = d3.select("#radar").append("svg").attr("viewBox", `0 0 ${SIZE} ${SIZE}`).attr("role", "img")
  .attr("aria-label", "Radar chart of team average stats");
const g = svg.append("g").attr("transform", `translate(${CENTER},${CENTER})`);

// background rings and spokes
[50, 100, 150].forEach((v) => g.append("polygon")
  .attr("points", STATS.map((_, i) => pos(i, v).join(",")).join(" "))
  .attr("fill", v === 150 ? "#e3f0d9" : "none").attr("stroke", "#8fae8c").attr("stroke-width", 2));
STATS.forEach(([, label], i) => {
  const [x, y] = pos(i, MAX_STAT);
  g.append("line").attr("x2", x).attr("y2", y).attr("stroke", "#8fae8c").attr("stroke-width", 2);
  const [lx, ly] = pos(i, MAX_STAT + 22);
  g.append("text").attr("x", lx).attr("y", ly).attr("text-anchor", "middle").attr("dominant-baseline", "middle")
    .attr("font-size", 20).attr("fill", "#1d2b24").text(label);
});

const area = g.append("path").attr("fill", "#d10f2e").attr("fill-opacity", 0.4)
  .attr("stroke", "#1d2b24").attr("stroke-width", 3).attr("stroke-linejoin", "round").attr("d", shape(STATS.map(() => 0)));
const dotLayer = g.append("g");

function renderRadar() {
  const values = STATS.map(([key]) => (team.length ? d3.mean(team, (m) => m.stats[key]) : 0));
  area.transition().duration(600).attr("d", shape(values));

  dotLayer.selectAll("circle").data(values).join((enter) => {
    const c = enter.append("circle").attr("r", 6).attr("fill", "#fff").attr("stroke", "#1d2b24").attr("stroke-width", 3)
      .attr("cx", 0).attr("cy", 0);
    c.append("title");
    return c;
  })
    .attr("display", team.length ? null : "none")
    .call((s) => s.transition().duration(600).attr("cx", (d, i) => pos(i, d)[0]).attr("cy", (d, i) => pos(i, d)[1]))
    .select("title").text((d, i) => `${STATS[i][1]}: ${Math.round(d)}`);

  $("chips").innerHTML = team.length
    ? STATS.map(([, label], i) => `<span class="chip">${label} <b>${Math.round(values[i])}</b></span>`).join("")
    : `<span class="hint">Add a Pokémon to see your team's shape!</span>`;
}

// ---------- type coverage grid ----------
function renderGrid() {
  if (Object.keys(typeData).length < TYPES.length) {
    $("grid").innerHTML = `<p class="hint">Loading type data…</p>`;
    return;
  }
  let worst = null, best = null;
  const cells = TYPES.map((t) => {
    const mults = team.map((m) => multiplier(t, m));
    const weak = mults.filter((x) => x > 1).length;
    const resist = mults.filter((x) => x < 1).length;
    const score = weak - resist;
    if (team.length && (!worst || score > worst.score)) worst = { t, score, weak };
    if (team.length && (!best || score < best.score)) best = { t, score, resist };
    const cls = !team.length ? "" : score > 0 ? "danger" : score < 0 ? "safe" : "";
    return `<div class="cell ${cls}" title="${weak} weak, ${resist} resist"><b>${t}</b>${weak} weak · ${resist} resist</div>`;
  });
  $("grid").innerHTML = cells.join("");

  $("insight").textContent = !team.length ? "Add Pokémon to see your team's strengths and weaknesses."
    : worst.score > 0 ? `Watch out for ${worst.t} attacks: ${worst.weak} of your ${team.length} are weak to them.` +
        (best.score < 0 ? ` Your team handles ${best.t} moves best.` : "")
    : "No big weaknesses so far. Nice balance!";
}

// ---------- put it together ----------
function update() {
  try { localStorage.setItem("teamup-team", JSON.stringify(team)); } catch (e) { /* storage may be blocked */ }
  renderTeam();
  renderRadar();
  renderGrid();
}

$("add-form").addEventListener("submit", (e) => {
  e.preventDefault();
  if ($("search").value.trim()) { addPokemon($("search").value); $("search").value = ""; }
});
$("random").addEventListener("click", () => addPokemon(Math.floor(Math.random() * MAX_POKEMON) + 1));
$("team").addEventListener("click", (e) => {
  const btn = e.target.closest(".remove");
  if (btn) { sfx("remove"); team.splice(Number(btn.dataset.i), 1); setStatus(""); update(); }
});


// ---------- handheld buttons ----------
$("btn-a").addEventListener("click", () => addPokemon(Math.floor(Math.random() * MAX_POKEMON) + 1)); // A: add random
$("btn-b").addEventListener("click", () => { sfx("remove"); team.pop(); setStatus(""); update(); });                 // B: remove last
$("btn-start").addEventListener("click", () => $("search").focus());                                   // START: jump to search
$("btn-select").addEventListener("click", () => { sfx("remove"); team = []; setStatus("Team cleared."); update(); }); // SELECT: clear team

try { team = JSON.parse(localStorage.getItem("teamup-team")) || []; } catch (e) { team = []; }
update();
loadTypes().then(renderGrid).catch(() => {
  $("grid").innerHTML = `<p class="hint">Couldn't load type data. Check your internet and refresh.</p>`;
});
