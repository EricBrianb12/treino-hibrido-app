import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { MEALS, TOTAL_KCAL, TOTAL_PROT, WATER_GOAL_ML, BOTTLE_SIZES, DAYS, GYM_REST_SECONDS, STORE_KEY, SYNC_CODE, emptyWeek, bottlesGoal, dayProgress, weekProgress } from "./data.js";

// ---------------- estado ----------------
let store;
try {
  const raw = localStorage.getItem(STORE_KEY);
  if (raw) {
    const parsed = JSON.parse(raw);
    const base = emptyWeek();
    store = { bottleSize: parsed.bottleSize || base.bottleSize, updatedAt: parsed.updatedAt || null, days: { ...base.days, ...(parsed.days||{}) }, cargas: parsed.cargas || {} };
  } else store = emptyWeek();
} catch(e) { store = emptyWeek(); }

let dayId = "seg";
// abre no dia da semana atual (seg=1 ... dom=0)
const jsDay = new Date().getDay();
const map = { 1:"seg", 2:"ter", 3:"qua", 4:"qui", 5:"sex", 6:"sab", 0:"dom" };
dayId = map[jsDay] || "seg";

function save() {
  store.updatedAt = new Date().toISOString();
  try { localStorage.setItem(STORE_KEY, JSON.stringify(store)); } catch(e) {}
  scheduleSync();
}

// ---------------- sync (Supabase) ----------------
const SUPABASE_URL = window.SUPABASE_URL || "";
const SUPABASE_ANON_KEY = window.SUPABASE_ANON_KEY || "";
const SYNC_POLL_MS = 20000; // rede de segurança; a via principal é o Realtime
const supabase = (SUPABASE_URL && SUPABASE_ANON_KEY) ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY) : null;
let syncStatus = "idle"; // idle | syncing | synced | error

function syncStatusLabel(s) {
  return { syncing:"sincronizando…", synced:"sincronizado ✓", error:"erro ao sincronizar" }[s] || "";
}
function syncStatusColor(s) {
  return { syncing:"var(--dim)", synced:"var(--lime)", error:"var(--danger)" }[s] || "var(--dim)";
}

let syncTimer = null;
let pollTimer = null;

function applyRemoteRow(row) {
  if (!row || (store.updatedAt && new Date(row.updated_at) <= new Date(store.updatedAt))) return false;
  const base = emptyWeek();
  store = { ...base, ...row.data, updatedAt: row.updated_at };
  try { localStorage.setItem(STORE_KEY, JSON.stringify(store)); } catch(e) {}
  syncStatus = "synced";
  render();
  return true;
}

async function pullFromCloud(silent) {
  if (!supabase) return false;
  if (!silent) { syncStatus = "syncing"; render(); }
  try {
    const { data, error } = await supabase.from("progress").select("data,updated_at").eq("sync_code", SYNC_CODE).maybeSingle();
    if (error) throw error;
    const applied = applyRemoteRow(data);
    if (!applied) { syncStatus = "synced"; if (!silent) render(); }
    return applied;
  } catch (e) {
    syncStatus = "error";
    render();
    return false;
  }
}

function scheduleSync() {
  if (!supabase) return;
  syncStatus = "syncing";
  clearTimeout(syncTimer);
  syncTimer = setTimeout(pushToCloud, 1200);
}

async function pushToCloud() {
  if (!supabase) return;
  try {
    const updatedAt = store.updatedAt || new Date().toISOString();
    const { error } = await supabase.from("progress").upsert(
      { sync_code: SYNC_CODE, data: store, updated_at: updatedAt },
      { onConflict: "sync_code" }
    );
    if (error) throw error;
    syncStatus = "synced";
  } catch (e) {
    syncStatus = "error";
  }
  render();
}

