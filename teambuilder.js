// Team Up! Pokemon team builder. Live data from PokeAPI (https://pokeapi.co), chart drawn with d3.js.

// If anything crashes, say so on screen instead of silently getting stuck.
window.addEventListener("error", (e) => {
  const el = document.getElementById("status");
  const lcd = document.getElementById("lcd"); if (lcd) lcd.dataset.tab = "team";
  if (el) el.textContent = "Oops, something broke: " + e.message + ". Make sure index.html, teambuilder.css and teambuilder.js are ALL the newest versions, then hard refresh.";
});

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
    const notes = { add: [76, 83], remove: [76, 64], error: [52, 48], hit: [57], win: [72, 76, 79, 84], lose: [55, 52, 48] }[kind] || [72];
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
  // Type matchups never change, so reuse a saved copy if we have one.
  try {
    const cached = JSON.parse(localStorage.getItem("teamup-types"));
    if (cached && TYPES.every((t) => cached[t])) { Object.assign(typeData, cached); return; }
  } catch (e) { /* no cache yet */ }

  let todo = TYPES.slice();
  for (let attempt = 0; attempt < 5 && todo.length; attempt++) {
    await Promise.all(todo.map(async (t) => {
      try {
        const r = (await api("type/" + t)).damage_relations;
        typeData[t] = {
          double: r.double_damage_from.map((x) => x.name),
          half: r.half_damage_from.map((x) => x.name),
          none: r.no_damage_from.map((x) => x.name),
        };
      } catch (e) { /* retry below */ }
    }));
    todo = TYPES.filter((t) => !typeData[t]);
    if (todo.length) await new Promise((r) => setTimeout(r, 800));
  }
  if (todo.length) throw new Error("types");
  try { localStorage.setItem("teamup-types", JSON.stringify(typeData)); } catch (e) { /* ignore */ }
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
  .attr("fill", v === 150 ? "#fff7fc" : "none").attr("stroke", "#d4b8f5").attr("stroke-width", 2));
STATS.forEach(([, label], i) => {
  const [x, y] = pos(i, MAX_STAT);
  g.append("line").attr("x2", x).attr("y2", y).attr("stroke", "#d4b8f5").attr("stroke-width", 2);
  const [lx, ly] = pos(i, MAX_STAT + 22);
  g.append("text").attr("x", lx).attr("y", ly).attr("text-anchor", "middle").attr("dominant-baseline", "middle")
    .attr("font-size", 20).attr("fill", "#2d1b5e").text(label);
});

const area = g.append("path").attr("fill", "#FF6082").attr("fill-opacity", 0.4)
  .attr("stroke", "#2d1b5e").attr("stroke-width", 3).attr("stroke-linejoin", "round").attr("d", shape(STATS.map(() => 0)));
const dotLayer = g.append("g");

