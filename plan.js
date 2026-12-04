// RepLab plan builder: turns a profile + base program into a personalized plan.
const FOCUS_GROUPS = {
  chest: { name: "Chest", muscles: ["chest"], add: "pushup" },
  back: { name: "Back", muscles: ["back"], add: "one_arm_row" },
  shoulders: { name: "Shoulders", muscles: ["sidedelts", "reardelts", "frontdelts"], add: "lateral_raise" },
  arms: { name: "Arms", muscles: ["biceps", "triceps"], add: ["db_curl", "oh_tri_ext", "hammer_curl", "floor_skullcrusher"] },
  legs: { name: "Legs", muscles: ["quads", "hamstrings", "calves"], add: "calf_raise" },
  glutes: { name: "Glutes", muscles: ["glutes"], add: "hip_thrust_floor" },
  abs: { name: "Abs", muscles: ["abs"], add: ["crunch", "dead_bug"] },
};

const LIMITS = {
  knees: { name: "Knees", swaps: { bulgarian_split_squat: "hip_thrust_floor", reverse_lunge: "hip_thrust_floor", heel_goblet_squat: "goblet_squat" },
    note: "Knee-friendly: no lunges or split squats. Only squat as deep as feels pain-free." },
  lowerback: { name: "Lower back", swaps: { db_rdl: "hip_thrust_floor", single_leg_rdl: "sliding_leg_curl", bentover_row: "one_arm_row" },
    note: "Lower-back-friendly: no unsupported bent-over rows or deadlifts. Rows are braced with one hand." },
  shoulders: { name: "Shoulders", swaps: { db_ohp: "lateral_raise", oh_tri_ext: "floor_skullcrusher", db_pullover: "one_arm_row" },
    note: "Shoulder-friendly: no overhead pressing or pullovers. Keep lateral raises below shoulder height if they pinch." },
  wrists: { name: "Wrists", swaps: { pushup: "floor_press" },
    note: "Wrist-friendly: neutral-grip dumbbell work instead of push-ups." },
};

const GOALS = {
  muscle: { name: "Build muscle", desc: "Get bigger and more defined" },
  strength: { name: "Get stronger", desc: "Lift heavier weights" },
  fatloss: { name: "Lose fat", desc: "Lean out while keeping muscle" },
  general: { name: "Get fit & healthy", desc: "Feel better, move better" },
};

const EXPERIENCE = {
  new: { name: "Brand new", desc: "Never trained consistently" },
  some: { name: "Some experience", desc: "Trained on and off, under a year" },
  exp: { name: "Experienced", desc: "1+ year of consistent training" },
};

function defaultProfile() {
  return { name: "", goal: "muscle", exp: "new", minutes: 45, focus: [], limits: [], bodyweight: "", done: false };
}

function phaseFor(profile, week) {
  const exp = profile.exp || "new";
  if (exp === "new" && week <= 2) return { name: "Learn the moves", sets: 2, rir: "3", rirText: "stop with about 3 reps left in the tank", note: "Weeks 1–2: focus on technique and finding your weights. Light soreness is normal." };
  if (exp === "exp") return { name: "Build", sets: 3, rir: "0–2", rirText: "stop 0–2 reps short of failure", note: "Push close to failure. Keep the last reps clean." };
  return { name: "Build", sets: 3, rir: "1–2", rirText: "stop with 1–2 reps left in the tank", note: "Each set should be hard. The last rep is slow but your form stays clean." };
}