function startAutoSync() {
  if (!supabase) return;
  pullFromCloud(false);
  clearInterval(pollTimer);
  pollTimer = setInterval(() => pullFromCloud(true), SYNC_POLL_MS);

  supabase
    .channel("progress-" + SYNC_CODE)
    .on("postgres_changes", { event: "*", schema: "public", table: "progress", filter: `sync_code=eq.${SYNC_CODE}` }, (payload) => {
      applyRemoteRow(payload.new);
    })
    .subscribe();
}
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") pullFromCloud(true);
});

// ---------------- helpers ----------------
const esc = (s) => s.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
function slugify(s) {
  return s.toLowerCase()
    .normalize("NFD").replace(/\p{Diacritic}/gu, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}
function exerciseId(dId, blockText) { return dId + "-" + slugify(blockText); }
function lastCargaKg(exId) {
  const arr = (store.cargas && store.cargas[exId]) || [];
  if (!arr.length) return null;
  return arr.reduce((latest, r) => (!latest || r.data > latest.data) ? r : latest, null).kg;
}

// ---------------- configurações ----------------
let settingsOpen = false;
window.toggleSettings = (e) => { e.stopPropagation(); settingsOpen = !settingsOpen; render(); };
window.closeSettingsAnd = (fn) => { fn(); settingsOpen = false; render(); };
window.resetCargas = () => {
  if (!confirm("Apagar todos os pesos (kg) registrados nos exercícios? Isso não pode ser desfeito.")) return;
  store.cargas = {};
  save(); render();
};
window.forceRefresh = async () => {
  try {
    if (window.caches) {
      const keys = await caches.keys();
      await Promise.all(keys.map(k => caches.delete(k)));
    }
    if ("serviceWorker" in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map(r => r.unregister()));
    }
  } catch (e) {}
  location.reload();
};
document.addEventListener("click", (e) => {
  if (!settingsOpen) return;
  if (e.target.closest(".settings-wrap")) return;
  settingsOpen = false;
  render();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && settingsOpen) { settingsOpen = false; render(); }
});

// ---------------- ações ----------------
window.setDay = (id) => { dayId = id; render(); };
window.toggleMeal = (id) => { store.days[dayId].meals[id] = !store.days[dayId].meals[id]; save(); render(); };
window.toggleWorkout = (i) => { store.days[dayId].workout[i] = !store.days[dayId].workout[i]; save(); render(); };
window.setBottle = (ml) => { store.bottleSize = ml; save(); render(); };
window.waterAdd = (n) => {
  const g = bottlesGoal(store);
  store.days[dayId].water = Math.min(g, Math.max(0, store.days[dayId].water + n));
  save(); render();
};
window.saveCarga = (exId, rawVal) => {
  const kg = parseFloat(String(rawVal).replace(",", "."));
  if (!kg || kg <= 0) return;
  if (!store.cargas) store.cargas = {};
  if (!store.cargas[exId]) store.cargas[exId] = [];
  const today = new Date().toISOString().slice(0,10);
  const arr = store.cargas[exId];
  const idx = arr.findIndex(r => r.data === today);
  if (idx >= 0) arr[idx] = { data: today, kg }; else arr.push({ data: today, kg });
  save(); render();
};

// ---------------- timer de treino ----------------
const timer = {
  dayId: null,
  mode: null, // rest | run
  running: false,
  done: false,
  phaseIndex: 0,
  remaining: 0,
  phaseTotal: 0,
  endsAt: null,
};
let timerInterval = null;
let audioCtx = null;
let wakeLock = null;

function fmtTime(s) {
  s = Math.max(0, Math.floor(s));
  return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
}
function timerPhases(day) { return (day && day.runPhases) || []; }
function timerKind(day) {
  if (!day) return null;
  if (day.type === "gym") return "rest";
  if (day.type === "run") return "run";
  return null;
}
function currentPhase(day) { return timerPhases(day)[timer.phaseIndex] || null; }
function liveRemaining() {
  if (timer.running && timer.endsAt) return Math.max(0, Math.ceil((timer.endsAt - Date.now()) / 1000));
  return timer.remaining;
}
function overallRunProgress(day) {
  const phases = timerPhases(day);
  if (!phases.length) return 0;
  const total = phases.reduce((s, p) => s + p.seconds, 0);
  const done = phases.slice(0, timer.phaseIndex).reduce((s, p) => s + p.seconds, 0);
  const elapsedInPhase = Math.max(0, timer.phaseTotal - liveRemaining());
  return Math.min(100, Math.round(((done + elapsedInPhase) / total) * 100));
}

