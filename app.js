/* RepLab — personalized home/gym training app. All data stays on the device. */
(() => {
  "use strict";
  const KEY = "replab-v1";
  const DAY = 86400000;
  const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const ICS_DAYS = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"];
  const FEELS = { e: { emoji: "😌", name: "Easy" }, g: { emoji: "💪", name: "Good" }, h: { emoji: "😤", name: "Hard" }, f: { emoji: "❌", name: "Failed" } };
  const $ = (s, el = document) => el.querySelector(s);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  // ---------- state ----------
  const defaultSchedule = () => ({
    days: [{ t: "s", time: "15:15" }, { t: "a", time: "15:15" }, { t: "s", time: "15:15" }, { t: "a", time: "15:15" }, { t: "s", time: "15:15" }, { t: "a", time: "13:00" }, { t: "r", time: "13:00" }],
  });
  const blank = () => ({ settings: null, profile: null, startDate: null, rotation: {}, workouts: [], active: null, swaps: {}, body: [], notes: {}, activity: [], schedule: defaultSchedule() });
  let state;
  function hydrate(obj) {
    const s = Object.assign(blank(), obj || {});
    if (!s.profile) s.profile = defaultProfile();
    for (const k of Object.keys(s.swaps)) if (/^\d/.test(k)) delete s.swaps[k];
    if (!s.schedule || !Array.isArray(s.schedule.days)) s.schedule = defaultSchedule();
    return s;
  }
  try { state = hydrate(JSON.parse(localStorage.getItem(KEY) || "{}")); } catch { state = hydrate(); }
  const save = () => localStorage.setItem(KEY, JSON.stringify(state));
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

  let view = "train";
  let sheet = null;
  let wiz = null;
  let rt = null; // running guided routine
  let libFilter = { q: "", muscle: "all", equip: "db" };

  // ---------- helpers ----------
  const S = () => state.settings;
  const P = () => state.profile;
  const unit = () => (S() ? S().unit : "lb");
  const weekNum = () => state.startDate ? Math.floor((Date.now() - new Date(state.startDate).getTime()) / (7 * DAY)) + 1 : 1;
  const plan = () => buildPlan(S(), P(), weekNum(), state.swaps);
  const fmtW = (w) => (w == null || w === "" ? "" : (+w % 1 ? (+w).toFixed(1).replace(/\.0$/, "") : String(+w)));
  const fmtDate = (iso) => new Date(iso).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
  const fmtShort = (t) => new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  const fmtDur = (s) => { const m = Math.round(s / 60); return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m} min`; };
  const fmtTime = (hhmm) => { const [h, m] = hhmm.split(":").map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`; };
  const e1rm = (w, r) => (+w || 0) * (1 + (+r || 0) / 30);
  const uid = () => Math.random().toString(36).slice(2, 10);
  const dayStart = (d = new Date()) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
  const startOfWeek = (d = new Date()) => { const x = dayStart(d); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };
  const todayIdx = () => (new Date().getDay() + 6) % 7;
  const greeting = () => { const h = new Date().getHours(); return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening"; };
  const thumb = (id) => Anim.svg(id, "thumb", 1);
  const setScore = (exId, s) => (EXERCISES[exId].type === "bw" && !+s.w ? +s.r : e1rm(s.w, s.r));

  function sessionsFor(exId, n = 99) {
    const out = [];
    for (let i = state.workouts.length - 1; i >= 0 && out.length < n; i--) {
      const e = state.workouts[i].entries.find((x) => x.exId === exId && x.sets.length);
      if (e) out.push({ e, date: state.workouts[i].date });
    }
    return out;
  }
  const lastEntry = (exId) => { const s = sessionsFor(exId, 1)[0]; return s ? { entry: s.e, date: s.date } : null; };
  const sessionBest = (exId, e) => Math.max(...e.sets.map((s) => setScore(exId, s)));

  function bestSet(exId) {
    let best = null;
    for (const w of state.workouts) for (const e of w.entries) if (e.exId === exId)
      for (const s of e.sets) { const score = setScore(exId, s); if (!best || score > best.score) best = { w: s.w, r: s.r, score, date: w.date }; }
    return best;
  }

  // Stalled = the last 3 sessions all failed to beat the session before them.
  function plateaued(exId) {
    const ss = sessionsFor(exId, 4);
    if (ss.length < 4) return false;
    const base = sessionBest(exId, ss[3].e);
    return ss.slice(0, 3).every((x) => sessionBest(exId, x.e) <= base);
  }

  function weeksStreak() {
    let n = 0, wk = startOfWeek().getTime();
    const has = (t) => state.workouts.some((w) => { const d = new Date(w.date).getTime(); return d >= t && d < t + 7 * DAY; });
    if (!has(wk)) wk -= 7 * DAY;
    while (has(wk)) { n++; wk -= 7 * DAY; }
    return n;
  }

  // Double progression + effort ratings + plateau detection.
  function suggest(exId, lo, hi) {
    const ex = EXERCISES[exId];
    const last = lastEntry(exId);
    const each = ex.unilateral ? " per side" : "";
    if (!last) {
      if (ex.type === "bw") return { w: "", text: `First time: do as many clean reps as you can, up to ${hi}${each}. Use the easier version if you can't get ${lo}.` };
      return { w: "", text: `First time: pick a weight you could do about ${hi} reps${each} with, with ~3 reps to spare. Adjust between sets.` };
    }
    const done = last.entry.sets;
    const w = +done[0].w || 0;
    const feels = done.map((s) => s.feel).filter(Boolean);
    const allTop = done.every((s) => (+s.r || 0) >= hi);
    const allEasy = feels.length && feels.length === done.length && feels.every((f) => f === "e");
    const lastTxt = `Last: ${done.map((s) => (ex.type === "bw" && !+s.w ? `${s.r}` : `${fmtW(s.w)}×${s.r}`) + (s.feel ? FEELS[s.feel].emoji : "")).join(", ")}`;
    const stall = plateaued(exId) ? ` ⚠️ Stalled for 3 sessions. Try: ${ex.progress} Or do one session 10% lighter, then build back up.` : "";
    let r;
    if (feels.includes("f")) r = { w, text: `${lastTxt}. You hit failure, so keep the weight and aim for clean reps, stopping 1–2 short.` };
    else if (ex.type === "bw" && !w) {
      r = allTop ? { w: "", up: true, text: `${lastTxt}. You hit ${hi}+ on every set, so make it harder: ${ex.progress}` }
        : { w: "", text: `${lastTxt}. ${allEasy ? "That felt easy. Push for 2–3 more reps per set." : "Beat it by 1 rep on any set."}` };
    } else {
      const inc = S().mode === "gym" ? Math.max(S().inc, 5) : S().inc;
      const homeCap = S().mode !== "gym" && ex.equip !== "gym";
      const next = homeCap && w < S().maxDb ? Math.min(w + inc, S().maxDb) : w + inc;
      const capped = homeCap && next > S().maxDb;
      const mid = Math.round((lo + hi) / 2);
      const easyJump = allEasy && done.every((s) => (+s.r || 0) >= mid);
      if ((allTop || easyJump) && !capped) r = { w: next, up: true, text: `${lastTxt}. ${allTop ? `You hit ${hi} on every set` : "That felt easy"}, so go up to ${fmtW(next)} ${unit()}. Expect fewer reps. That's the plan.` };
      else if (allTop) r = { w, up: true, text: `${lastTxt}. Your dumbbell is maxed out. Keep ${fmtW(w)} ${unit()} and add reps (up to ~30), or: ${ex.progress}` };
      else r = { w, text: `${lastTxt}. Same weight. ${allEasy ? "It felt easy, so push for 2–3 more reps per set." : "Beat last time by 1 rep on any set."}` };
    }
    r.text += stall; r.stall = !!stall;
    return r;
  }

  // ---------- workout flow ----------
  function startWorkout(dayIdx) {
    const day = plan().days[dayIdx];
    state.active = {
      id: uid(), dayIdx, dayKey: day.key, name: day.name, mode: S().mode, days: S().days, warmedUp: false,
      started: new Date().toISOString(),
      entries: day.slots.map((slot) => {
        const sg = suggest(slot.exId, slot.lo, slot.hi);
        const last = lastEntry(slot.exId);
        const lastDone = last ? last.entry.sets : [];
        return {
          exId: slot.exId, homeId: slot.id, lo: slot.lo, hi: slot.hi, rest: slot.rest, focus: slot.focus, note: sg.text, up: !!sg.up, stall: sg.stall,
          sets: Array.from({ length: slot.sets }, (_, k) => ({ w: "", r: "", done: false, pw: sg.w, pr: sg.up ? "" : (lastDone[k] ? lastDone[k].r : "") })),
        };
      }),
    };
    save(); render(); window.scrollTo(0, 0);
  }

  function finishWorkout() {
    const a = state.active;
    const entries = a.entries.map((e) => ({ exId: e.exId, lo: e.lo, hi: e.hi, sets: e.sets.filter((s) => s.done).map((s) => ({ w: s.w, r: s.r, done: true, ...(s.feel ? { feel: s.feel } : {}) })) })).filter((e) => e.sets.length);
    if (!entries.length) { if (confirm("No sets were checked off. Discard this workout?")) { state.active = null; save(); render(); } return; }
    const prs = [];
    for (const e of entries) {
      const prev = bestSet(e.exId);
      const top = e.sets.reduce((b, s) => { const sc = setScore(e.exId, s); return sc > b.sc ? { sc, s } : b; }, { sc: -1 });
      if (prev && top.sc > prev.score) prs.push(`${EXERCISES[e.exId].name}: ${+top.s.w ? fmtW(top.s.w) + " " + unit() + " × " : ""}${top.s.r}`);
    }
    const w = { id: a.id, date: a.started, name: a.name, dayKey: a.dayKey, mode: a.mode, days: a.days, durationSec: Math.round((Date.now() - new Date(a.started)) / 1000), entries };
    state.workouts.push(w);
    if (!state.startDate) state.startDate = a.started;
    if (a.days === S().days) state.rotation[S().days] = (a.dayIdx + 1) % PROGRAMS[S().days].days.length;
    state.active = null;
    stopTimer(); save();
    sheet = { type: "summary", w, prs };
    render();
  }

  // ---------- sound ----------
  let audio = null;
  function unlockAudio() { if (!audio) try { audio = new (window.AudioContext || window.webkitAudioContext)(); } catch {} }
  function beep(n = 3, freq = 880) {
    if (audio) try {
      audio.resume();
      for (let i = 0; i < n; i++) {
        const t = i * 0.25, o = audio.createOscillator(), g = audio.createGain();
        o.frequency.value = freq; o.connect(g); g.connect(audio.destination);
        g.gain.setValueAtTime(0.0001, audio.currentTime + t);
        g.gain.exponentialRampToValueAtTime(0.3, audio.currentTime + t + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + t + 0.18);
        o.start(audio.currentTime + t); o.stop(audio.currentTime + t + 0.2);
      }
    } catch {}
    if (navigator.vibrate) navigator.vibrate(n > 1 ? [200, 100, 200] : 150);
  }

  // ---------- rest timer ----------
  let timer = null, tick = null;
  function startTimer(sec) { timer = { end: Date.now() + sec * 1000, total: sec }; clearInterval(tick); tick = setInterval(updateTimer, 250); updateTimer(); }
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

  // ---------- guided routines ----------
  let rtTick = null;
  function startRoutine(key) {
    stopTimer();
    rt = { key, steps: routineSteps(key), i: 0, phase: "work", end: 0, paused: false, left: 0, done: false, started: Date.now() };
    rt.end = Date.now() + rt.steps[0].sec * 1000;
    sheet = { type: "routine" };
    clearInterval(rtTick); rtTick = setInterval(routineTick, 250);
    render();
  }
  function routineGo(i) {
    if (i >= rt.steps.length) return routineFinish();
    rt.i = Math.max(0, i); rt.phase = "work"; rt.paused = false; rt.end = Date.now() + rt.steps[rt.i].sec * 1000; render();
  }
  function routineFinish() {
    clearInterval(rtTick); rt.done = true; beep(3, 1046);
    const mins = Math.max(1, Math.round((Date.now() - rt.started) / 60000));
    if (rt.key === "warmup") { if (state.active) state.active.warmedUp = true; }
    else state.activity.push({ date: new Date().toISOString(), key: rt.key, min: mins });
    save(); render();
  }
  function routineTick() {
    if (!rt || rt.done || rt.paused) return;
    const left = Math.max(0, Math.ceil((rt.end - Date.now()) / 1000));
    const el = $("#rt-time");
    if (el) el.textContent = `0:${String(left).padStart(2, "0")}`.replace(/^0:(\d{3})/, "$1");
    const bar = $("#rt-bar");
    if (bar) { const st = rt.steps[rt.i], total = rt.phase === "work" ? st.sec : st.rest; bar.style.width = `${100 - (left / total) * 100}%`; }
    if (left <= 3 && left > 0 && rt.lastBeep !== left) { rt.lastBeep = left; beep(1, 660); }
    if (left === 0) {
      const st = rt.steps[rt.i];
      if (rt.phase === "work" && st.rest) { rt.phase = "rest"; rt.end = Date.now() + st.rest * 1000; beep(1, 990); render(); }
      else { beep(1, 990); routineGo(rt.i + 1); }
    }
  }
  function routineHTML() {
    const r = ROUTINES[rt.key];
    if (rt.done) return `<div class="big-emoji">${r.icon}</div><h2>${esc(r.name)} done!</h2>
      <p class="hint">${rt.key === "warmup" ? esc(r.after) : "Logged. It shows on your training calendar in Progress."}</p>
      <button class="btn primary big" data-action="rtclose">${rt.key === "warmup" ? "Start lifting" : "Done"}</button>`;
    const st = rt.steps[rt.i], next = rt.steps[rt.i + 1];
    const left = rt.paused ? rt.left : Math.max(0, Math.ceil((rt.end - Date.now()) / 1000));
    const resting = rt.phase === "rest";
    return `
      <div class="eyebrow">${esc(r.name)} · ${rt.i + 1}/${rt.steps.length}${r.rounds > 1 ? ` · round ${st.round}/${r.rounds}` : ""}</div>
      <div class="demo">${Anim.animated(resting && next ? next.anim : st.anim)}</div>
      <h2>${resting ? "Rest. Next up: " + esc(next ? next.name : "") : esc(st.name)}</h2>
      <p class="hint">${esc(resting && next ? next.cue : st.cue)}</p>
      <div class="rt-clock ${resting ? "rest" : ""}"><span id="rt-time">0:${String(left).padStart(2, "0")}</span><div class="rt-track"><span id="rt-bar"></span></div></div>
      <div class="rt-ctrl">
        <button class="btn" data-action="rtprev" ${rt.i ? "" : "disabled"}>‹ Back</button>
        <button class="btn primary" data-action="rtpause">${rt.paused ? "▶ Resume" : "❚❚ Pause"}</button>
        <button class="btn" data-action="rtnext">Skip ›</button>
      </div>
      ${!resting && next ? `<p class="hint center">Next: ${esc(next.name)}</p>` : ""}`;
  }

  // ---------- charts ----------
  function lineChart(pts, yLabel) {
    if (pts.length < 2) return `<p class="hint">Log at least 2 sessions to see your chart.</p>`;
    const W = 330, H = 160, pl = 36, pr = 12, pt = 12, pb = 24;
    const ys = pts.map((p) => p.y), xs = pts.map((p) => p.t);
    let y0 = Math.min(...ys), y1 = Math.max(...ys);
    if (y0 === y1) { y0 -= 1; y1 += 1; }
    const pad = (y1 - y0) * 0.2; y0 = Math.max(0, y0 - pad); y1 += pad;
    const x0 = Math.min(...xs), x1 = Math.max(...xs);
    const X = (t) => pl + (x1 === x0 ? 0.5 : (t - x0) / (x1 - x0)) * (W - pl - pr);
    const Y = (v) => pt + (1 - (v - y0) / (y1 - y0)) * (H - pt - pb);
    const ticks = [0, 0.5, 1].map((k) => y0 + (y1 - y0) * k);
    const path = pts.map((p, i) => `${i ? "L" : "M"}${X(p.t).toFixed(1)},${Y(p.y).toFixed(1)}`).join(" ");
    return `<figure class="chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(yLabel)} over time">
      ${ticks.map((v) => `<line x1="${pl}" x2="${W - pr}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}" stroke="#2e3139" stroke-width="1"/><text x="${pl - 6}" y="${(Y(v) + 4).toFixed(1)}" text-anchor="end" class="ax">${Math.round(v)}</text>`).join("")}
      <text x="${pl}" y="${H - 6}" class="ax">${fmtShort(x0)}</text><text x="${W - pr}" y="${H - 6}" text-anchor="end" class="ax">${fmtShort(x1)}</text>
      <path d="${path}" fill="none" stroke="#ff7a45" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
      ${pts.map((p) => `<circle cx="${X(p.t).toFixed(1)}" cy="${Y(p.y).toFixed(1)}" r="4" fill="#ff7a45" stroke="#1a1c21" stroke-width="2"/>`).join("")}
      ${pts.map((p) => `<circle cx="${X(p.t).toFixed(1)}" cy="${Y(p.y).toFixed(1)}" r="14" fill="transparent" data-action="tip" data-tip="${esc(fmtShort(p.t) + ": " + p.label)}"/>`).join("")}
    </svg><figcaption class="tip">${esc(yLabel)} · tap a point for details</figcaption></figure>`;
  }

  function heatmap() {
    const weeks = 12, start = startOfWeek().getTime() - (weeks - 1) * 7 * DAY;
    const lifted = new Set(state.workouts.map((w) => dayStart(new Date(w.date)).getTime()));
    const active = new Set(state.activity.map((a) => dayStart(new Date(a.date)).getTime()));
    const today = dayStart().getTime();
    let cells = "";
    for (let w = 0; w < weeks; w++) for (let d = 0; d < 7; d++) {
      const t = start + (w * 7 + d) * DAY;
      const cls = lifted.has(t) ? "lift" : active.has(t) ? "act" : "";
      cells += `<rect x="${22 + w * 19}" y="${d * 17}" width="15" height="14" rx="3" class="hm ${cls} ${t === today ? "today" : ""} ${t > today ? "future" : ""}"><title>${fmtShort(t)}${cls === "lift" ? ": lifted" : cls === "act" ? ": active recovery" : ""}</title></rect>`;
    }
    const labels = ["M", "", "W", "", "F", "", "S"].map((l, d) => `<text x="0" y="${d * 17 + 11}" class="ax">${l}</text>`).join("");
    return `<svg class="heat" viewBox="0 0 ${22 + weeks * 19} ${7 * 17}" role="img" aria-label="Training days, last 12 weeks">${labels}${cells}</svg>
      <div class="mm-key"><span><i style="background:#ff7a45"></i>Lifted</span><span><i style="background:rgba(255,122,69,.4)"></i>Mobility / cardio</span><span><i style="background:#23262d"></i>Rest</span></div>`;
  }

  // ---------- photos (IndexedDB, stays on device) ----------
  const PhotoDB = (() => {
    let dbp;
    const open = () => dbp || (dbp = new Promise((res, rej) => {
      const r = indexedDB.open("replab-photos", 1);
      r.onupgradeneeded = () => r.result.createObjectStore("photos", { keyPath: "id" });
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    }));
    const run = (mode, fn) => open().then((db) => new Promise((res, rej) => {
      const t = db.transaction("photos", mode); const req = fn(t.objectStore("photos"));
      t.oncomplete = () => res(req && req.result); t.onerror = () => rej(t.error);
    }));
    return { put: (p) => run("readwrite", (s) => s.put(p)), all: () => run("readonly", (s) => s.getAll()), del: (id) => run("readwrite", (s) => s.delete(id)) };
  })();
  let photos = [];
  function loadPhotos() {
    return PhotoDB.all().then((list) => {
      photos.forEach((p) => URL.revokeObjectURL(p.url));
      photos = (list || []).sort((a, b) => a.date.localeCompare(b.date)).map((p) => ({ ...p, url: URL.createObjectURL(p.blob) }));
    }).catch(() => { photos = []; });
  }
  function compress(file) {
    return new Promise((res, rej) => {
      const img = new Image(), u = URL.createObjectURL(file);
      img.onload = () => {
        const k = Math.min(1, 1080 / Math.max(img.width, img.height));
        const c = document.createElement("canvas"); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        c.getContext("2d").drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(u);
        c.toBlob((b) => (b ? res(b) : rej(new Error("encode"))), "image/jpeg", 0.82);
      };
      img.onerror = () => { URL.revokeObjectURL(u); rej(new Error("load")); };
      img.src = u;
    });
  }

  // ---------- calendar (.ics) ----------
  function buildICS() {
    const pad = (n) => String(n).padStart(2, "0");
    const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
    const ev = [];
    state.schedule.days.forEach((d, i) => {
      if (d.t === "r") return;
      const now = new Date(), first = dayStart(now);
      first.setDate(first.getDate() + ((i - todayIdx() + 7) % 7));
      const [h, m] = d.time.split(":").map(Number);
      const dt = `${first.getFullYear()}${pad(first.getMonth() + 1)}${pad(first.getDate())}T${pad(h)}${pad(m)}00`;
      const lift = d.t === "s";
      ev.push(["BEGIN:VEVENT", `UID:replab-${i}-${stamp}@replab`, `DTSTAMP:${stamp}`, `DTSTART:${dt}`,
        `DURATION:PT${lift ? P().minutes || 45 : 20}M`, `RRULE:FREQ=WEEKLY;BYDAY=${ICS_DAYS[i]}`,
        `SUMMARY:${lift ? "💪 RepLab workout" : "🧘 RepLab mobility / cardio"}`,
        `DESCRIPTION:${lift ? "Open RepLab and start your next workout." : "Open RepLab: Mobility & stretch or Indoor cardio."}`,
        "BEGIN:VALARM", "TRIGGER:-PT15M", "ACTION:DISPLAY", "DESCRIPTION:RepLab in 15 minutes", "END:VALARM", "END:VEVENT"].join("\r\n"));
    });
    return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//RepLab//EN", "CALSCALE:GREGORIAN", ...ev, "END:VCALENDAR"].join("\r\n");
  }

  // ---------- setup wizard ----------
  const STEPS = ["name", "goal", "exp", "days", "minutes", "focus", "limits", "equip", "body", "summary"];
  function openWizard() {
    wiz = { step: 0, settings: Object.assign({ days: 3, mode: "db", unit: "lb", maxDb: 22, inc: 2.5 }, S() || {}), profile: Object.assign(defaultProfile(), JSON.parse(JSON.stringify(P()))) };
  }
  function opt(field, val, title, desc, multi) {
    const cur = field.startsWith("s.") ? wiz.settings[field.slice(2)] : wiz.profile[field];
    const on = multi ? cur.includes(val) : cur === val;
    return `<button type="button" class="opt ${on ? "on" : ""}" data-action="wopt" data-f="${field}" data-v="${esc(val)}" data-multi="${multi ? 1 : ""}">
      <span class="opt-t">${esc(title)}</span>${desc ? `<span class="opt-d">${esc(desc)}</span>` : ""}<span class="opt-c">${on ? "✓" : ""}</span></button>`;
  }
  function wizardView() {
    const s = wiz.settings, p = wiz.profile, step = STEPS[wiz.step];
    let body = "";
    if (step === "name") body = `<div class="logo">Rep<span>Lab</span></div>
      <h2>Let's build your plan</h2><p class="hint">A few quick questions and RepLab builds a research-based program around you. Takes 1 minute.</p>
      <label class="lbl" for="w-name">What should we call you?</label><input id="w-name" data-w="name" value="${esc(p.name)}" placeholder="Your first name" autocomplete="given-name">`;
    if (step === "goal") body = `<h2>What's your main goal?</h2>${Object.entries(GOALS).map(([k, g]) => opt("goal", k, g.name, g.desc)).join("")}`;
    if (step === "exp") body = `<h2>How much have you lifted before?</h2>${Object.entries(EXPERIENCE).map(([k, g]) => opt("exp", k, g.name, g.desc)).join("")}`;
    if (step === "days") body = `<h2>How many lifting days a week?</h2><p class="hint">Be realistic. Consistency beats ambition. Other days can be mobility or cardio.</p>
      ${opt("s.days", 2, "2 days", "Full body twice a week. Minimum effective dose.")}
      ${opt("s.days", 3, "3 days (recommended)", "Full body, e.g. Mon/Wed/Fri. The classic beginner setup.")}
      ${opt("s.days", 4, "4 days", "Upper/lower split. More volume, for when you're consistent.")}`;
    if (step === "minutes") body = `<h2>How long per workout?</h2><p class="hint">RepLab trims sets and exercises to fit.</p>
      ${[[30, "Quick & focused"], [45, "The sweet spot"], [60, "Full sessions"], [75, "Plenty of time"]].map(([m, d]) => opt("minutes", m, `${m} min`, d)).join("")}`;
    if (step === "focus") body = `<h2>Anything you want to prioritize?</h2><p class="hint">Pick up to 2. Those muscles get an extra set, go first in the workout, and get extra exercises if needed. Or skip it for a balanced plan.</p>
      <div class="optgrid">${Object.entries(FOCUS_GROUPS).map(([k, g]) => opt("focus", k, g.name, "", true)).join("")}</div>`;
    if (step === "limits") body = `<h2>Any aches or injuries?</h2><p class="hint">RepLab swaps out exercises that commonly bother these areas. Always see a professional for pain that persists.</p>
      <div class="optgrid">${Object.entries(LIMITS).map(([k, g]) => opt("limits", k, g.name, "", true)).join("")}</div>`;
    if (step === "equip") body = `<h2>Your equipment</h2>
      ${opt("s.mode", "db", "Dumbbells at home", "No bench or pull-up bar needed")}
      ${opt("s.mode", "gym", "Full gym", "Barbells, cables and machines")}
      <label class="lbl" for="w-max">Heaviest single dumbbell</label>
      <div class="row"><input id="w-max" type="number" inputmode="decimal" data-w="s.maxDb" value="${s.maxDb}"><select data-w="s.unit">${["lb", "kg"].map((u) => `<option ${s.unit === u ? "selected" : ""}>${u}</option>`).join("")}</select></div>
      <p class="hint">A "44 lb set" is usually <b>two 22 lb dumbbells</b>. Enter 22 in that case.</p>
      <label class="lbl" for="w-inc">Smallest weight jump</label>
      <input id="w-inc" type="number" inputmode="decimal" data-w="s.inc" value="${s.inc}">`;
    if (step === "body") body = `<h2>Your body weight</h2><p class="hint">Optional. Used for your protein target and weight chart. Stays on your phone.</p>
      <div class="row"><input type="number" inputmode="decimal" data-w="bodyweight" value="${esc(p.bodyweight)}" placeholder="e.g. 160"><span class="unit-l">${s.unit}</span></div>`;
    if (step === "summary") {
      const pl = buildPlan(s, p, 1, state.swaps);
      const prot = proteinRange(p, s.unit);
      body = `<h2>${p.name ? esc(p.name) + ", here's" : "Here's"} your plan</h2>
        <div class="tags"><span class="chip on">${esc(GOALS[p.goal].name)}</span><span class="chip">${s.days} days/week</span><span class="chip">~${p.minutes} min</span><span class="chip">${s.mode === "gym" ? "Gym" : "Home dumbbells"}</span>
        ${p.focus.map((f) => `<span class="chip">Focus: ${FOCUS_GROUPS[f].name}</span>`).join("")}</div>
        ${pl.days.map((d) => `<div class="card plan-day"><div class="pd-head"><b>${esc(d.name)}</b><span class="muted small">~${d.minutes} min</span></div>
          <ul class="exlist">${d.slots.map((sl) => `<li>${thumb(sl.exId)}<span class="grow">${esc(EXERCISES[sl.exId].name)}${sl.focus ? ' <span class="star">★</span>' : ""}</span><span class="muted">${sl.sets}×${sl.lo}–${sl.hi}</span></li>`).join("")}</ul></div>`).join("")}
        ${p.limits.map((l) => `<p class="hint">🩹 ${esc(LIMITS[l].note)}</p>`).join("")}
        ${prot ? `<p class="hint">🥩 Protein target: <b>${prot} a day</b> (1.6–2.2 g/kg, Morton et al. 2018).</p>` : ""}
        <p class="hint">📅 Set your training days and times in Settings → My week.</p>`;
    }
    const last = wiz.step === STEPS.length - 1, firstTime = !S();
    return `<div class="wiz">
      <div class="wiz-top">${wiz.step > 0 ? `<button class="link" data-action="wback">‹ Back</button>` : firstTime ? "<span></span>" : `<button class="link" data-action="wcancel">Cancel</button>`}
        <div class="wiz-prog"><span style="width:${((wiz.step + 1) / STEPS.length) * 100}%"></span></div><span class="muted small">${wiz.step + 1}/${STEPS.length}</span></div>
      <div class="wiz-body">${body}</div>
      <button class="btn primary big" data-action="wnext">${last ? (firstTime ? "Start training" : "Save my plan") : step === "focus" && !p.focus.length ? "Skip, keep it balanced" : step === "limits" && !p.limits.length ? "None, continue" : "Continue"}</button>
    </div>`;
  }

  // ---------- views ----------
  function routineCards(compact) {
    return ["mobility", "cardio"].map((k) => { const r = ROUTINES[k]; return `
      <button class="card routine" data-action="routine" data-k="${k}"><span class="r-ic">${r.icon}</span><span class="grow"><b>${esc(r.name)}</b><span class="muted small">${routineMinutes(k)} min · guided${compact ? "" : " · " + esc(r.blurb)}</span></span><span class="chev">›</span></button>`; }).join("");
  }

  function trainView() {
    if (state.active) return activeView();
    const pl = plan(), ph = pl.phase;
    const next = (state.rotation[S().days] || 0) % pl.days.length;
    const sel = sheet && sheet.type === "pickday" ? sheet.idx : next;
    const day = pl.days[sel];
    const wkStart = startOfWeek().getTime();
    const thisWeek = state.workouts.filter((w) => new Date(w.date).getTime() >= wkStart).length;
    const prot = proteinRange(P(), unit());
    const td = state.schedule.days[todayIdx()];
    const liftedToday = state.workouts.some((w) => dayStart(new Date(w.date)).getTime() === dayStart().getTime());
    let nextLift = null;
    for (let k = 1; k <= 7; k++) { const i = (todayIdx() + k) % 7; if (state.schedule.days[i].t === "s") { nextLift = { day: k === 1 ? "tomorrow" : DAYS[i], time: state.schedule.days[i].time }; break; } }
    const todayCard = liftedToday ? `<div class="card today done-today"><b>✅ Workout done today</b><span class="muted small">Recovery is when muscle is built. Eat protein and sleep well.${nextLift ? ` Next lift: ${nextLift.day} at ${fmtTime(nextLift.time)}.` : ""}</span></div>`
      : td.t === "a" ? `<div class="today-h"><div class="eyebrow">Today · ${fmtTime(td.time)} · active recovery</div><h2>Move, don't lift</h2><p class="hint">Today is for recovery. Pick one, all indoors:</p></div>${routineCards()}`
      : td.t === "r" ? `<div class="card today"><b>😴 Rest day</b><span class="muted small">Muscles grow while you recover.${nextLift ? ` Next lift: ${nextLift.day} at ${fmtTime(nextLift.time)}.` : ""}</span></div>` : "";
    const isLiftDay = td.t === "s" && !liftedToday;
    return `
      <header class="top"><div><div class="eyebrow">${greeting()}${P().name ? ", " + esc(P().name) : ""}</div><h1>Week ${weekNum()}</h1></div>
        <button class="icon-btn" data-action="settings" aria-label="Settings">⚙︎</button></header>
      ${!P().done ? `<button class="card banner" data-action="wizard"><b>✨ Personalize your plan</b><span>Answer 9 quick questions: goal, schedule, time, focus muscles, injuries. Your history is kept.</span></button>` : ""}
      <div class="tiles">
        <div class="tile"><b>${thisWeek}/${S().days}</b><span>This week</span></div>
        <div class="tile"><b>${weeksStreak()}</b><span>Week streak</span></div>
        <div class="tile"><b>${state.workouts.length}</b><span>Workouts</span></div>
      </div>
      ${todayCard}
      <div class="card hero ${isLiftDay ? "" : "secondary"}">
        <div class="eyebrow">${isLiftDay ? `Today · ${fmtTime(td.time)}` : sel === next ? (nextLift ? `Next lift · ${nextLift.day}` : "Up next") : "Selected"} · ~${day.minutes} min · ${esc(ph.name)}</div>
        <h2>${esc(day.name)}</h2>
        <ul class="exlist">${day.slots.map((s) => `<li data-action="ex" data-id="${s.exId}">${thumb(s.exId)}<span class="grow">${esc(EXERCISES[s.exId].name)}${s.focus ? ' <span class="star">★</span>' : ""}</span><span class="muted">${s.sets} × ${s.lo}–${s.hi}${EXERCISES[s.exId].unilateral ? "/side" : ""}</span></li>`).join("")}</ul>
        <button class="btn ${isLiftDay ? "primary" : ""} big" data-action="start" data-idx="${sel}">${isLiftDay ? "Start workout" : "Lift anyway"}</button>
        <div class="daypick">${pl.days.map((d, i) => `<button class="chip ${i === sel ? "on" : ""}" data-action="pickday" data-idx="${i}">${esc(d.name)}</button>`).join("")}</div>
      </div>
      ${td.t !== "a" ? `<h3 class="section-sm">Guided routines</h3>${routineCards(true)}` : ""}
      <div class="card">
        <div class="kv"><span>Goal</span><b>${esc(GOALS[P().goal].name)}</b></div>
        <div class="kv"><span>Effort</span><b>${ph.rir} reps in reserve</b></div>
        ${prot ? `<div class="kv"><span>Protein / day</span><b>${prot}</b></div>` : ""}
        <div class="kv"><span>Equipment</span><b>${S().mode === "gym" ? "Full gym" : "Dumbbells · max " + fmtW(S().maxDb) + " " + unit()}</b></div>
        <p class="hint">${esc(ph.note)} ${P().focus.length ? "★ = your focus muscles." : ""}</p>
        ${P().limits.map((l) => `<p class="hint">🩹 ${esc(LIMITS[l].note)}</p>`).join("")}
      </div>`;
  }

  function activeView() {
    const a = state.active, ph = plan().phase;
    return `
      <header class="top"><div><div class="eyebrow" id="elapsed">In progress</div><h1>${esc(a.name)}</h1></div>
        <button class="btn primary" data-action="finish">Finish</button></header>
      ${!a.warmedUp ? `<div class="card warm"><div class="grow"><b>🔥 Warm up first (${routineMinutes("warmup")} min)</b><span class="muted small">Guided, with a timer. Warm muscles are stronger and less likely to get hurt.</span></div>
        <div class="warm-btns"><button class="btn primary" data-action="routine" data-k="warmup">Start</button><button class="link muted" data-action="skipwarm">Skip</button></div></div>` : ""}
      <p class="hint pad">Target effort: <b>${esc(ph.rirText)}</b>. Tap ✓ after each set, then rate how it felt. RepLab uses that to adjust next time. Log the weight of <b>one</b> dumbbell.</p>
      ${a.entries.map((e, ei) => {
        const ex = EXERCISES[e.exId], bw = ex.type === "bw";
        return `
        <section class="card excard ${e.sets.every((s) => s.done) ? "complete" : ""}">
          <div class="exhead">
            <button class="exthumb" data-action="ex" data-id="${e.exId}" aria-label="How to do ${esc(ex.name)}">${thumb(e.exId)}<span>▶</span></button>
            <div class="grow">
              <button class="exname" data-action="ex" data-id="${e.exId}">${esc(ex.name)}${e.focus ? ' <span class="star">★</span>' : ""}</button>
              <div class="muted small">${e.sets.length} × ${e.lo}–${e.hi} reps${ex.unilateral ? " per side" : ""} · rest ${e.rest >= 120 ? e.rest / 60 + " min" : e.rest + "s"}</div>
            </div>
            <button class="link" data-action="swap" data-ei="${ei}">Swap</button>
          </div>
          <div class="note ${e.up ? "up" : ""} ${e.stall ? "stall" : ""}">${esc(e.note)}</div>
          <div class="sets">
            <div class="setrow head"><span>Set</span><span>${bw ? "+" + unit() : unit()}</span><span>Reps</span><span></span></div>
            ${e.sets.map((s, si) => `
              <div class="setrow ${s.done ? "done" : ""}">
                <span class="n">${si + 1}</span>
                <input inputmode="decimal" type="number" step="0.5" data-ei="${ei}" data-si="${si}" data-f="w" value="${esc(s.w)}" placeholder="${bw ? "0" : esc(fmtW(s.pw)) || "–"}">
                <input inputmode="numeric" type="number" data-ei="${ei}" data-si="${si}" data-f="r" value="${esc(s.r)}" placeholder="${esc(s.pr) || e.hi}">
                <button class="check" data-action="check" data-ei="${ei}" data-si="${si}" aria-label="Complete set">${s.done && s.feel ? FEELS[s.feel].emoji : "✓"}</button>
              </div>
              ${a.feelFor === `${ei}-${si}` ? `<div class="feel"><span class="muted small">How did that set feel?</span>${Object.entries(FEELS).map(([k, f]) => `<button class="chip" data-action="feel" data-ei="${ei}" data-si="${si}" data-v="${k}">${f.emoji} ${f.name}</button>`).join("")}</div>` : ""}`).join("")}
          </div>
          <input class="exnote" data-note="${e.exId}" value="${esc(state.notes[e.exId] || "")}" placeholder="📝 Note for next time (setup, form, how it felt)">
          <div class="exfoot"><button class="link" data-action="addset" data-ei="${ei}">+ Add set</button>${e.sets.length > 1 ? `<button class="link muted" data-action="rmset" data-ei="${ei}">− Remove set</button>` : ""}</div>
        </section>`;
      }).join("")}
      <button class="btn primary big" data-action="finish">Finish workout</button>
      <button class="btn ghost big" data-action="discard">Discard workout</button>`;
  }

  function libraryView() {
    const q = libFilter.q.toLowerCase();
    const list = Object.entries(EXERCISES)
      .filter(([, e]) => libFilter.equip === "all" || e.equip === libFilter.equip)
      .filter(([, e]) => libFilter.muscle === "all" || e.primary.includes(libFilter.muscle) || e.secondary.includes(libFilter.muscle))
      .filter(([, e]) => !q || (e.name + " " + e.targets).toLowerCase().includes(q))
      .sort((a, b) => a[1].name.localeCompare(b[1].name));
    return `
      <header class="top"><div><div class="eyebrow">${list.length} exercises</div><h1>Exercises</h1></div></header>
      <input class="search" type="search" placeholder="Search exercises or muscles" value="${esc(libFilter.q)}" data-f="libq">
      <div class="seg small">${[["db", "Home"], ["gym", "Gym"], ["all", "All"]].map(([v, l]) => `<button type="button" class="${libFilter.equip === v ? "on" : ""}" data-action="libequip" data-v="${v}">${l}</button>`).join("")}</div>
      <div class="chips scroll">${[["all", "All muscles"], ...Object.entries(MUSCLES).map(([k, m]) => [k, m.name])].map(([k, n]) => `<button class="chip ${libFilter.muscle === k ? "on" : ""}" data-action="libmuscle" data-v="${k}">${esc(n)}</button>`).join("")}</div>
      <ul class="card list">${list.map(([id, e]) => `
        <li data-action="ex" data-id="${id}">${thumb(id)}<div class="grow"><div>${esc(e.name)}</div><div class="muted small">${e.primary.map((m) => MUSCLES[m].name).join(", ")}${e.secondary.length ? " · also " + e.secondary.map((m) => MUSCLES[m].name).join(", ") : ""}</div></div><span class="chev">›</span></li>`).join("") || `<li class="muted">No matches.</li>`}
      </ul>`;
  }

  function volumeThisWeek() {
    const start = startOfWeek().getTime();
    const v = Object.fromEntries(VOLUME_MUSCLES.map((m) => [m, 0]));
    for (const w of state.workouts) if (new Date(w.date).getTime() >= start)
      for (const e of w.entries) {
        const ex = EXERCISES[e.exId]; if (!ex) continue;
        ex.primary.forEach((m) => { if (m in v) v[m] += e.sets.length; });
        ex.secondary.forEach((m) => { if (m in v) v[m] += e.sets.length * 0.5; });
      }
    return v;
  }

  function progressView() {
    const v = volumeThisWeek(), max = 20;
    const totalSets = state.workouts.reduce((t, w) => t + w.entries.reduce((a, e) => a + e.sets.length, 0), 0);
    const done = [...new Set(state.workouts.flatMap((w) => w.entries.map((e) => e.exId)))].filter((id) => EXERCISES[id]);
    const body = state.body.slice().sort((a, b) => a.date.localeCompare(b.date));
    const lastBw = body[body.length - 1];
    return `
      <header class="top"><div><div class="eyebrow">Your training</div><h1>Progress</h1></div></header>
      <div class="tiles">
        <div class="tile"><b>${state.workouts.length}</b><span>Workouts</span></div>
        <div class="tile"><b>${weeksStreak()}</b><span>Week streak</span></div>
        <div class="tile"><b>${totalSets}</b><span>Total sets</span></div>
      </div>
      <div class="card"><h3>Training calendar</h3><p class="hint">Last 12 weeks.</p>${heatmap()}</div>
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
        <h3>Strength by exercise</h3>
        ${done.length ? `<p class="hint">Tap an exercise to see its progress chart.</p><ul class="list flush">${done.map((id) => { const b = bestSet(id); return `<li data-action="exhist" data-id="${id}">${thumb(id)}<span class="grow">${esc(EXERCISES[id].name)}${plateaued(id) ? ' <span class="warn-dot" title="Stalled">⚠️</span>' : ""}</span><span class="muted">${+b.w ? fmtW(b.w) + " " + unit() + " × " : ""}${b.r}${+b.w ? "" : " reps"} ›</span></li>`; }).join("")}</ul>` : `<p class="muted">Finish your first workout to see your bests here.</p>`}
      </div>
      <div class="card">
        <h3>Body weight</h3>
        <div class="row"><input type="number" inputmode="decimal" id="bw-in" placeholder="${lastBw ? fmtW(lastBw.w) : "Today's weight"}"><span class="unit-l">${unit()}</span><button class="btn primary" data-action="logbw">Log</button></div>
        <p class="hint">Weigh yourself in the morning, before eating, 2–3 times a week. Daily numbers bounce around, so watch the trend.</p>
        ${lineChart(body.map((b) => ({ t: new Date(b.date).getTime(), y: +b.w, label: `${fmtW(b.w)} ${unit()}` })), `Body weight (${unit()})`)}
      </div>
      <div class="card">
        <h3>Progress photos</h3>
        <p class="hint">Private: stored only on this phone, never uploaded. Same spot, same lighting, every 2–4 weeks.</p>
        <div class="photos">${photos.map((p) => `<button class="ph" data-action="photo" data-id="${p.id}"><img src="${p.url}" alt="Progress photo ${esc(fmtShort(p.date))}"><span>${esc(fmtShort(p.date))}</span></button>`).join("")}
          <label class="ph add">＋<span>Add photo</span><input type="file" accept="image/*" id="photo-in" hidden></label></div>
      </div>
      <div class="card">
        <h3>History</h3>
        ${state.workouts.length ? `<ul class="list flush">${state.workouts.slice().reverse().map((w) => `<li data-action="wk" data-id="${w.id}"><div><div>${esc(w.name)}${w.mode === "gym" ? " · Gym" : ""}</div><div class="muted small">${fmtDate(w.date)} · ${w.entries.reduce((a, e) => a + e.sets.length, 0)} sets · ${fmtDur(w.durationSec)}</div></div><span class="chev">›</span></li>`).join("")}</ul>` : `<p class="muted">No workouts yet.</p>`}
      </div>`;
  }

  function learnView() {
    return `
      <header class="top"><div><div class="eyebrow">Why your plan looks like this</div><h1>The science</h1></div></header>
      ${PRINCIPLES.map((p) => `<div class="card"><h3>${esc(p.title)}</h3><p>${esc(p.body)}</p><p class="cite">${esc(p.cite)}</p></div>`).join("")}
      <h2 class="section">Beginner tips</h2>
      ${TIPS.map((p) => `<div class="card"><h3>${esc(p.title)}</h3><p>${esc(p.body)}</p></div>`).join("")}
      <p class="hint pad">This is general fitness information, not medical advice.</p>`;
  }

  function settingsView() {
    const s = S(), p = P();
    const nLift = state.schedule.days.filter((d) => d.t === "s").length;
    return `
      <header class="top"><div><div class="eyebrow">RepLab</div><h1>Settings</h1></div><button class="btn" data-action="tab" data-v="train">Done</button></header>
      <button class="card banner" data-action="wizard"><b>✏️ Edit my profile & plan</b><span>${esc(GOALS[p.goal].name)} · ${esc(EXPERIENCE[p.exp].name)} · ${s.days} days · ${p.minutes} min${p.focus.length ? " · focus " + p.focus.map((f) => FOCUS_GROUPS[f].name).join(", ") : ""}</span></button>
      <div class="card form">
        <h3>My week</h3>
        <p class="hint">Lift = strength workout · Active = mobility or indoor cardio · Rest = nothing.</p>
        ${state.schedule.days.map((d, i) => `<div class="schedrow"><b>${DAYS[i]}</b>
          <div class="seg mini">${[["s", "Lift"], ["a", "Active"], ["r", "Rest"]].map(([v, l]) => `<button type="button" class="${d.t === v ? "on" : ""}" data-action="sched" data-i="${i}" data-v="${v}">${l}</button>`).join("")}</div>
          <input type="time" value="${d.time}" data-schedtime="${i}" ${d.t === "r" ? "disabled" : ""}></div>`).join("")}
        ${nLift !== s.days ? `<p class="hint warn">⚠️ Your plan has ${s.days} lifting days, but ${nLift} are marked "Lift". ${nLift > s.days ? "Extra lift days will just continue the rotation, but leave rest between full-body days." : "Change your plan in Edit profile or add lift days."}</p>` : ""}
        <button class="btn primary" data-action="ics">📅 Add to my phone's calendar</button>
        <p class="hint">Creates repeating events with a 15-minute reminder. On iPhone, tap <b>Add All</b> when Calendar opens. <b>Skip this if your workouts are already in Google Calendar</b>, or you'll get duplicates.</p>
      </div>
      <div class="card form">
        <label class="lbl">Equipment</label>
        <div class="seg">${[["db", "Dumbbells only"], ["gym", "Full gym"]].map(([v, l]) => `<button type="button" class="${s.mode === v ? "on" : ""}" data-action="setmode" data-v="${v}">${l}</button>`).join("")}</div>
        <label class="lbl" for="s-max">Heaviest single dumbbell at home</label>
        <div class="row"><input id="s-max" type="number" inputmode="decimal" value="${s.maxDb}" data-set="maxDb"><select data-set="unit">${["lb", "kg"].map((u) => `<option ${s.unit === u ? "selected" : ""}>${u}</option>`).join("")}</select></div>
        <label class="lbl" for="s-inc">Smallest weight jump</label>
        <input id="s-inc" type="number" inputmode="decimal" value="${s.inc}" data-set="inc">
      </div>
      <div class="card form">
        <h3>Backup</h3>
        <p class="hint">Your data lives only on this phone. Export a backup now and then (save it to Files or iCloud Drive). Photos aren't included in the backup.</p>
        <button class="btn" data-action="export">Export backup</button>
        <label class="btn">Import backup<input type="file" accept="application/json,.json" id="import" hidden></label>
      </div>
      <div class="card form"><button class="btn danger" data-action="reset">Erase all data</button></div>
      <p class="hint pad">RepLab v3 · works offline · no account, no tracking.</p>`;
  }

  // ---------- sheets ----------
  function sheetHTML() {
    if (!sheet || sheet.type === "pickday") return "";
    let body = "";
    if (sheet.type === "routine") body = routineHTML();
    else if (sheet.type === "ex") {
      const e = EXERCISES[sheet.id], b = bestSet(sheet.id);
      const gym = e.gym && e.gym !== sheet.id ? EXERCISES[e.gym] : null;
      body = `
        <div class="demo">${Anim.animated(sheet.id)}</div>
        <div class="eyebrow">${e.equip === "gym" ? "Gym" : "Home"} · rest ${e.rest >= 120 ? e.rest / 60 + " min" : e.rest + " s"}</div>
        <h2>${esc(e.name)}</h2>
        ${state.notes[sheet.id] ? `<p class="mynote">📝 ${esc(state.notes[sheet.id])}</p>` : ""}
        ${Anim.mm(e.primary, e.secondary)}
        <h4>What it works</h4><p>${esc(e.targets)}</p>
        <h4>Setup</h4><p>${esc(e.setup)}</p>
        <h4>How to do it</h4><ol>${e.cues.map((c) => `<li>${esc(c)}</li>`).join("")}</ol>
        <h4>Common mistakes</h4><ul>${e.mistakes.map((c) => `<li>${esc(c)}</li>`).join("")}</ul>
        <h4>The research</h4><p>${esc(e.research)}</p>
        <h4>How to progress</h4><p>${esc(e.progress)}</p>
        ${gym ? `<h4>At the gym</h4><p><button class="link" data-action="ex" data-id="${e.gym}">${esc(gym.name)} ›</button></p>` : ""}
        ${b ? `<h4>Your best</h4><p>${+b.w ? fmtW(b.w) + " " + unit() + " × " : ""}${b.r} reps · ${fmtDate(b.date)} <button class="link" data-action="exhist" data-id="${sheet.id}">See chart ›</button></p>` : ""}
        <a class="btn" href="https://www.youtube.com/results?search_query=${encodeURIComponent("how to " + e.name + " proper form")}" target="_blank" rel="noopener">▶ Watch real-person videos on YouTube ↗</a>`;
    } else if (sheet.type === "swap") {
      const a = state.active, e = a.entries[sheet.ei], cur = EXERCISES[e.exId];
      const opts = Object.entries(EXERCISES).filter(([id, x]) => id !== e.exId && (a.mode === "gym" || x.equip !== "gym") && x.primary.some((m) => cur.primary.includes(m)));
      body = `<h2>Swap ${esc(cur.name)}</h2><p class="hint">Same main muscles. Your choice is remembered for future workouts.</p>
        <ul class="list flush">${opts.map(([id, x]) => `<li data-action="doswap" data-id="${id}">${thumb(id)}<div class="grow"><div>${esc(x.name)}</div><div class="muted small">${x.primary.map((m) => MUSCLES[m].name).join(", ")}${x.equip === "gym" ? " · gym" : ""}</div></div><span class="chev">›</span></li>`).join("")}</ul>`;
    } else if (sheet.type === "wk") {
      const w = state.workouts.find((x) => x.id === sheet.id);
      body = `<div class="eyebrow">${fmtDate(w.date)} · ${fmtDur(w.durationSec)}</div><h2>${esc(w.name)}</h2>
        ${w.entries.map((e) => `<div class="histex"><b>${esc(EXERCISES[e.exId].name)}</b><div class="muted">${e.sets.map((s) => (+s.w ? fmtW(s.w) + "×" : "") + s.r + (s.feel ? FEELS[s.feel].emoji : "")).join(" · ")}</div></div>`).join("")}
        <button class="btn danger" data-action="delwk" data-id="${w.id}">Delete this workout</button>`;
    } else if (sheet.type === "exhist") {
      const id = sheet.id, ex = EXERCISES[id];
      const ss = sessionsFor(id).reverse();
      const bwOnly = ex.type === "bw" && ss.every((x) => x.e.sets.every((s) => !+s.w));
      const pts = ss.map((x) => { const top = x.e.sets.reduce((b, s) => (setScore(id, s) > setScore(id, b) ? s : b)); return { t: new Date(x.date).getTime(), y: Math.round(setScore(id, top) * 10) / 10, label: bwOnly ? `${top.r} reps` : `${fmtW(top.w)} ${unit()} × ${top.r}` }; });
      body = `<h2>${esc(ex.name)}</h2>
        ${plateaued(id) ? `<p class="note stall">⚠️ Stalled for 3 sessions. Try: ${esc(ex.progress)} Or do one session 10% lighter, then build back up.</p>` : ""}
        ${lineChart(pts, bwOnly ? "Best set (reps)" : `Estimated 1-rep max (${unit()})`)}
        ${bwOnly ? "" : `<p class="hint">Estimated 1-rep max combines weight and reps into one number, so adding reps <i>or</i> weight both count as progress.</p>`}
        ${ss.slice().reverse().map((x) => `<div class="histex"><b>${fmtDate(x.date)}</b><div class="muted">${x.e.sets.map((s) => (+s.w ? fmtW(s.w) + "×" : "") + s.r + (s.feel ? FEELS[s.feel].emoji : "")).join(" · ")}</div></div>`).join("")}
        <button class="btn" data-action="ex" data-id="${id}">How to do it</button>`;
    } else if (sheet.type === "photo") {
      const p = photos.find((x) => x.id === sheet.id), first = photos[0];
      if (!p) { sheet = null; return ""; }
      const days = Math.round((new Date(p.date) - new Date(first.date)) / DAY);
      body = `<h2>${esc(fmtDate(p.date))}</h2>
        ${first && first.id !== p.id ? `<div class="compare"><figure><img src="${first.url}" alt="First photo"><figcaption>Day 1 · ${esc(fmtShort(first.date))}</figcaption></figure><figure><img src="${p.url}" alt="This photo"><figcaption>Day ${days + 1} · ${esc(fmtShort(p.date))}</figcaption></figure></div>`
          : `<img class="photo-full" src="${p.url}" alt="Progress photo"><p class="hint">This is your first photo. Add more over time to see a side-by-side comparison.</p>`}
        <button class="btn danger" data-action="delphoto" data-id="${p.id}">Delete photo</button>`;
    } else if (sheet.type === "summary") {
      const w = sheet.w, sets = w.entries.reduce((a, e) => a + e.sets.length, 0);
      const pl = plan();
      body = `<div class="big-emoji">💪</div><h2>${P().name ? "Nice work, " + esc(P().name) : "Workout done"}</h2>
        <div class="tiles"><div class="tile"><b>${sets}</b><span>Sets</span></div><div class="tile"><b>${fmtDur(w.durationSec)}</b><span>Time</span></div><div class="tile"><b>${state.workouts.length}</b><span>Total</span></div></div>
        ${sheet.prs.length ? `<h4>🏆 New personal bests</h4><ul>${sheet.prs.map((p) => `<li>${esc(p)}</li>`).join("")}</ul>` : `<p class="hint">Consistency beats everything. See you next session.</p>`}
        <p class="hint">Next up: <b>${esc(pl.days[(state.rotation[S().days] || 0) % pl.days.length].name)}</b>. Take at least a day off before it.</p>
        <button class="btn primary big" data-action="close">Nice</button>`;
    }
    const closable = sheet.type !== "routine" || rt.done;
    return `<div class="scrim" ${closable ? 'data-action="close"' : ""}></div><div class="sheet ${sheet.type === "routine" ? "tall" : ""}" role="dialog">
      <button class="sheet-x" data-action="${sheet.type === "routine" && !rt.done ? "rtquit" : "close"}" aria-label="Close">✕</button>${body}</div>`;
  }

  // ---------- render ----------
  function render() {
    const app = $("#app");
    if (!S() && !wiz) openWizard();
    if (wiz) { app.innerHTML = wizardView(); $("#nav").hidden = true; $("#sheet").innerHTML = ""; document.body.classList.remove("noscroll"); return; }
    $("#nav").hidden = false;
    app.innerHTML = { train: trainView, library: libraryView, progress: progressView, learn: learnView, settings: settingsView }[view]();
    $("#sheet").innerHTML = sheetHTML();
    Anim.start($("#sheet"));
    document.body.classList.toggle("noscroll", !!sheet && sheet.type !== "pickday");
    document.querySelectorAll("#nav button").forEach((b) => b.classList.toggle("on", b.dataset.v === view || (view === "settings" && b.dataset.v === "train")));
    updateTimer();
  }

  // ---------- events ----------
  document.addEventListener("pointerdown", unlockAudio, { once: true });

  function wizSet(field, val) {
    if (field.startsWith("s.")) { const k = field.slice(2); wiz.settings[k] = k === "unit" || k === "mode" ? val : +val || wiz.settings[k]; }
    else wiz.profile[field] = field === "minutes" ? +val : val;
  }

  document.addEventListener("input", (ev) => {
    const t = ev.target;
    if (t.dataset.w && wiz) { wizSet(t.dataset.w, t.value); return; }
    if (t.dataset.f === "libq") { libFilter.q = t.value; const pos = t.selectionStart; render(); const n = $(".search"); n.focus(); n.setSelectionRange(pos, pos); return; }
    if (t.dataset.note) { const v = t.value.trim(); if (v) state.notes[t.dataset.note] = t.value; else delete state.notes[t.dataset.note]; save(); return; }
    if (t.dataset.ei != null && state.active) { state.active.entries[+t.dataset.ei].sets[+t.dataset.si][t.dataset.f] = t.value; save(); }
  });

  document.addEventListener("change", (ev) => {
    const t = ev.target;
    if (t.dataset.w && wiz) { wizSet(t.dataset.w, t.value); return; }
    if (t.dataset.schedtime != null) { state.schedule.days[+t.dataset.schedtime].time = t.value || "15:15"; save(); return; }
    if (t.dataset.set) { state.settings[t.dataset.set] = t.dataset.set === "unit" ? t.value : (+t.value || state.settings[t.dataset.set]); save(); render(); }
    if (t.id === "photo-in" && t.files[0]) {
      compress(t.files[0]).then((blob) => PhotoDB.put({ id: uid(), date: new Date().toISOString(), blob }))
        .then(loadPhotos).then(render).catch(() => alert("Couldn't save that photo. Try a different one."));
    }
    if (t.id === "import" && t.files[0]) {
      t.files[0].text().then((txt) => {
        try {
          const d = JSON.parse(txt);
          if (!d.settings || !Array.isArray(d.workouts)) throw new Error("bad file");
          if (confirm(`Replace current data with this backup (${d.workouts.length} workouts)?`)) { state = hydrate(d); save(); render(); }
        } catch { alert("That doesn't look like a RepLab backup file."); }
      });
    }
  });

  document.addEventListener("click", (ev) => {
    const t = ev.target.closest("[data-action]");
    if (!t) return;
    const a = t.dataset.action, act = state.active;
    switch (a) {
      case "wizard":
        if (state.active) { alert("Finish or discard your current workout first."); break; }
        openWizard(); render(); window.scrollTo(0, 0); break;
      case "wopt": {
        const f = t.dataset.f, raw = t.dataset.v, val = isNaN(+raw) ? raw : +raw;
        if (t.dataset.multi) { const arr = wiz.profile[f]; const i = arr.indexOf(raw); if (i >= 0) arr.splice(i, 1); else { if (f === "focus" && arr.length >= 2) arr.shift(); arr.push(raw); } }
        else if (f.startsWith("s.")) wiz.settings[f.slice(2)] = val; else wiz.profile[f] = val;
        render(); break;
      }
      case "wback": wiz.step = Math.max(0, wiz.step - 1); render(); window.scrollTo(0, 0); break;
      case "wcancel": wiz = null; render(); break;
      case "wnext":
        if (wiz.step < STEPS.length - 1) { wiz.step++; render(); window.scrollTo(0, 0); break; }
        state.settings = wiz.settings; state.profile = { ...wiz.profile, done: true };
        if (wiz.profile.bodyweight && !state.body.length) state.body.push({ date: new Date().toISOString(), w: +wiz.profile.bodyweight });
        wiz = null; view = "train"; save(); render(); window.scrollTo(0, 0); break;

      case "tab": view = t.dataset.v; sheet = null; render(); window.scrollTo(0, 0); break;
      case "settings": view = "settings"; render(); window.scrollTo(0, 0); break;
      case "pickday": sheet = { type: "pickday", idx: +t.dataset.idx }; render(); break;
      case "start": sheet = null; startWorkout(+t.dataset.idx); break;
      case "ex": sheet = { type: "ex", id: t.dataset.id }; render(); { const sh = $(".sheet"); if (sh) sh.scrollTop = 0; } break;
      case "exhist": sheet = { type: "exhist", id: t.dataset.id }; render(); break;
      case "wk": sheet = { type: "wk", id: t.dataset.id }; render(); break;
      case "photo": sheet = { type: "photo", id: t.dataset.id }; render(); break;
      case "close": sheet = null; render(); break;
      case "tip": { const fig = t.closest(".chart"); if (fig) fig.querySelector(".tip").textContent = t.dataset.tip; break; }

      // routines
      case "routine": startRoutine(t.dataset.k); break;
      case "rtpause":
        if (rt.paused) { rt.paused = false; rt.end = Date.now() + rt.left * 1000; } else { rt.paused = true; rt.left = Math.max(0, Math.ceil((rt.end - Date.now()) / 1000)); }
        render(); break;
      case "rtnext": routineGo(rt.i + 1); break;
      case "rtprev": routineGo(rt.i - 1); break;
      case "rtquit": if (confirm("Stop this routine?")) { clearInterval(rtTick); rt = null; sheet = null; render(); } break;
      case "rtclose": rt = null; sheet = null; render(); window.scrollTo(0, 0); break;
      case "skipwarm": act.warmedUp = true; save(); render(); break;

      case "swap": sheet = { type: "swap", ei: +t.dataset.ei }; render(); break;
      case "doswap": {
        const e = act.entries[sheet.ei];
        state.swaps[`${act.mode}-${e.homeId}`] = t.dataset.id;
        const sg = suggest(t.dataset.id, e.lo, e.hi);
        Object.assign(e, { exId: t.dataset.id, note: sg.text, up: !!sg.up, stall: sg.stall });
        e.sets.forEach((s) => { if (!s.done) { s.pw = sg.w; s.pr = ""; } });
        sheet = null; save(); render(); break;
      }
      case "check": {
        const e = act.entries[+t.dataset.ei], s = e.sets[+t.dataset.si];
        if (s.done) { s.done = false; delete s.feel; act.feelFor = null; save(); render(); break; }
        const bw = EXERCISES[e.exId].type === "bw";
        if (s.w === "") s.w = bw ? "0" : (s.pw === "" || s.pw == null ? "" : String(s.pw));
        if (s.r === "") s.r = String(s.pr || e.hi);
        if (!bw && (s.w === "" || isNaN(+s.w))) { alert("Enter the weight you used for this set."); break; }
        s.done = true; act.feelFor = `${t.dataset.ei}-${t.dataset.si}`;
        const nxt = e.sets[+t.dataset.si + 1]; if (nxt && !nxt.done) nxt.pw = s.w;
        save(); render();
        if (!act.entries.every((x) => x.sets.every((y) => y.done))) startTimer(e.rest || EXERCISES[e.exId].rest); else stopTimer();
        break;
      }
      case "feel": { const s = act.entries[+t.dataset.ei].sets[+t.dataset.si]; s.feel = t.dataset.v; act.feelFor = null; save(); render(); break; }
      case "addset": { const e = act.entries[+t.dataset.ei]; const l = e.sets[e.sets.length - 1]; e.sets.push({ w: "", r: "", done: false, pw: l.w || l.pw, pr: "" }); save(); render(); break; }
      case "rmset": { const e = act.entries[+t.dataset.ei]; if (e.sets.length > 1) e.sets.pop(); save(); render(); break; }
      case "finish": finishWorkout(); break;
      case "discard": if (confirm("Discard this workout? Nothing will be saved.")) { state.active = null; stopTimer(); save(); render(); } break;
      case "timer-skip": stopTimer(); break;
      case "timer-add": if (timer) { timer.end += 15000; timer.total += 15; timer.beeped = false; updateTimer(); } break;
      case "timer-sub": if (timer) { timer.end -= 15000; updateTimer(); } break;
      case "libequip": libFilter.equip = t.dataset.v; render(); break;
      case "libmuscle": libFilter.muscle = t.dataset.v; render(); break;

      case "logbw": {
        const v = parseFloat($("#bw-in").value);
        if (!v || v < 50 || v > 700) { alert("Enter your weight in " + unit() + "."); break; }
        const today = dayStart().getTime();
        state.body = state.body.filter((b) => dayStart(new Date(b.date)).getTime() !== today);
        state.body.push({ date: new Date().toISOString(), w: v });
        state.profile.bodyweight = String(v); save(); render(); break;
      }
      case "delphoto":
        if (confirm("Delete this photo?")) PhotoDB.del(t.dataset.id).then(loadPhotos).then(() => { sheet = null; render(); });
        break;
      case "sched": state.schedule.days[+t.dataset.i].t = t.dataset.v; save(); render(); break;
      case "ics": {
        const blob = new Blob([buildICS()], { type: "text/calendar" });
        const file = new File([blob], "replab-schedule.ics", { type: "text/calendar" });
        const u = URL.createObjectURL(blob);
        const l = document.createElement("a"); l.href = u; l.download = "replab-schedule.ics"; document.body.appendChild(l); l.click(); l.remove();
        setTimeout(() => {
          URL.revokeObjectURL(u);
          if (navigator.canShare && navigator.canShare({ files: [file] }) && confirm("If Calendar didn't open, tap OK to share the file instead (choose Calendar or save it to Files and open it).")) navigator.share({ files: [file] }).catch(() => {});
        }, 1500);
        break;
      }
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
        if (confirm("Erase ALL workouts and settings? This can't be undone.") && confirm("Really erase everything?")) { state = hydrate(); save(); stopTimer(); view = "train"; render(); }
        break;
    }
  });

  setInterval(() => {
    const el = $("#elapsed");
    if (el && state.active) el.textContent = `In progress · ${Math.floor((Date.now() - new Date(state.active.started)) / 60000)} min`;
  }, 1000);

  render();
  loadPhotos().then(() => { if (view === "progress" && !wiz) render(); });
  if ("serviceWorker" in navigator) window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
})();