// Returns [{name, key, slots:[{id (home id), exId (resolved for mode), lo, hi, sets, rest, focus}], minutes}]
function buildPlan(settings, profile, week, swaps) {
  const base = PROGRAMS[settings.days];
  const ph = phaseFor(profile, week);
  const focusMuscles = new Set(profile.focus.flatMap((f) => FOCUS_GROUPS[f].muscles));
  const isFocus = (id) => EXERCISES[id].primary.some((m) => focusMuscles.has(m));
  let addCounter = 0;

  const days = base.days.map((day) => {
    // 1) injury swaps
    let ids = day.slots.map((s) => {
      let id = s.id;
      for (const l of profile.limits) { const sw = LIMITS[l].swaps[id]; if (sw) id = sw; }
      return { ...s, id };
    });
    // de-duplicate after swaps
    const seen = new Set();
    ids = ids.filter((s) => (seen.has(s.id) ? false : seen.add(s.id)));

    // 2) focus: add one extra exercise for a focus group this day doesn't already hit directly
    for (const f of profile.focus) {
      const g = FOCUS_GROUPS[f];
      const isolations = ids.filter((s) => EXERCISES[s.id].primary.some((m) => g.muscles.includes(m)));
      if (isolations.length >= 2) continue;
      const pool = [].concat(g.add);
      let cand = pool[addCounter++ % pool.length];
      for (const l of profile.limits) { const sw = LIMITS[l].swaps[cand]; if (sw) cand = sw; }
      if (!seen.has(cand)) { seen.add(cand); const ex = EXERCISES[cand]; ids.push({ id: cand, lo: ex.rest >= 120 ? 8 : 10, hi: ex.rest >= 120 ? 15 : 20, added: true }); break; }
    }

    // 3) goal-based reps/rest + sets
    let slots = ids.map((s) => {
      const ex = EXERCISES[s.id];
      const compound = ex.rest >= 120;
      let lo = s.lo, hi = s.hi, rest = ex.rest;
      if (profile.goal === "strength" && compound) { lo = settings.mode === "gym" ? 5 : 6; hi = settings.mode === "gym" ? 8 : 12; rest = 180; }
      if (profile.goal === "fatloss") rest = Math.max(45, Math.round(rest * 0.75 / 15) * 15);
      const focus = isFocus(s.id);
      let sets = ph.sets + (focus && ph.sets >= 3 ? 1 : 0);
      if (profile.goal === "general") sets = Math.min(sets, ph.sets);
      return { id: s.id, lo, hi, rest, sets, focus };
    });

    // 4) focus exercises first (exercises done earlier in a session improve more)
    slots = slots.map((s, i) => ({ s, i })).sort((a, b) => (b.s.focus - a.s.focus) || (a.i - b.i)).map((x) => x.s);

    // 5) fit the time budget
    const est = () => Math.round(5 + slots.reduce((t, s) => t + s.sets * (45 + s.rest) * (EXERCISES[s.id].unilateral ? 1.5 : 1), 0) / 60);
    const budget = profile.minutes || 60;
    while (est() > budget + 3) {
      const nonFocus = slots.filter((s) => !s.focus && s.sets > 2);
      if (nonFocus.length) { nonFocus[nonFocus.length - 1].sets--; continue; }
      if (slots.length > 4) { const idx = slots.map((s) => s.focus).lastIndexOf(false); slots.splice(idx >= 0 ? idx : slots.length - 1, 1); continue; }
      const any = slots.filter((s) => s.sets > 2); if (any.length) { any[any.length - 1].sets--; continue; }
      break;
    }

    // 6) resolve equipment mode and user swaps
    slots = slots.map((s) => {
      const k = `${settings.mode}-${s.id}`;
      let exId = settings.mode === "gym" ? (EXERCISES[s.id].gym || s.id) : s.id;
      if (swaps[k] && EXERCISES[swaps[k]]) exId = swaps[k];
      return { ...s, exId, rest: settings.mode === "gym" || profile.goal !== "fatloss" ? Math.max(s.rest, EXERCISES[exId].rest) : s.rest };
    });
    return { key: day.key, name: day.name, slots, minutes: est() };
  });
  return { name: base.name, blurb: base.blurb, phase: ph, days };
}

function proteinRange(profile, unit) {
  const w = parseFloat(profile.bodyweight);
  if (!w) return null;
  const kg = unit === "kg" ? w : w * 0.4536;
  const lo = Math.round(kg * 1.6 / 5) * 5, hi = Math.round(kg * (profile.goal === "fatloss" ? 2.4 : 2.2) / 5) * 5;
  return `${lo}–${hi} g`;
}