function ensureAudio() {
  if (audioCtx) return;
  try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) {}
}
// Som de fim do timer: arpejo suave tipo sininho (mi–sol–dó), com ataque macio e cauda longa.
function chime() {
  const now = audioCtx.currentTime;
  const master = audioCtx.createGain();
  master.gain.value = 0.9;
  master.connect(audioCtx.destination);
  [659.25, 783.99, 1046.5].forEach((f, i) => {
    const t0 = now + i * 0.16;
    const dur = 1.6 - i * 0.15;
    // fundamental + um harmônico bem baixinho pra dar brilho de sino
    [[f, 0.09], [f * 2, 0.018]].forEach(([freq, peak]) => {
      const o = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      o.type = "sine";
      o.frequency.value = freq;
      o.connect(g); g.connect(master);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(peak, t0 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      o.start(t0); o.stop(t0 + dur + 0.05);
    });
  });
}

function beep(kind) {
  ensureAudio();
  if (audioCtx && audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
  try {
    if (audioCtx && kind === "done") {
      chime();
    } else if (audioCtx) {
      const now = audioCtx.currentTime;
      const freqs = kind === "work" || kind === "hiit" ? [880, 1174] : [523];
      freqs.forEach((f, i) => {
        const o = audioCtx.createOscillator();
        const g = audioCtx.createGain();
        o.type = "sine";
        o.frequency.value = f;
        o.connect(g); g.connect(audioCtx.destination);
        const t0 = now + i * 0.12;
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.exponentialRampToValueAtTime(0.12, t0 + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.16);
        o.start(t0); o.stop(t0 + 0.18);
      });
    }
  } catch (e) {}
  if (navigator.vibrate) {
    navigator.vibrate(kind === "done" ? [200, 80, 200, 80, 220] : kind === "work" || kind === "hiit" ? [160, 40, 160] : [180]);
  }
}
async function requestWakeLock() {
  try {
    if (navigator.wakeLock) wakeLock = await navigator.wakeLock.request("screen");
  } catch (e) {}
}
function releaseWakeLock() {
  if (wakeLock) { try { wakeLock.release(); } catch (e) {} wakeLock = null; }
}

function initTimerForDay(day, { keepIfSame } = {}) {
  if (keepIfSame && timer.dayId === day.id && timer.mode) return;
  const mode = timerKind(day);
  timer.dayId = day.id;
  timer.mode = mode;
  timer.running = false;
  timer.done = false;
  timer.phaseIndex = 0;
  timer.endsAt = null;
  if (mode === "rest") {
    timer.remaining = day.restSeconds || GYM_REST_SECONDS;
    timer.phaseTotal = timer.remaining;
  } else if (mode === "run") {
    const p = timerPhases(day)[0];
    timer.remaining = p ? p.seconds : 0;
    timer.phaseTotal = timer.remaining;
  } else {
    timer.remaining = 0;
    timer.phaseTotal = 0;
  }
}

function startTimerLoop() {
  clearInterval(timerInterval);
  timerInterval = setInterval(onTimerTick, 200);
}
function stopTimerLoop() {
  clearInterval(timerInterval);
  timerInterval = null;
}
function onTimerTick() {
  if (!timer.running) return;
  const left = liveRemaining();
  timer.remaining = left;
  if (left <= 0) {
    timer.remaining = 0;
    finishPhase();
  } else {
    updateTimerLive();
  }
}
function finishPhase() {
  const day = DAYS.find(d => d.id === timer.dayId);
  if (!day) return;
  if (timer.mode === "rest") {
    timer.running = false;
    timer.done = true;
    timer.endsAt = null;
    stopTimerLoop();
    releaseWakeLock();
    beep("done");
    patchTimerCard();
    return;
  }
  const phases = timerPhases(day);
  if (timer.phaseIndex >= phases.length - 1) {
    timer.running = false;
    timer.done = true;
    timer.endsAt = null;
    stopTimerLoop();
    releaseWakeLock();
    beep("done");
    patchTimerCard();
    return;
  }
  timer.phaseIndex += 1;
  const next = phases[timer.phaseIndex];
  timer.phaseTotal = next.seconds;
  timer.remaining = next.seconds;
  timer.endsAt = Date.now() + next.seconds * 1000;
  beep(next.kind || "easy");
  patchTimerCard();
}

window.timerStart = () => {
  const day = DAYS.find(d => d.id === dayId);
  if (!timerKind(day)) return;
  ensureAudio();
  if (timer.dayId !== dayId || !timer.mode || (timer.done && timer.mode === "rest")) {
    initTimerForDay(day);
  }
  if (timer.done && timer.mode === "run") return;
  if (timer.remaining <= 0 && timer.mode === "rest") initTimerForDay(day);
  timer.running = true;
  timer.done = false;
  timer.endsAt = Date.now() + liveRemaining() * 1000;
  startTimerLoop();
  requestWakeLock();
  const phase = currentPhase(day);
  beep(timer.mode === "run" ? (phase && phase.kind) || "easy" : "easy");
  patchTimerCard();
};
window.timerPause = () => {
  if (!timer.running) return;
  timer.remaining = liveRemaining();
  timer.running = false;
  timer.endsAt = null;
  stopTimerLoop();
  releaseWakeLock();
  patchTimerCard();
};
window.timerReset = () => {
  const day = DAYS.find(d => d.id === dayId);
  stopTimerLoop();
  releaseWakeLock();
  initTimerForDay(day);
  patchTimerCard();
};
window.timerSkip = () => {
  const day = DAYS.find(d => d.id === dayId);
  if (!day || timer.mode !== "run" || timer.dayId !== dayId) return;
  if (timer.done) return;
  timer.running = true;
  timer.remaining = 0;
  timer.endsAt = Date.now();
  finishPhase();
  if (timer.done) return;
  timer.running = true;
  startTimerLoop();
  requestWakeLock();
};

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") {
    if (timer.running) {
      onTimerTick();
      requestWakeLock();
    }
  }
});

