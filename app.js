/* RepLab — home dumbbell training app. All data stays on the device (localStorage). */
(() => {
  "use strict";
  const KEY = "replab-v1";
  const DAY = 86400000;
  const $ = (s, el = document) => el.querySelector(s);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  // ---------- state ----------
  const blank = () => ({ settings: null, startDate: null, rotation: {}, workouts: [], active: null, swaps: {} });
  let state;
  try { state = Object.assign(blank(), JSON.parse(localStorage.getItem(KEY) || "{}")); } catch { state = blank(); }
  const save = () => localStorage.setItem(KEY, JSON.stringify(state));
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

  let view = "train";
  let sheet = null; // {type, ...}
  let libFilter = { q: "", muscle: "all", equip: "db" };

  // ---------- helpers ----------
  const S = () => state.settings;
  const unit = () => (S() ? S().unit : "lb");
  const program = () => PROGRAMS[S().days];
  const weekNum = () => state.startDate ? Math.floor((Date.now() - new Date(state.startDate).getTime()) / (7 * DAY)) + 1 : 1;
  const phase = () => phaseForWeek(weekNum());
  const fmtW = (w) => (w == null || w === "" ? "" : (+w % 1 ? (+w).toFixed(1).replace(/\.0$/, "") : String(+w)));
  const fmtDate = (iso) => new Date(iso).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
  const fmtDur = (s) => { const m = Math.round(s / 60); return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m} min`; };
  const e1rm = (w, r) => (+w || 0) * (1 + (+r || 0) / 30);
  const uid = () => Math.random().toString(36).slice(2, 10);
  const startOfWeek = (d = new Date()) => { const x = new Date(d); x.setHours(0, 0, 0, 0); const day = (x.getDay() + 6) % 7; x.setDate(x.getDate() - day); return x; };

  function swapKey(dayKey, i) { return `${S().days}-${S().mode}-${dayKey}-${i}`; }
  function slotExercise(day, i) {
    const k = swapKey(day.key, i);
    if (state.swaps[k] && EXERCISES[state.swaps[k]]) return state.swaps[k];
    const base = day.slots[i].id;
    return S().mode === "gym" ? (EXERCISES[base].gym || base) : base;
  }

  function lastEntry(exId, beforeId) {
    for (let i = state.workouts.length - 1; i >= 0; i--) {
      const w = state.workouts[i];
      if (w.id === beforeId) continue;
      const e = w.entries.find((x) => x.exId === exId && x.sets.some((s) => s.done));
      if (e) return { entry: e, date: w.date };
    }
    return null;
  }

  function bestSet(exId) {
    let best = null;
    for (const w of state.workouts) for (const e of w.entries) if (e.exId === exId)
      for (const s of e.sets) if (s.done) {
        const score = EXERCISES[exId].type === "bw" && !+s.w ? +s.r : e1rm(s.w, s.r);
        if (!best || score > best.score) best = { w: s.w, r: s.r, score, date: w.date };
      }
    return best;
  }

  // Double-progression suggestion for the next session.
  function suggest(exId, lo, hi) {
    const ex = EXERCISES[exId];
    const last = lastEntry(exId);
    const each = ex.unilateral ? " per side" : "";
    if (!last) {
      if (ex.type === "bw") return { w: "", r: "", text: `First time: do as many clean reps as you can, up to ${hi}${each}. Use the easier version if you can't get ${lo}.` };
      return { w: "", r: "", text: `First time: pick a weight you could do about ${hi} reps${each} with, with ~3 reps to spare. Adjust between sets.` };
    }
    const done = last.entry.sets.filter((s) => s.done);
    const w = +done[0].w || 0;
    const reps = done.map((s) => +s.r || 0);
    const allTop = reps.every((r) => r >= hi);
    const lastTxt = `Last: ${done.map((s) => (ex.type === "bw" && !+s.w ? `${s.r}` : `${fmtW(s.w)}×${s.r}`)).join(", ")}`;
    if (ex.type === "bw" && !w) {
      return allTop
        ? { w: "", r: "", up: true, text: `${lastTxt}. You hit ${hi}+ on every set, so make it harder: ${ex.progress}` }
        : { w: "", r: "", text: `${lastTxt}. Beat it by 1 rep on any set.` };
    }
    if (allTop) {
      const inc = S().mode === "gym" ? Math.max(S().inc, 5) : S().inc;
      const homeCap = S().mode !== "gym" && ex.equip !== "gym";
      const next = homeCap && w < S().maxDb ? Math.min(w + inc, S().maxDb) : w + inc;
      const capped = homeCap && next > S().maxDb;
      if (!capped) return { w: next, r: "", up: true, text: `${lastTxt}. You hit ${hi} on every set, so go up to ${fmtW(next)} ${unit()}. Expect fewer reps. That's the plan.` };
      return { w, r: "", up: true, text: `${lastTxt}. Your dumbbell is maxed out. Keep ${fmtW(w)} ${unit()} and add reps (up to ~30), or: ${ex.progress}` };
    }
    return { w, r: "", text: `${lastTxt}. Same weight. Beat last time by 1 rep on any set.` };
  }

  // ---------- workout flow ----------
  function startWorkout(dayIdx) {
    const day = program().days[dayIdx];
    const ph = phase();
    state.active = {
      id: uid(), dayIdx, dayKey: day.key, name: day.name, mode: S().mode, days: S().days,
      started: new Date().toISOString(),
      entries: day.slots.map((slot, i) => {
        const exId = slotExercise(day, i);
        const sg = suggest(exId, slot.lo, slot.hi);
        const last = lastEntry(exId);
        const lastDone = last ? last.entry.sets.filter((s) => s.done) : [];
        return {
          exId, lo: slot.lo, hi: slot.hi, slotIdx: i, note: sg.text, up: !!sg.up,
          sets: Array.from({ length: ph.sets }, (_, k) => ({ w: "", r: "", done: false, pw: sg.w === "" ? "" : sg.w, pr: sg.up ? "" : (lastDone[k] ? lastDone[k].r : "") })),
        };
      }),
    };
    save(); render(); window.scrollTo(0, 0);
  }

  function finishWorkout() {
    const a = state.active;
    const entries = a.entries.map((e) => ({ exId: e.exId, lo: e.lo, hi: e.hi, sets: e.sets.filter((s) => s.done).map((s) => ({ w: s.w, r: s.r, done: true })) })).filter((e) => e.sets.length);
    if (!entries.length) { if (confirm("No sets were checked off. Discard this workout?")) { state.active = null; save(); render(); } return; }
    // PRs vs history
    const prs = [];
    for (const e of entries) {
      const prev = bestSet(e.exId);
      const top = e.sets.reduce((b, s) => { const sc = EXERCISES[e.exId].type === "bw" && !+s.w ? +s.r : e1rm(s.w, s.r); return sc > b.sc ? { sc, s } : b; }, { sc: -1 });
      if (prev && top.sc > prev.score) prs.push(`${EXERCISES[e.exId].name}: ${+top.s.w ? fmtW(top.s.w) + " " + unit() + " × " : ""}${top.s.r}`);
    }
    const w = { id: a.id, date: a.started, name: a.name, dayKey: a.dayKey, mode: a.mode, days: a.days, durationSec: Math.round((Date.now() - new Date(a.started)) / 1000), entries };
    state.workouts.push(w);
    if (!state.startDate) state.startDate = a.started;
    const n = program().days.length;
    if (a.days === S().days) state.rotation[S().days] = (a.dayIdx + 1) % n;
    state.active = null;
    stopTimer();
    save();
    sheet = { type: "summary", w, prs };
    render();
  }

  // ---------- rest timer ----------
  let timer = null; // {end, total}
  let tick = null;
  let audio = null;
  function unlockAudio() {
    if (audio) return;
    try { audio = new (window.AudioContext || window.webkitAudioContext)(); } catch {}
  }
  function beep() {
    if (!audio) return;
    try {
      audio.resume();
      [0, 0.25, 0.5].forEach((t) => {
        const o = audio.createOscillator(), g = audio.createGain();
        o.frequency.value = 880; o.connect(g); g.connect(audio.destination);
        g.gain.setValueAtTime(0.0001, audio.currentTime + t);
        g.gain.exponentialRampToValueAtTime(0.3, audio.currentTime + t + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + t + 0.18);
        o.start(audio.currentTime + t); o.stop(audio.currentTime + t + 0.2);
      });
    } catch {}
    if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
  }
  function startTimer(sec) {
    timer = { end: Date.now() + sec * 1000, total: sec };
    clearInterval(tick); tick = setInterval(updateTimer, 250); updateTimer();
  }
  function stopTimer() { timer = null; clearInterval(tick); const el = $("#timer"); if (el) el.hidden = true; }
  function updateTimer() {
    const el = $("#timer"); if (!el) return;
    if (!timer) { el.hidden = true; return; }
    const left = Math.max(0, Math.round((timer.end - Date.now()) / 1000));
    el.hidden = false;
    $("#timer-text").textContent = left ? `Rest ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}` : "Go! Next set";
    $("#timer-bar").style.width = `${100 - (left / timer.total) * 100}%`;
    el.classList.toggle("done", !left);
    if (!left && !timer.beeped) { timer.beeped = true; beep(); setTimeout(() => { if (timer && timer.beeped) stopTimer(); }, 6000); }
  }

  // ---------- views ----------
  function onboarding() {
    return `
    <div class="onb">
      <div class="logo">Rep<span>Lab</span></div>
      <p class="lead">Research-based muscle building with just dumbbells, ready for the gym when you are.</p>
      <form id="onb-form" class="card form">
        <label class="lbl">How many days a week can you train?</label>
        <div class="seg" data-name="days">
          ${[2, 3, 4].map((d) => `<button type="button" class="${d === 3 ? "on" : ""}" data-v="${d}">${d} days</button>`).join("")}
        </div>
        <p class="hint">Not sure? <b>Pick 3.</b> Three full-body days (e.g. Mon/Wed/Fri) is the classic beginner setup. You can change it any time.</p>

        <label class="lbl" for="maxDb">Heaviest single dumbbell</label>
        <div class="row"><input id="maxDb" type="number" inputmode="decimal" value="22" min="1" step="0.5"><select id="unit"><option>lb</option><option>kg</option></select></div>
        <p class="hint">A "44 lb dumbbell set" is usually <b>two 22 lb dumbbells</b>. Enter 22 in that case. If you have one 44 lb dumbbell (or two), enter 44.</p>

        <label class="lbl" for="inc">Smallest weight jump you can make</label>
        <div class="row"><input id="inc" type="number" inputmode="decimal" value="2.5" min="0.5" step="0.5"><span class="unit-l">per dumbbell</span></div>
        <p class="hint">Adjustable spin-lock sets usually go up by 2.5 lb (1.25 kg).</p>
        <button class="btn primary big" type="submit">Build my plan</button>
      </form>
    </div>`;
  }

  function exLine(exId, lo, hi, sets) {
    const ex = EXERCISES[exId];
    return `<li data-action="ex" data-id="${exId}"><span>${esc(ex.name)}</span><span class="muted">${sets} × ${lo}–${hi}${ex.unilateral ? "/side" : ""}</span></li>`;
  }

  function trainView() {
    if (state.active) return activeView();
    const p = program(), ph = phase();
    const next = (state.rotation[S().days] || 0) % p.days.length;
    const sel = sheet && sheet.type === "pickday" ? sheet.idx : next;
    const day = p.days[sel];
    const wkStart = startOfWeek().getTime();
    const thisWeek = state.workouts.filter((w) => new Date(w.date).getTime() >= wkStart).length;
    return `
      <header class="top"><div><div class="eyebrow">Week ${weekNum()} · ${esc(ph.name)}</div><h1>Train</h1></div>
        <button class="icon-btn" data-action="settings" aria-label="Settings">⚙︎</button></header>
      <div class="card hero">
        <div class="eyebrow">${sel === next ? "Up next" : "Selected"} · ${esc(p.name)}</div>
        <h2>${esc(day.name)}</h2>
        <ul class="exlist">${day.slots.map((s, i) => exLine(slotExercise(day, i), s.lo, s.hi, ph.sets)).join("")}</ul>
        <button class="btn primary big" data-action="start" data-idx="${sel}">Start workout</button>
        <div class="daypick">${p.days.map((d, i) => `<button class="chip ${i === sel ? "on" : ""}" data-action="pickday" data-idx="${i}">${esc(d.name)}</button>`).join("")}</div>
      </div>
      <div class="card">
        <div class="kv"><span>This week</span><b>${thisWeek} / ${S().days} workouts</b></div>
        <div class="kv"><span>Sets per exercise</span><b>${ph.sets}</b></div>
        <div class="kv"><span>Effort</span><b>${ph.rir} reps in reserve</b></div>
        <p class="hint">${esc(ph.note)} Rest at least one day between full-body sessions.</p>
      </div>
      <div class="card subtle">
        <b>Equipment:</b> ${S().mode === "gym" ? "Full gym" : "Dumbbells only"} · heaviest ${fmtW(S().maxDb)} ${unit()}
        <p class="hint">Heading to the gym? Switch to <b>Full gym</b> in Settings and every exercise swaps to its gym version.</p>
      </div>`;
  }

  function activeView() {
    const a = state.active, ph = phase();
    return `
      <header class="top"><div><div class="eyebrow" id="elapsed">In progress</div><h1>${esc(a.name)}</h1></div>
        <button class="btn primary" data-action="finish">Finish</button></header>
      <p class="hint pad">Target effort: <b>${esc(ph.rirText)}</b>. Tap ✓ after each set to start the rest timer. Log the weight of <b>one</b> dumbbell. Blank boxes use the grey suggestion.</p>
      ${a.entries.map((e, ei) => {
        const ex = EXERCISES[e.exId];
        const bw = ex.type === "bw";
        return `
        <section class="card excard ${e.sets.every((s) => s.done) ? "complete" : ""}">
          <div class="exhead">
            <button class="exname" data-action="ex" data-id="${e.exId}">${esc(ex.name)} <span class="info">ⓘ</span></button>
            <button class="link" data-action="swap" data-ei="${ei}">Swap</button>
          </div>
          <div class="muted small">${e.sets.length} × ${e.lo}–${e.hi} reps${ex.unilateral ? " per side" : ""} · ${ex.primary.map((m) => MUSCLES[m].name).join(", ")}</div>
          <div class="note ${e.up ? "up" : ""}">${esc(e.note)}</div>
          <div class="sets">
            <div class="setrow head"><span>Set</span><span>${bw ? "+" + unit() : unit()}</span><span>Reps</span><span></span></div>
            ${e.sets.map((s, si) => `
              <div class="setrow ${s.done ? "done" : ""}">
                <span class="n">${si + 1}</span>
                <input inputmode="decimal" type="number" step="0.5" data-ei="${ei}" data-si="${si}" data-f="w" value="${esc(s.w)}" placeholder="${bw ? "0" : esc(fmtW(s.pw)) || "–"}">
                <input inputmode="numeric" type="number" data-ei="${ei}" data-si="${si}" data-f="r" value="${esc(s.r)}" placeholder="${esc(s.pr) || e.hi}">
                <button class="check" data-action="check" data-ei="${ei}" data-si="${si}" aria-label="Complete set">✓</button>
              </div>`).join("")}
          </div>
          <div class="exfoot"><button class="link" data-action="addset" data-ei="${ei}">+ Add set</button>${e.sets.length > 1 ? `<button class="link muted" data-action="rmset" data-ei="${ei}">− Remove set</button>` : ""}</div>
        </section>`;
      }).join("")}
      <button class="btn primary big" data-action="finish">Finish workout</button>
      <button class="btn ghost big" data-action="discard">Discard workout</button>`;
  }

  function libraryView() {
    const q = libFilter.q.toLowerCase();
    const list = Object.entries(EXERCISES)
      .filter(([, e]) => (libFilter.equip === "all" || e.equip === libFilter.equip))
      .filter(([, e]) => libFilter.muscle === "all" || e.primary.includes(libFilter.muscle) || e.secondary.includes(libFilter.muscle))
      .filter(([, e]) => !q || (e.name + " " + e.targets).toLowerCase().includes(q))
      .sort((a, b) => a[1].name.localeCompare(b[1].name));
    return `
      <header class="top"><div><div class="eyebrow">${list.length} exercises</div><h1>Exercises</h1></div></header>
      <input class="search" type="search" placeholder="Search exercises or muscles" value="${esc(libFilter.q)}" data-f="libq">
      <div class="seg small" data-name="equip">
        ${[["db", "Home"], ["gym", "Gym"], ["all", "All"]].map(([v, l]) => `<button type="button" class="${libFilter.equip === v ? "on" : ""}" data-action="libequip" data-v="${v}">${l}</button>`).join("")}
      </div>
      <div class="chips scroll">${[["all", "All muscles"], ...Object.entries(MUSCLES).map(([k, m]) => [k, m.name])].map(([k, n]) => `<button class="chip ${libFilter.muscle === k ? "on" : ""}" data-action="libmuscle" data-v="${k}">${esc(n)}</button>`).join("")}</div>
      <ul class="card list">${list.map(([id, e]) => `
        <li data-action="ex" data-id="${id}"><div><div>${esc(e.name)}</div><div class="muted small">${e.primary.map((m) => MUSCLES[m].name).join(", ")}${e.secondary.length ? " · also " + e.secondary.map((m) => MUSCLES[m].name).join(", ") : ""}</div></div><span class="chev">›</span></li>`).join("") || `<li class="muted">No matches.</li>`}
      </ul>`;
  }

  function volumeThisWeek() {
    const start = startOfWeek().getTime();
    const v = Object.fromEntries(VOLUME_MUSCLES.map((m) => [m, 0]));
    for (const w of state.workouts) if (new Date(w.date).getTime() >= start)
      for (const e of w.entries) {
        const ex = EXERCISES[e.exId]; if (!ex) continue;
        const n = e.sets.length;
        ex.primary.forEach((m) => { if (m in v) v[m] += n; });
        ex.secondary.forEach((m) => { if (m in v) v[m] += n * 0.5; });
      }
    return v;
  }

  function progressView() {
    const v = volumeThisWeek();
    const max = 20;
    const totalSets = state.workouts.reduce((t, w) => t + w.entries.reduce((a, e) => a + e.sets.length, 0), 0);
    const wkStart = startOfWeek().getTime();
    const done = [...new Set(state.workouts.flatMap((w) => w.entries.map((e) => e.exId)))];
    return `
      <header class="top"><div><div class="eyebrow">Your training</div><h1>Progress</h1></div></header>
      <div class="tiles">
        <div class="tile"><b>${state.workouts.length}</b><span>Workouts</span></div>
        <div class="tile"><b>${state.workouts.filter((w) => new Date(w.date).getTime() >= wkStart).length}</b><span>This week</span></div>
        <div class="tile"><b>${totalSets}</b><span>Total sets</span></div>
      </div>
      <div class="card">
        <h3>Sets per muscle this week</h3>
        <p class="hint">Main-target sets count as 1, helper-muscle sets as ½. Research growth range: 10–20 sets a week (marker line). Beginners grow well on less, so 4–12 is a great start.</p>
        <div class="vol">${VOLUME_MUSCLES.map((m) => `
          <div class="volrow" title="${MUSCLES[m].name}: ${v[m]} sets">
            <span class="vname">${esc(MUSCLES[m].name.replace(" (lats & mid-back)", ""))}</span>
            <span class="vtrack"><span class="vfill" style="width:${Math.min(100, (v[m] / max) * 100)}%"></span><span class="vmark" style="left:${(10 / max) * 100}%"></span></span>
            <span class="vnum">${fmtW(v[m])}</span>
          </div>`).join("")}</div>
      </div>
      <div class="card">
        <h3>Personal bests</h3>
        ${done.length ? `<ul class="list flush">${done.map((id) => { const b = bestSet(id); return `<li data-action="exhist" data-id="${id}"><span>${esc(EXERCISES[id].name)}</span><span class="muted">${+b.w ? fmtW(b.w) + " " + unit() + " × " : ""}${b.r}${+b.w ? "" : " reps"} ›</span></li>`; }).join("")}</ul>` : `<p class="muted">Finish your first workout to see your bests here.</p>`}
      </div>
      <div class="card">
        <h3>History</h3>
        ${state.workouts.length ? `<ul class="list flush">${state.workouts.slice().reverse().map((w) => `<li data-action="wk" data-id="${w.id}"><div><div>${esc(w.name)}${w.mode === "gym" ? " · Gym" : ""}</div><div class="muted small">${fmtDate(w.date)} · ${w.entries.reduce((a, e) => a + e.sets.length, 0)} sets · ${fmtDur(w.durationSec)}</div></div><span class="chev">›</span></li>`).join("")}</ul>` : `<p class="muted">No workouts yet.</p>`}
      </div>`;
  }

  function learnView() {
    return `
      <header class="top"><div><div class="eyebrow">Why the plan looks like this</div><h1>The science</h1></div></header>
      ${PRINCIPLES.map((p) => `<div class="card"><h3>${esc(p.title)}</h3><p>${esc(p.body)}</p><p class="cite">${esc(p.cite)}</p></div>`).join("")}
      <h2 class="section">Beginner tips</h2>
      ${TIPS.map((p) => `<div class="card"><h3>${esc(p.title)}</h3><p>${esc(p.body)}</p></div>`).join("")}
      <p class="hint pad">This is general fitness information, not medical advice.</p>`;
  }

  function settingsView() {
    const s = S();
    return `
      <header class="top"><div><div class="eyebrow">RepLab</div><h1>Settings</h1></div><button class="btn" data-action="tab" data-v="train">Done</button></header>
      <div class="card form">
        <label class="lbl">Training days per week</label>
        <div class="seg">${[2, 3, 4].map((d) => `<button type="button" class="${s.days === d ? "on" : ""}" data-action="setdays" data-v="${d}">${d}</button>`).join("")}</div>
        <p class="hint">${esc(PROGRAMS[s.days].blurb)}</p>
        <label class="lbl">Equipment</label>
        <div class="seg">${[["db", "Dumbbells only"], ["gym", "Full gym"]].map(([v, l]) => `<button type="button" class="${s.mode === v ? "on" : ""}" data-action="setmode" data-v="${v}">${l}</button>`).join("")}</div>
        <label class="lbl" for="s-max">Heaviest single dumbbell at home</label>
        <div class="row"><input id="s-max" type="number" inputmode="decimal" value="${s.maxDb}" data-set="maxDb"><select data-set="unit">${["lb", "kg"].map((u) => `<option ${s.unit === u ? "selected" : ""}>${u}</option>`).join("")}</select></div>
        <label class="lbl" for="s-inc">Smallest weight jump</label>
        <input id="s-inc" type="number" inputmode="decimal" value="${s.inc}" data-set="inc">
      </div>
      <div class="card form">
        <h3>Backup</h3>
        <p class="hint">Your data lives only on this phone. Export a backup now and then (save it to Files or iCloud Drive).</p>
        <button class="btn" data-action="export">Export backup</button>
        <label class="btn">Import backup<input type="file" accept="application/json,.json" id="import" hidden></label>
      </div>
      <div class="card form">
        <button class="btn danger" data-action="reset">Erase all data</button>
      </div>
      <p class="hint pad">RepLab v1 · works offline · no account, no tracking.</p>`;
  }

  // ---------- sheets ----------
  function sheetHTML() {
    if (!sheet || sheet.type === "pickday") return "";
    let body = "";
    if (sheet.type === "ex") {
      const e = EXERCISES[sheet.id], b = bestSet(sheet.id);
      const gym = e.gym && e.gym !== sheet.id ? EXERCISES[e.gym] : null;
      body = `
        <div class="eyebrow">${e.equip === "gym" ? "Gym" : "Home"} · rest ${e.rest >= 120 ? e.rest / 60 + " min" : e.rest + " s"}</div>
        <h2>${esc(e.name)}</h2>
        <div class="chips">${e.primary.map((m) => `<span class="chip on">${MUSCLES[m].name}</span>`).join("")}${e.secondary.map((m) => `<span class="chip">${MUSCLES[m].name}</span>`).join("")}</div>
        <h4>What it works</h4><p>${esc(e.targets)}</p>
        <h4>Setup</h4><p>${esc(e.setup)}</p>
        <h4>How to do it</h4><ol>${e.cues.map((c) => `<li>${esc(c)}</li>`).join("")}</ol>
        <h4>Common mistakes</h4><ul>${e.mistakes.map((c) => `<li>${esc(c)}</li>`).join("")}</ul>
        <h4>The research</h4><p>${esc(e.research)}</p>
        <h4>How to progress</h4><p>${esc(e.progress)}</p>
        ${gym ? `<h4>At the gym</h4><p><button class="link" data-action="ex" data-id="${e.gym}">${esc(gym.name)} ›</button></p>` : ""}
        ${b ? `<h4>Your best</h4><p>${+b.w ? fmtW(b.w) + " " + unit() + " × " : ""}${b.r} reps · ${fmtDate(b.date)}</p>` : ""}
        <a class="btn" href="https://www.youtube.com/results?search_query=${encodeURIComponent("how to " + e.name + " proper form")}" target="_blank" rel="noopener">Watch a form demo ↗</a>`;
    } else if (sheet.type === "swap") {
      const a = state.active, e = a.entries[sheet.ei], cur = EXERCISES[e.exId];
      const mode = a.mode;
      const opts = Object.entries(EXERCISES).filter(([id, x]) => id !== e.exId && (mode === "gym" || x.equip !== "gym") && x.primary.some((m) => cur.primary.includes(m)));
      body = `<h2>Swap ${esc(cur.name)}</h2><p class="hint">Same main muscles. Your choice is remembered for this slot in future workouts.</p>
        <ul class="list flush">${opts.map(([id, x]) => `<li data-action="doswap" data-id="${id}"><div><div>${esc(x.name)}</div><div class="muted small">${x.primary.map((m) => MUSCLES[m].name).join(", ")}${x.equip === "gym" ? " · gym" : ""}</div></div><span class="chev">›</span></li>`).join("")}</ul>`;
    } else if (sheet.type === "wk") {
      const w = state.workouts.find((x) => x.id === sheet.id);
      body = `<div class="eyebrow">${fmtDate(w.date)} · ${fmtDur(w.durationSec)}</div><h2>${esc(w.name)}</h2>
        ${w.entries.map((e) => `<div class="histex"><b>${esc(EXERCISES[e.exId].name)}</b><div class="muted">${e.sets.map((s) => (+s.w ? fmtW(s.w) + "×" : "") + s.r).join(" · ")}</div></div>`).join("")}
        <button class="btn danger" data-action="delwk" data-id="${w.id}">Delete this workout</button>`;
    } else if (sheet.type === "exhist") {
      const id = sheet.id, ex = EXERCISES[id];
      const rows = state.workouts.filter((w) => w.entries.some((e) => e.exId === id)).reverse();
      body = `<h2>${esc(ex.name)}</h2>
        ${rows.map((w) => { const e = w.entries.find((x) => x.exId === id); return `<div class="histex"><b>${fmtDate(w.date)}</b><div class="muted">${e.sets.map((s) => (+s.w ? fmtW(s.w) + "×" : "") + s.r).join(" · ")}</div></div>`; }).join("")}
        <button class="btn" data-action="ex" data-id="${id}">How to do it</button>`;
    } else if (sheet.type === "summary") {
      const w = sheet.w;
      const sets = w.entries.reduce((a, e) => a + e.sets.length, 0);
      body = `<div class="big-emoji">💪</div><h2>Workout done</h2>
        <div class="tiles"><div class="tile"><b>${sets}</b><span>Sets</span></div><div class="tile"><b>${fmtDur(w.durationSec)}</b><span>Time</span></div><div class="tile"><b>${state.workouts.length}</b><span>Total</span></div></div>
        ${sheet.prs.length ? `<h4>New personal bests</h4><ul>${sheet.prs.map((p) => `<li>${esc(p)}</li>`).join("")}</ul>` : `<p class="hint">Consistency beats everything. See you next session.</p>`}
        <p class="hint">Next up: <b>${esc(program().days[(state.rotation[S().days] || 0) % program().days.length].name)}</b>. Take at least a day off before it.</p>
        <button class="btn primary big" data-action="close">Nice</button>`;
    }
    return `<div class="scrim" data-action="close"></div><div class="sheet" role="dialog"><button class="sheet-x" data-action="close" aria-label="Close">✕</button>${body}</div>`;
  }

  // ---------- render ----------
  function render() {
    const app = $("#app");
    if (!S()) { app.innerHTML = onboarding(); $("#nav").hidden = true; bindOnboarding(); return; }
    $("#nav").hidden = false;
    const html = { train: trainView, library: libraryView, progress: progressView, learn: learnView, settings: settingsView }[view]();
    app.innerHTML = html;
    $("#sheet").innerHTML = sheetHTML();
    document.body.classList.toggle("noscroll", !!sheet && sheet.type !== "pickday");
    document.querySelectorAll("#nav button").forEach((b) => b.classList.toggle("on", b.dataset.v === view || (view === "settings" && b.dataset.v === "train")));
    updateTimer();
  }

  function bindOnboarding() {
    const f = $("#onb-form");
    f.querySelectorAll(".seg button").forEach((b) => b.addEventListener("click", () => { f.querySelectorAll(".seg button").forEach((x) => x.classList.remove("on")); b.classList.add("on"); }));
    f.addEventListener("submit", (ev) => {
      ev.preventDefault();
      state.settings = {
        days: +f.querySelector(".seg .on").dataset.v,
        maxDb: +$("#maxDb").value || 22, inc: +$("#inc").value || 2.5,
        unit: $("#unit").value, mode: "db",
      };
      save(); view = "train"; render();
    });
  }

  // ---------- events ----------
  document.addEventListener("pointerdown", unlockAudio, { once: true });

  document.addEventListener("input", (ev) => {
    const t = ev.target;
    if (t.dataset.f === "libq") { libFilter.q = t.value; const pos = t.selectionStart; render(); const n = $(".search"); n.focus(); n.setSelectionRange(pos, pos); return; }
    if (t.dataset.ei != null && state.active) {
      const s = state.active.entries[+t.dataset.ei].sets[+t.dataset.si];
      s[t.dataset.f] = t.value; save();
    }
  });

  document.addEventListener("change", (ev) => {
    const t = ev.target;
    if (t.dataset.set) {
      state.settings[t.dataset.set] = t.dataset.set === "unit" ? t.value : (+t.value || state.settings[t.dataset.set]);
      save(); render();
    }
    if (t.id === "import" && t.files[0]) {
      t.files[0].text().then((txt) => {
        try {
          const d = JSON.parse(txt);
          if (!d.settings || !Array.isArray(d.workouts)) throw new Error("bad file");
          if (confirm(`Replace current data with this backup (${d.workouts.length} workouts)?`)) { state = Object.assign(blank(), d); save(); render(); }
        } catch { alert("That doesn't look like a RepLab backup file."); }
      });
    }
  });

  document.addEventListener("click", (ev) => {
    const t = ev.target.closest("[data-action]");
    if (!t) return;
    const a = t.dataset.action;
    const act = state.active;
    switch (a) {
      case "tab": view = t.dataset.v; sheet = null; render(); window.scrollTo(0, 0); break;
      case "settings": view = "settings"; render(); window.scrollTo(0, 0); break;
      case "pickday": sheet = { type: "pickday", idx: +t.dataset.idx }; render(); break;
      case "start": sheet = null; startWorkout(+t.dataset.idx); break;
      case "ex": sheet = { type: "ex", id: t.dataset.id }; render(); $(".sheet") && ($(".sheet").scrollTop = 0); break;
      case "exhist": sheet = { type: "exhist", id: t.dataset.id }; render(); break;
      case "wk": sheet = { type: "wk", id: t.dataset.id }; render(); break;
      case "close": sheet = null; render(); break;
      case "swap": sheet = { type: "swap", ei: +t.dataset.ei }; render(); break;
      case "doswap": {
        const e = act.entries[sheet.ei];
        const day = PROGRAMS[act.days].days[act.dayIdx];
        state.swaps[`${act.days}-${act.mode}-${day.key}-${e.slotIdx}`] = t.dataset.id;
        const sg = suggest(t.dataset.id, e.lo, e.hi);
        Object.assign(e, { exId: t.dataset.id, note: sg.text, up: !!sg.up });
        e.sets.forEach((s) => { if (!s.done) { s.pw = sg.w; s.pr = ""; } });
        sheet = null; save(); render(); break;
      }
      case "check": {
        const e = act.entries[+t.dataset.ei], s = e.sets[+t.dataset.si];
        if (s.done) { s.done = false; save(); render(); break; }
        const bw = EXERCISES[e.exId].type === "bw";
        if (s.w === "" && !bw) s.w = s.pw === "" ? "" : String(s.pw);
        if (s.w === "" && bw) s.w = "0";
        if (s.r === "") s.r = String(s.pr || e.hi);
        if (!bw && (s.w === "" || isNaN(+s.w))) { alert("Enter the weight you used for this set."); break; }
        s.done = true;
        // carry weight forward to the next set's suggestion
        const nxt = e.sets[+t.dataset.si + 1]; if (nxt && !nxt.done) nxt.pw = s.w;
        save(); render();
        const allDone = act.entries.every((x) => x.sets.every((y) => y.done));
        if (!allDone) startTimer(EXERCISES[e.exId].rest); else stopTimer();
        break;
      }
      case "addset": { const e = act.entries[+t.dataset.ei]; const l = e.sets[e.sets.length - 1]; e.sets.push({ w: "", r: "", done: false, pw: l.w || l.pw, pr: "" }); save(); render(); break; }
      case "rmset": { const e = act.entries[+t.dataset.ei]; if (e.sets.length > 1) e.sets.pop(); save(); render(); break; }
      case "finish": finishWorkout(); break;
      case "discard": if (confirm("Discard this workout? Nothing will be saved.")) { state.active = null; stopTimer(); save(); render(); } break;
      case "timer-skip": stopTimer(); break;
      case "timer-add": if (timer) { timer.end += 15000; timer.total += 15; timer.beeped = false; updateTimer(); } break;
      case "timer-sub": if (timer) { timer.end -= 15000; updateTimer(); } break;
      case "libequip": libFilter.equip = t.dataset.v; render(); break;
      case "libmuscle": libFilter.muscle = t.dataset.v; render(); break;
      case "setdays":
        if (state.active) { alert("Finish or discard your current workout first."); break; }
        state.settings.days = +t.dataset.v; save(); render(); break;
      case "setmode":
        if (state.active) { alert("Finish or discard your current workout first."); break; }
        state.settings.mode = t.dataset.v; save(); render(); break;
      case "delwk":
        if (confirm("Delete this workout from your history?")) { state.workouts = state.workouts.filter((w) => w.id !== t.dataset.id); if (!state.workouts.length) state.startDate = null; sheet = null; save(); render(); }
        break;
      case "export": {
        const blob = new Blob([JSON.stringify(state, null, 1)], { type: "application/json" });
        const name = `replab-backup-${new Date().toISOString().slice(0, 10)}.json`;
        const file = new File([blob], name, { type: "application/json" });
        if (navigator.canShare && navigator.canShare({ files: [file] })) navigator.share({ files: [file], title: "RepLab backup" }).catch(() => {});
        else { const u = URL.createObjectURL(blob); const l = document.createElement("a"); l.href = u; l.download = name; l.click(); setTimeout(() => URL.revokeObjectURL(u), 1000); }
        break;
      }
      case "reset":
        if (confirm("Erase ALL workouts and settings? This can't be undone.") && confirm("Really erase everything?")) { state = blank(); save(); stopTimer(); view = "train"; render(); }
        break;
    }
  });

  // elapsed clock for active workout
  setInterval(() => {
    const el = $("#elapsed");
    if (el && state.active) el.textContent = `In progress · ${Math.floor((Date.now() - new Date(state.active.started)) / 60000)} min`;
  }, 1000);

  render();

  if ("serviceWorker" in navigator) window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
})();