function renderRadar() {
  const values = STATS.map(([key]) => (team.length ? d3.mean(team, (m) => m.stats[key]) : 0));
  area.transition().duration(600).attr("d", shape(values));

  dotLayer.selectAll("circle").data(values).join((enter) => {
    const c = enter.append("circle").attr("r", 6).attr("fill", "#fff").attr("stroke", "#2d1b5e").attr("stroke-width", 3)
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
  renderBattle();
  updateGameLock();
  $("tab-team").textContent = "TEAM " + team.length + "/" + MAX_TEAM;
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


// ---------- screen tabs ----------
const TABS = ["team", "stats", "types", "battle", "guess"];
const activeTab = () => $("lcd").dataset.tab;
function showTab(name) {
  $("lcd").dataset.tab = name;
  TABS.forEach((t) => $("tab-" + t).setAttribute("aria-selected", String(t === name)));
  try { localStorage.setItem("teamup-tab", name); } catch (e) { /* storage may be blocked */ }
}
TABS.forEach((t) => $("tab-" + t).addEventListener("click", () => showTab(t)));
try {
  const saved = localStorage.getItem("teamup-tab");
  if (TABS.includes(saved)) showTab(saved);
} catch (e) { /* no saved tab yet */ }

// ◀ ▶ choose a Pokémon on the battle screen, and switch screens everywhere else
function nav(dir) {
  if (activeTab() === "battle" && battle.state === "choose" && team.length) return moveSel(dir);
  showTab(TABS[(TABS.indexOf(activeTab()) + dir + TABS.length) % TABS.length]);
}

// ---------- team test: battle a wild Pokemon ----------
const battle = { foe: null, sel: 0, state: "loading", wins: 0, losses: 0, streak: 0, round: 0 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const typesReady = () => Object.keys(typeData).length >= TYPES.length;
const fmt = (n) => "x" + n;

// <sim>
// Best damage multiplier one Pokemon can get against another using its own types.
const best = (att, def) => Math.max(...att.types.map((t) => multiplier(t, def)));
const maxHp = (m) => m.stats.hp * 2 + 60;
const power = (m) => Math.max(m.stats.attack, m.stats["special-attack"]);
const bulk = (m) => (m.stats.defense + m.stats["special-defense"]) / 2;

// Fast, deterministic battle: the faster Pokemon hits first, and each hit uses its best type matchup.
function simulate(a, b) {
  const maxA = maxHp(a), maxB = maxHp(b);
  let hpA = maxA, hpB = maxB;
  const steps = [];
  const order = a.stats.speed >= b.stats.speed ? ["a", "b"] : ["b", "a"];
  for (let round = 0; round < 12 && hpA > 0 && hpB > 0; round++) {
    for (const who of order) {
      if (hpA <= 0 || hpB <= 0) break;
      const att = who === "a" ? a : b, def = who === "a" ? b : a;
      const mult = best(att, def);
      const dmg = mult === 0 ? 0 : Math.max(1, Math.round((power(att) / bulk(def)) * 30 * mult));
      if (who === "a") hpB = Math.max(0, hpB - dmg); else hpA = Math.max(0, hpA - dmg);
      steps.push({ who, name: att.name, mult, dmg, pctA: (hpA / maxA) * 100, pctB: (hpB / maxB) * 100 });
    }
  }
  const win = hpB <= 0 ? true : hpA <= 0 ? false : hpA / maxA > hpB / maxB;
  return { steps, win };
}
// </sim>

function memberFrom(p) {
  return {
    id: p.id, name: p.name.replace(/-/g, " "),
    art: p.sprites.other["official-artwork"].front_default || p.sprites.front_default,
    types: p.types.map((t) => t.type.name),
    stats: Object.fromEntries(p.stats.map((s) => [s.stat.name, s.base_stat])),
  };
}

const typeBadges = (m) => m.types.map((t) => `<span class="type" style="background:${TYPE_COLORS[t]}">${t}</span>`).join("");

function renderBattle() {
  battle.sel = Math.max(0, Math.min(battle.sel, team.length - 1));
  const foe = battle.foe, ally = team[battle.sel];
  if (battle.state === "choose" || battle.state === "loading") {
    $("foe-hp").style.width = "100%";
    $("ally-hp").style.width = "100%";
  }
  $("foe-img").hidden = !foe;
  if (foe) { $("foe-img").src = foe.art; $("foe-img").alt = foe.name; }
  $("foe-name").textContent = foe ? foe.name : "Loading…";
  $("foe-types").innerHTML = foe ? typeBadges(foe) : "";
  $("ally-img").hidden = !ally;
  if (ally) { $("ally-img").src = ally.art; $("ally-img").alt = ally.name; }
  $("ally-name").textContent = ally ? ally.name : "Add Pokémon to your team!";
  $("ally-types").innerHTML = ally ? typeBadges(ally) : "";

  const showOdds = foe && typesReady();
  $("picker").innerHTML = team.map((m, i) => {
    const atk = showOdds ? best(m, foe) : null, def = showOdds ? best(foe, m) : null;
    return `<button type="button" class="pick ${i === battle.sel ? "sel" : ""}" data-i="${i}">
      <img src="${m.art}" alt=""><span>${m.name}</span>` +
      (showOdds ? `<small class="${atk > 1 ? "good" : atk < 1 ? "bad" : ""}">hits ${fmt(atk)}</small>
      <small class="${def > 1 ? "bad" : def < 1 ? "good" : ""}">takes ${fmt(def)}</small>` : "") + `</button>`;
  }).join("");

  $("battle-stats").innerHTML = `<span class="chip">Wins <b>${battle.wins}</b></span>` +
    `<span class="chip">Losses <b>${battle.losses}</b></span><span class="chip">Streak <b>${battle.streak}</b></span>`;
  $("battle-go").hidden = !(battle.state === "choose" && team.length);
  $("battle-next").hidden = !(battle.state === "done" || battle.state === "error");
  if (battle.state === "choose") {
    $("battle-log").textContent = team.length
      ? "Green numbers are good for you. Pick the best match-up!"
      : "Add at least one Pokémon to your team to start testing.";
  }
}

async function newFoe() {
  const token = ++battle.round;
  battle.state = "loading"; battle.foe = null;
  renderBattle();
  $("battle-log").textContent = "A wild Pokémon is approaching…";
  try {
    const p = await api("pokemon/" + (Math.floor(Math.random() * MAX_POKEMON) + 1));
    if (token !== battle.round) return;
    battle.foe = memberFrom(p);
    battle.state = "choose";
  } catch (err) {
    if (token !== battle.round) return;
    battle.state = "error";
    $("battle-log").textContent = "Couldn't find a wild Pokémon. Press NEXT FOE to try again.";
  }
  renderBattle();
}

function moveSel(dir) {
  if (battle.state !== "choose" || !team.length) return;
  battle.sel = (battle.sel + dir + team.length) % team.length;
  renderBattle();
}

async function fight() {
  if (battle.state !== "choose" || !team.length) return;
  if (!typesReady()) { $("battle-log").textContent = "Still loading type data. Try again in a second!"; return; }
  battle.state = "fighting";
  renderBattle();
  const ally = team[battle.sel], foe = battle.foe;
  const { steps, win } = simulate(ally, foe);
  $("battle-log").innerHTML = `<div>${ally.name} vs ${foe.name}!</div>`;
  for (const s of steps) {
    await sleep(800);
    $("ally-hp").style.width = s.pctA + "%";
    $("foe-hp").style.width = s.pctB + "%";
    const note = s.mult === 0 ? " It had no effect!" : s.mult >= 2 ? " Super effective!" : s.mult < 1 ? " Not very effective..." : "";
    $("battle-log").insertAdjacentHTML("beforeend", `<div>${s.name} hits for ${s.dmg}.${note}</div>`);
    sfx("hit");
  }
  await sleep(700);
  battle.state = "done";
  if (win) { battle.wins++; battle.streak++; sfx("win"); } else { battle.losses++; battle.streak = 0; sfx("lose"); }
  $("battle-log").insertAdjacentHTML("beforeend",
    `<div><b>${win ? ally.name + " wins! Your team passed this test." : ally.name + " fainted. Try a better match-up!"}</b></div>`);
  renderBattle();
}

$("picker").addEventListener("click", (e) => {
  const btn = e.target.closest(".pick");
  if (btn && battle.state === "choose") { battle.sel = Number(btn.dataset.i); renderBattle(); }
});
$("battle-go").addEventListener("click", fight);
$("battle-next").addEventListener("click", newFoe);

// D-pad: left/right choose a Pokemon, middle sends it out, up/down scroll the screen
$("dpad-left").addEventListener("click", () => nav(-1));
$("dpad-right").addEventListener("click", () => nav(1));
$("dpad-mid").addEventListener("click", () => { if (activeTab() === "battle") fight(); else showTab("battle"); });
$("dpad-up").addEventListener("click", () => window.scrollBy({ top: -260, behavior: "smooth" }));
$("dpad-down").addEventListener("click", () => window.scrollBy({ top: 260, behavior: "smooth" }));
document.addEventListener("keydown", (e) => {
  if (/INPUT|TEXTAREA/.test(e.target.tagName)) return; // don't steal arrows while typing
  if (e.key === "ArrowLeft") nav(-1);
  else if (e.key === "ArrowRight") nav(1);
});

renderBattle();
newFoe();

// ---------- mini game: Who's That Pokemon? ----------
const game = { started: false, p: null, tries: 0, over: true, score: 0, streak: 0, best: 0, round: 0 };
try { game.best = Number(localStorage.getItem("teamup-best")) || 0; } catch (e) { /* storage may be blocked */ }

// "Mr. Mime" -> "mrmime", so spaces, dots and dashes don't matter when guessing
const norm = (t) => String(t).toLowerCase().replace(/[^a-z0-9]/g, "");
const gameText = (t) => { $("game-msg").textContent = t; };

function gameStats() {
  $("game-stats").innerHTML = `<span class="chip">Score <b>${game.score}</b></span>` +
    `<span class="chip">Streak <b>${game.streak}</b></span><span class="chip">Best <b>${game.best}</b></span>`;
}

function gameButtons() {
  $("game-go").hidden = game.over;
  $("game-guess").hidden = game.over;
  $("game-skip").hidden = game.over;
  $("game-next").hidden = !game.over;
}

async function newRound() {
  const token = ++game.round; // ignore old responses if the player clicks NEXT quickly
  game.p = null; game.over = true; game.tries = 0;
  $("game-art").classList.remove("revealed");
  $("game-img").hidden = true;
  gameText("Loading a mystery Pokémon…");
  gameButtons();
  try {
    const p = await api("pokemon/" + (Math.floor(Math.random() * MAX_POKEMON) + 1));
    if (token !== game.round) return;
    game.p = { id: p.id, name: p.name, shown: p.name.replace(/-/g, " "), types: p.types.map((t) => t.type.name) };
    $("game-img").src = p.sprites.other["official-artwork"].front_default || p.sprites.front_default;
    $("game-img").hidden = false;
    game.over = false;
    gameText("Who's that Pokémon? Type your guess!");
    gameButtons();
    $("game-guess").focus({ preventScroll: true });
  } catch (err) {
    if (token === game.round) { game.p = null; gameText("Couldn't load a Pokémon. Press NEXT to try again."); gameButtons(); }
  }
}

function endRound(won, points) {
  game.over = true;
  $("game-art").classList.add("revealed");
  if (won) {
    game.score += points; game.streak++;
    if (game.score > game.best) {
      game.best = game.score;
      try { localStorage.setItem("teamup-best", game.best); } catch (e) { /* ignore */ }
    }
    sfx("win");
    gameText(`Yes! It's ${game.p.shown}! +${points} points`);
  } else {
    game.streak = 0;
    sfx("lose");
    gameText(`It was ${game.p.shown}!`);
  }
  gameStats();
  gameButtons();
}

$("game-form").addEventListener("submit", (e) => {
  e.preventDefault();
  if (game.over || !game.p) return;
  const guess = norm($("game-guess").value);
  if (!guess) return;
  $("game-guess").value = "";
  // accept the full name, or the part before a dash (e.g. "deoxys" for "deoxys-normal")
  if (guess === norm(game.p.name) || guess === norm(game.p.name.split("-")[0])) return endRound(true, 3 - game.tries);
  game.tries++;
  if (game.tries >= 3) return endRound(false);
  sfx("error");
  gameText(game.tries === 1
    ? `Not quite! Hint: it's a ${game.p.types.join(" / ")} type.`
    : `Not quite! It starts with "${game.p.shown[0].toUpperCase()}" and has ${game.p.shown.replace(/[^a-z]/gi, "").length} letters.`);
});

$("game-skip").addEventListener("click", () => { if (game.p && !game.over) endRound(false); });
$("game-next").addEventListener("click", newRound);

// The game unlocks once all 6 team slots are filled (and locks again if you remove someone).
function updateGameLock() {
  const full = team.length >= MAX_TEAM;
  $("game-lock").hidden = full;
  $("game-body").hidden = !full;
  $("game-lock").textContent = `Locked! Pick all ${MAX_TEAM} Pokémon for your team to play. (${team.length}/${MAX_TEAM})`;
  if (full && !game.started) { game.started = true; newRound(); }
}

gameStats();

// ---------- handheld buttons ----------
$("btn-a").addEventListener("click", () => { showTab("team"); addPokemon(Math.floor(Math.random() * MAX_POKEMON) + 1); }); // A: add random
$("btn-b").addEventListener("click", () => { showTab("team"); sfx("remove"); team.pop(); setStatus(""); update(); });                 // B: remove last
$("btn-start").addEventListener("click", () => { showTab("team"); $("search").focus(); });                                   // START: jump to search
$("btn-select").addEventListener("click", () => { showTab("team"); sfx("remove"); team = []; setStatus("Team cleared."); update(); }); // SELECT: clear team

try { team = JSON.parse(localStorage.getItem("teamup-team")) || []; } catch (e) { team = []; }
update();
loadTypes().then(() => { renderGrid(); renderBattle(); }).catch(() => {
  $("grid").innerHTML = `<p class="hint">Couldn't load type data. Check your internet, then hard refresh (Cmd+Shift+R).</p>`;
});
setTimeout(() => {
  if (!typesReady() && $("grid").textContent.includes("Loading")) {
    $("grid").innerHTML = `<p class="hint">Still loading… Check your internet, make sure all 3 files are updated, then hard refresh (Cmd+Shift+R).</p>`;
  }
}, 8000);