function timerCardHTML(day) {
  const mode = timerKind(day);
  if (!mode) return "";
  const active = timer.dayId === day.id && timer.mode === mode;
  const running = active && timer.running;
  const done = active && timer.done;
  const remaining = active ? liveRemaining() : (mode === "rest" ? (day.restSeconds || GYM_REST_SECONDS) : (timerPhases(day)[0] || {}).seconds || 0);
  const phaseTotal = active ? timer.phaseTotal : remaining;
  const phasePct = phaseTotal ? Math.max(0, Math.min(100, ((phaseTotal - remaining) / phaseTotal) * 100)) : 0;

  if (mode === "rest") {
    const title = done ? "Descanso acabou" : running ? "Descansando" : "Timer de descanso";
    return `
    <div id="timer-card" class="timer-card ${running ? "running" : ""} ${done ? "done" : ""}">
      <div class="row-between">
        <span class="card-title">⏱ ${title}</span>
        <span class="timer-meta">1 min entre séries</span>
      </div>
      <div class="timer-clock" id="timer-clock" aria-live="polite">${fmtTime(remaining)}</div>
      <div class="bar-outer timer-bar"><div class="bar-inner" id="timer-bar" style="width:${phasePct}%"></div></div>
      <div class="timer-actions">
        ${running
          ? `<button class="timer-btn" onclick="timerPause()">Pausar</button>`
          : `<button class="timer-btn primary" onclick="timerStart()">${done ? "Descansar de novo" : remaining < (day.restSeconds || GYM_REST_SECONDS) && remaining > 0 ? "Continuar" : "Iniciar 1:00"}</button>`}
        <button class="timer-btn" onclick="timerReset()">Reiniciar</button>
      </div>
    </div>`;
  }

  const phases = timerPhases(day);
  const idx = active ? timer.phaseIndex : 0;
  const phase = phases[idx];
  const next = phases[idx + 1];
  const kind = done ? "done" : (phase && phase.kind) || "easy";
  const label = done ? "Treino concluído 🐊" : (phase && phase.label) || "";
  const nextLabel = done ? "" : (next ? "próximo: " + next.label : "próximo: fim do treino");
  const weekPct = active ? overallRunProgress(day) : 0;
  const title = running ? "Corrida em andamento" : done ? "Timer" : "Timer da corrida";
  const pausedMid = active && !running && !done && (idx > 0 || remaining < phaseTotal);
  return `
    <div id="timer-card" class="timer-card ${kind} ${running ? "running" : ""} ${done ? "done" : ""}">
      <div class="row-between">
        <span class="card-title">⏱ ${title}</span>
        <span class="timer-meta">${idx + 1}/${phases.length} · ${weekPct}%</span>
      </div>
      <div class="timer-phase" id="timer-phase">${esc(label)}</div>
      <div class="timer-clock" id="timer-clock" aria-live="polite">${done ? "0:00" : fmtTime(remaining)}</div>
      <div class="timer-next" id="timer-next">${esc(nextLabel)}</div>
      <div class="bar-outer timer-bar"><div class="bar-inner" id="timer-bar" style="width:${done ? 100 : phasePct}%"></div></div>
      <div class="timer-actions">
        ${done
          ? `<button class="timer-btn primary" onclick="timerReset()">Recomeçar</button>`
          : running
            ? `<button class="timer-btn" onclick="timerPause()">Pausar</button>
               <button class="timer-btn" onclick="timerSkip()">Pular</button>`
            : `<button class="timer-btn primary" onclick="timerStart()">${pausedMid ? "Continuar" : "Iniciar treino"}</button>`}
        ${done ? "" : `<button class="timer-btn" onclick="timerReset()">Reiniciar</button>`}
      </div>
    </div>`;
}

function updateTimerLive() {
  if (timer.dayId !== dayId) return;
  const clock = document.getElementById("timer-clock");
  const bar = document.getElementById("timer-bar");
  if (!clock) return;
  clock.textContent = fmtTime(liveRemaining());
  if (bar && timer.phaseTotal) {
    const pct = Math.max(0, Math.min(100, ((timer.phaseTotal - liveRemaining()) / timer.phaseTotal) * 100));
    bar.style.width = pct + "%";
  }
  const day = DAYS.find(d => d.id === dayId);
  if (day && timer.mode === "run") {
    const meta = document.querySelector("#timer-card .timer-meta");
    if (meta) meta.textContent = `${timer.phaseIndex + 1}/${timerPhases(day).length} · ${overallRunProgress(day)}%`;
  }
}
function patchTimerCard() {
  const day = DAYS.find(d => d.id === dayId);
  const el = document.getElementById("timer-card");
  const html = timerCardHTML(day);
  if (!el) return;
  if (!html) { el.remove(); return; }
  el.outerHTML = html;
}

// ---------------- render ----------------
function render() {
  const day = DAYS.find(d => d.id === dayId);
  const dd = store.days[dayId];
  const g = bottlesGoal(store);
  const prog = dayProgress(store, dayId);
  const weekAvg = weekProgress(store);
  const protDone = MEALS.filter(m=>dd.meals[m.id]).reduce((s,m)=>s+m.prot,0);
  const kcalDone = MEALS.filter(m=>dd.meals[m.id]).reduce((s,m)=>s+m.kcal,0);
  const liters = ((dd.water*store.bottleSize)/1000).toFixed(1).replace(".",",");
  const perBottleMin = Math.round(600/g);
  const cadence = perBottleMin >= 60 ? (Math.round(perBottleMin/30)*30/60).toString().replace(".",",")+"h" : perBottleMin+" min";

  document.getElementById("app").innerHTML = `
  <header>
    <div class="row-between" style="align-items:flex-start">
      <div>
        <div class="eyebrow">DESAFIO ATLETA HÍBRIDO 🐊</div>
        <h1>${day.label} — ${esc(day.title)}</h1>
        <div class="subtitle">${esc(day.subtitle)}</div>
      </div>
      <div class="settings-wrap">
        <button aria-label="Configurações" aria-expanded="${settingsOpen}" onclick="toggleSettings(event)" style="flex:none;width:40px;height:40px;border-radius:12px;border:1.5px solid var(--line);background:var(--card);color:var(--text);font-size:18px;cursor:pointer;font-family:inherit">⚙️</button>
        ${settingsOpen ? `
          <div class="settings-menu">
            <div class="card-title" style="margin:2px 8px 8px">Configurações</div>
            <div class="stack" style="margin-top:0">
              <button class="settings-item" onclick="forceRefresh()">🔄 Forçar atualização (limpar cache)</button>
              <button class="settings-item danger" onclick="closeSettingsAnd(resetCargas)">🗑 Resetar kgs registrados</button>
            </div>
          </div>
        ` : ""}
      </div>
    </div>
  </header>

  <nav class="day-row" aria-label="Dias da semana">
    ${DAYS.map(d => {
      const p = dayProgress(store, d.id);
      const cls = (d.id===dayId?"active ":"") + (p===100?"done":"");
      return `<button class="day-btn ${cls}" onclick="setDay('${d.id}')">
        <span class="lbl">${d.label}</span><span class="pct">${p===100?"✓":p+"%"}</span>
      </button>`;
    }).join("")}
  </nav>

  <section class="card">
    <div class="row-between">
      <span class="card-title">Progresso de hoje</span>
      <span class="big-pct ${prog===100?"full":""}">${prog}%</span>
    </div>
    <div class="bar-outer"><div class="bar-inner ${prog===100?"full":""}" style="width:${prog}%"></div></div>
    ${prog===100?`<div class="domin">🐊 Dia dominado. Quem vence o dia, vence a semana.</div>`:""}
  </section>

  <section class="card">
    <div class="row-between">
      <span class="card-title">Alimentação</span>
      <span style="color:var(--dim);font-size:12px">${kcalDone}/${TOTAL_KCAL} kcal · ${protDone}/${TOTAL_PROT}g prot.</span>
    </div>
    <div class="stack">
      ${MEALS.map(m => {
        const c = !!dd.meals[m.id];
        return `<label class="item ${c?"checked":""}">
          <input type="checkbox" ${c?"checked":""} onchange="toggleMeal('${m.id}')">
          <div style="flex:1">
            <div style="display:flex;gap:8px;align-items:baseline">
              <span class="meal-time">${m.time}</span>
              <span class="meal-name strike">${esc(m.name)}</span>
            </div>
            <div class="meal-desc">${esc(m.desc)}</div>
            <div class="meal-macros">~${m.kcal} kcal · ${m.prot}g proteína</div>
          </div>
        </label>`;
      }).join("")}
    </div>
  </section>

  <section class="card">
    <div class="row-between">
      <span class="card-title">Água · Stanley 🥤</span>
      <span style="font-size:12px;font-weight:700;color:${dd.water>=g?"var(--lime)":"var(--dim)"}">${liters}L / 3L</span>
    </div>
    <div class="size-row">
      ${BOTTLE_SIZES.map(b => `<button class="size-btn ${store.bottleSize===b.ml?"active":""}" onclick="setBottle(${b.ml})">${b.label}</button>`).join("")}
    </div>
    <div class="water-goal">Meta: ${g} garrafas entre 8h e 18h</div>
    <div class="water-hint">≈ 1 garrafa a cada ${cadence} · terminou uma? marca aqui</div>
    <div class="water-controls">
      <button class="water-btn" aria-label="Remover garrafa" onclick="waterAdd(-1)">−</button>
      <div class="bottles">
        ${Array.from({length:g}).map((_,i)=>`<div class="bottle ${i<dd.water?"full":""}"></div>`).join("")}
      </div>
      <button class="water-btn add" aria-label="Adicionar garrafa" onclick="waterAdd(1)">+</button>
    </div>
  </section>

  <section class="card">
    <div class="row-between">
      <span class="card-title">${day.type==="run"?"🏃 Corrida":day.type==="gym"?"🏋️ Musculação":"😴 Recuperação"} · ${day.type==="rest"?"hoje é sagrado":"18h20"}</span>
    </div>
    <p class="note">${esc(day.note)}</p>
    ${timerCardHTML(day)}
    <div class="stack" style="margin-top:0">
      ${day.blocks.map((b,i) => {
        const c = !!dd.workout[i];
        const exId = exerciseId(day.id, b.t);
        const lastKg = day.type==="gym" ? lastCargaKg(exId) : null;
        return `<div class="item ${c?"checked":""}" style="cursor:default">
          <input type="checkbox" ${c?"checked":""} onchange="toggleWorkout(${i})">
          ${day.type==="gym" ? `<input type="number" step="0.5" min="0" inputmode="decimal" placeholder="${lastKg!=null?`${lastKg}kg`:"kg"}" onblur="saveCarga('${exId}', this.value)" style="flex:none;width:78px;min-width:78px;background:var(--card-soft);border:1.5px solid var(--line);border-radius:8px;color:var(--text);padding:8px 6px;font-size:15px;font-family:inherit;text-align:center">` : ""}
          <div style="flex:1">
            <div class="strike" style="font-size:13.5px;line-height:1.45">${esc(b.t)}</div>
            ${b.v?`<a class="video-link" href="${b.v}" target="_blank" rel="noopener">▶ ver vídeo</a>`:""}
            ${b.v2?`<a class="video-link" href="${b.v2}" target="_blank" rel="noopener">▶ vídeo 2</a>`:""}
          </div>
        </div>`;
      }).join("")}
    </div>
  </section>

  <section class="card">
    <div class="row-between">
      <span class="card-title">Semana</span>
      <span style="color:var(--mint);font-weight:800">${weekAvg}%</span>
    </div>
    <div class="bar-outer"><div class="bar-inner" style="width:${weekAvg}%"></div></div>
    <div class="footer-note">Meta diária: 6 refeições · ${g} garrafas até 18h · treino completo. Progresso salvo automaticamente neste aparelho.</div>
  </section>

  <section class="card" style="margin-bottom:8px">
    <div class="row-between">
      <span class="card-title">Sincronização 🔄</span>
      <span style="font-size:11px;font-weight:700;color:${syncStatusColor(syncStatus)}">${supabase ? (syncStatusLabel(syncStatus) || "automática") : "não configurada"}</span>
    </div>
    <p class="note">${supabase
      ? "Seu progresso sincroniza em tempo real entre todos os seus aparelhos, sem precisar de código."
      : `Sincronização ainda não configurada. Crie o <code style="color:var(--mint)">config.js</code> a partir do <code style="color:var(--mint)">config.example.js</code> com as credenciais do Supabase.`}</p>
  </section>

  <p class="footer-note" style="text-align:center;margin-bottom:16px"><a href="fotos.html" style="color:var(--dim)">📸 Fotos & peso (área privada) →</a></p>`;
}
render();
startAutoSync();

// PWA
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(()=>{}));
}
