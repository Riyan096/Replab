// RepLab exercise animations + muscle maps. Pure SVG, works offline.
// Side-view poses: joint targets; knees/elbows are solved with 2-bone inverse kinematics,
// so limb lengths stay constant while the figure moves between keyframes A and B.
const Anim = (() => {
  const L = { shin: 30, thigh: 32, torso: 40, neck: 6, head: 8, ua: 22, fa: 21, foot: 10 };
  const C = { near: "#d5d8de", far: "#6b7180", hl: "#ff7a45", prop: "#3a3e48", ground: "#2e3139", db: "#9aa0aa" };
  const NS = "http://www.w3.org/2000/svg";

  function ik(A, T, l1, l2, bend) {
    let dx = T[0] - A[0], dy = T[1] - A[1];
    let d = Math.hypot(dx, dy) || 0.001;
    const max = l1 + l2 - 0.01, min = Math.abs(l1 - l2) + 0.01;
    const dc = Math.min(max, Math.max(min, d));
    const base = Math.atan2(dy, dx);
    const a = Math.acos(Math.max(-1, Math.min(1, (l1 * l1 + dc * dc - l2 * l2) / (2 * l1 * dc))));
    const ang = base + bend * a;
    const B = [A[0] + l1 * Math.cos(ang), A[1] + l1 * Math.sin(ang)];
    const bc = Math.atan2(T[1] - B[1], T[0] - B[0]);
    return [B, [B[0] + l2 * Math.cos(bc), B[1] + l2 * Math.sin(bc)]];
  }
  const along = (P, Q, len) => { const d = Math.hypot(Q[0] - P[0], Q[1] - P[1]) || 1; return [P[0] + ((Q[0] - P[0]) / d) * len, P[1] + ((Q[1] - P[1]) / d) * len]; };
  const dirDeg = (deg, len) => [Math.cos((deg * Math.PI) / 180) * len, -Math.sin((deg * Math.PI) / 180) * len];
  const add = (a, b) => [a[0] + b[0], a[1] + b[1]];

  function lerp(a, b, t) {
    if (typeof a === "number") return a + (b - a) * t;
    if (Array.isArray(a)) return a.map((v, i) => lerp(v, b[i], t));
    if (a && typeof a === "object") { const o = {}; for (const k in a) o[k] = k in b ? lerp(a[k], b[k], t) : a[k]; return o; }
    return a;
  }

  // ---------- side view ----------
  function solveSide(p) {
    const sh0 = p.sh, hip = p.hip;
    const sh = along(hip, sh0, L.torso);
    const head = along(hip, sh, L.torso + L.neck + L.head);
    const ank = p.ank, ankF = p.ankF || [p.ank[0] - 4, p.ank[1]];
    const [knee] = ik(ank, hip, L.shin, L.thigh, p.kb ?? 1);
    const [kneeF] = ik(ankF, hip, L.shin, L.thigh, p.kbF ?? p.kb ?? 1);
    const hand = p.hand, handF = p.handF || [p.hand[0] - 3, p.hand[1] - 1];
    const [elb, wr] = ik(sh, hand, L.ua, L.fa, p.eb ?? 1);
    const [elbF, wrF] = ik(sh, handF, L.ua, L.fa, p.ebF ?? p.eb ?? 1);
    const toe = add(ank, dirDeg(p.foot ?? 0, L.foot));
    const toeF = add(ankF, dirDeg(p.footF ?? p.foot ?? 0, L.foot));
    return { sh, hip, head, ank, ankF, knee, kneeF, elb, wr, elbF, wrF, toe, toeF };
  }

  function line(a, b, w, col, extra = "") { return `<line x1="${a[0].toFixed(1)}" y1="${a[1].toFixed(1)}" x2="${b[0].toFixed(1)}" y2="${b[1].toFixed(1)}" stroke="${col}" stroke-width="${w}" stroke-linecap="round" ${extra}/>`; }
  function circ(c, r, fill, extra = "") { return `<circle cx="${c[0].toFixed(1)}" cy="${c[1].toFixed(1)}" r="${r}" fill="${fill}" ${extra}/>`; }
  function dumbbell(c, r = 5) { return circ(c, r + 1.5, "#0e0f12") + circ(c, r, C.db) + circ(c, r * 0.4, "#5b606b"); }
  function goblet(c) { return `<g transform="translate(${c[0].toFixed(1)},${c[1].toFixed(1)})"><rect x="-2" y="-6" width="4" height="16" fill="${C.db}"/><rect x="-6" y="-11" width="12" height="6" rx="2" fill="${C.db}" stroke="#0e0f12"/><rect x="-6" y="7" width="12" height="6" rx="2" fill="${C.db}" stroke="#0e0f12"/></g>`; }

  function drawProps(props = []) {
    return props.map((p) => {
      if (p.t === "box") return `<rect x="${p.x}" y="${p.y}" width="${p.w}" height="${p.h}" rx="${p.r ?? 4}" fill="${C.prop}"/>`;
      if (p.t === "pole") return `<rect x="${p.x - 2}" y="${p.y ?? 0}" width="4" height="${160 - (p.y ?? 0)}" fill="${C.prop}"/>`;
      if (p.t === "bar") return `<rect x="${p.x1}" y="${p.y - 2}" width="${p.x2 - p.x1}" height="4" rx="2" fill="${C.prop}"/>`;
      if (p.t === "line") return line([p.x1, p.y1], [p.x2, p.y2], p.w ?? 5, C.prop);
      return "";
    }).join("");
  }

  function drawSide(spec, p) {
    const J = solveSide(p), hl = spec.hl || [];
    const col = (seg) => (hl.includes(seg) ? C.hl : C.near);
    const im = spec.impl || "none";
    let s = drawProps(spec.props);
    if (spec.anchor) s += line(J.wr, spec.anchor, 1.5, "#8a8f99");
    // far limbs
    s += `<g opacity="0.95">` + line(J.ankF, J.toeF, 5, C.far) + line(J.ankF, J.kneeF, 8, C.far) + line(J.kneeF, J.hip, 9, C.far);
    if (!spec.oneArm) s += line(J.sh, J.elbF, 7, C.far) + line(J.elbF, J.wrF, 6, C.far);
    if (im === "db2" && !spec.oneArm) s += dumbbell(J.wrF);
    s += `</g>`;
    if (im === "slider") s += `<rect x="${(J.ank[0] - 7).toFixed(1)}" y="${(J.ank[1] + 2).toFixed(1)}" width="16" height="4" rx="2" fill="#5b8cff"/>`;
    // torso + head
    s += line(J.hip, J.sh, 14, col("torso"));
    if (hl.includes("hip")) s += circ(J.hip, 7.5, C.hl);
    s += circ(J.head, L.head, C.near);
    if (im === "barback") s += line(add(J.sh, [-3, -3]), add(J.sh, [-3, -3]), 1, C.db) + circ(add(J.sh, [-7, 1]), 9, "none", `stroke="${C.db}" stroke-width="5"`);
    if (im === "dbhip") s += dumbbell(add(J.hip, [3, -8]), 6);
    if (im === "barhip") s += circ(add(J.hip, [3, -12]), 11, "none", `stroke="${C.db}" stroke-width="5"`);
    // near limbs
    s += line(J.ank, J.toe, 5, C.near) + line(J.ank, J.knee, 8, col("shin")) + line(J.knee, J.hip, 9.5, col("thigh"));
    if (hl.includes("sh")) s += circ(J.sh, 6.5, C.hl);
    s += line(J.sh, J.elb, 7.5, col("ua")) + line(J.elb, J.wr, 6.5, col("fa"));
    if (im === "db2" || im === "db1") s += dumbbell(J.wr);
    if (im === "goblet") s += goblet(add(J.wr, [2, 2]));
    if (im === "bar") s += circ(J.wr, 11, "none", `stroke="${C.db}" stroke-width="5"`);
    return s;
  }

  // ---------- front view (lateral raises) ----------
  function drawFront(spec, p) {
    const hl = spec.hl || [];
    const t = (p.tilt * Math.PI) / 180;
    const up = [Math.sin(t), -Math.cos(t)], right = [Math.cos(t), Math.sin(t)];
    const hipC = p.hipC, shC = add(hipC, [up[0] * L.torso, up[1] * L.torso]);
    const shL = add(shC, [-right[0] * 13, -right[1] * 13]), shR = add(shC, [right[0] * 13, right[1] * 13]);
    const hipL = add(hipC, [-right[0] * 7, -right[1] * 7]), hipR = add(hipC, [right[0] * 7, right[1] * 7]);
    const head = add(shC, [up[0] * (L.neck + L.head), up[1] * (L.neck + L.head)]);
    const [kL] = ik(p.ankL, hipL, L.shin, L.thigh, -1), [kR] = ik(p.ankR, hipR, L.shin, L.thigh, 1);
    const [eL, wL] = ik(shL, p.handL, L.ua, L.fa, 1), [eR, wR] = ik(shR, p.handR, L.ua, L.fa, -1);
    let s = drawProps(spec.props);
    if (spec.anchor) s += line(wR, spec.anchor, 1.5, "#8a8f99");
    s += line(p.ankL, kL, 8, C.near) + line(kL, hipL, 9.5, C.near) + line(p.ankR, kR, 8, C.near) + line(kR, hipR, 9.5, C.near);
    s += `<polygon points="${[shL, shR, hipR, hipL].map((q) => q.map((v) => v.toFixed(1)).join(",")).join(" ")}" fill="${C.near}" stroke="${C.near}" stroke-width="6" stroke-linejoin="round"/>`;
    s += circ(head, L.head, C.near);
    if (hl.includes("shR")) s += circ(shR, 6.5, C.hl);
    s += line(shL, eL, 7.5, C.near) + line(eL, wL, 6.5, C.near);
    s += line(shR, eR, 7.5, hl.includes("uaR") ? C.hl : C.near) + line(eR, wR, 6.5, C.near);
    if (spec.impl === "db1") s += dumbbell(wR);
    return s;
  }

  function frame(spec, t) {
    const p = lerp(spec.A, spec.B, t);
    const ground = `<line x1="0" y1="160.5" x2="200" y2="160.5" stroke="${C.ground}" stroke-width="2"/>`;
    return ground + (spec.front ? drawFront(spec, p) : drawSide(spec, p));
  }

  // ease: hold A, move to B, hold, return slower (eccentric)
  function phaseT(ms) {
    const c = (ms % 3400) / 3400;
    const e = (x) => 0.5 - 0.5 * Math.cos(Math.PI * x);
    if (c < 0.12) return 0;
    if (c < 0.42) return e((c - 0.12) / 0.3);
    if (c < 0.52) return 1;
    if (c < 0.94) return 1 - e((c - 0.52) / 0.42);
    return 0;
  }

  const running = new Set();
  let raf = null;
  function loop(now) {
    for (const el of running) {
      if (!el.isConnected) { running.delete(el); continue; }
      el.innerHTML = frame(POSES[el.dataset.anim], phaseT(now));
    }
    raf = running.size ? requestAnimationFrame(loop) : null;
  }

  function svg(id, cls = "anim", t = 1) {
    const spec = POSES[id];
    if (!spec) return "";
    return `<svg class="${cls}" viewBox="0 0 200 165" role="img" aria-label="Animated demo">${frame(spec, t)}</svg>`;
  }
  function animated(id) {
    if (!POSES[id]) return "";
    return `<svg class="anim big" viewBox="0 0 200 165" data-anim="${id}" role="img" aria-label="Animated exercise demo"></svg>`;
  }
  function start(root = document) {
    root.querySelectorAll("svg[data-anim]").forEach((el) => running.add(el));
    if (!raf && running.size) raf = requestAnimationFrame(loop);
  }

  // ---------- muscle map ----------
  function mm(primary, secondary) {
    const fill = (m) => (primary.includes(m) ? C.hl : secondary.includes(m) ? "rgba(255,122,69,.45)" : "#3a3e48");
    const sym = (shape) => shape + `<g transform="translate(100,0) scale(-1,1)">${shape}</g>`;
    const base = `
      <circle cx="50" cy="15" r="10" fill="#2a2d35"/>
      <rect x="45" y="23" width="10" height="9" fill="#2a2d35"/>
      <path d="M29 33 Q50 28 71 33 L66 92 Q50 98 34 92 Z" fill="#2a2d35"/>
      ${sym('<path d="M29 34 Q21 36 20 50 L17 104 L24 104 L30 60 Z" fill="#2a2d35"/><path d="M35 92 L50 100 L49 152 L45 196 L36 196 L35 152 Q32 120 35 92 Z" fill="#2a2d35"/>')}`;
    const front = base + `
      ${sym(`<ellipse cx="31" cy="40" rx="5.5" ry="7" fill="${fill("frontdelts")}"/>
      <ellipse cx="25.5" cy="41" rx="4" ry="7" fill="${fill("sidedelts")}"/>
      <path d="M36 40 Q48 38 49 42 L49 56 Q40 60 35 52 Z" fill="${fill("chest")}"/>
      <ellipse cx="25" cy="60" rx="4" ry="9.5" transform="rotate(8 25 60)" fill="${fill("biceps")}"/>
      <ellipse cx="42" cy="126" rx="6.5" ry="20" transform="rotate(4 42 126)" fill="${fill("quads")}"/>
      <ellipse cx="38.5" cy="170" rx="3" ry="11" fill="${fill("calves")}"/>`)}
      <rect x="43" y="60" width="14" height="32" rx="4" fill="${fill("abs")}"/>
      <path d="M43 70 H57 M43 80 H57 M50 60 V92" stroke="#1a1c21" stroke-width="1.2"/>`;
    const back = base + `
      <path d="M50 30 L63 37 L57 52 L50 58 L43 52 L37 37 Z" fill="${fill("back")}"/>
      ${sym(`<path d="M36 50 Q44 54 49 62 L48 80 Q40 78 35 66 Z" fill="${fill("back")}"/>
      <ellipse cx="29" cy="40" rx="5.5" ry="6.5" fill="${fill("reardelts")}"/>
      <ellipse cx="23.5" cy="41" rx="3.5" ry="6.5" fill="${fill("sidedelts")}"/>
      <ellipse cx="24.5" cy="59" rx="4" ry="9.5" transform="rotate(8 24.5 59)" fill="${fill("triceps")}"/>
      <ellipse cx="43" cy="106" rx="8" ry="9" fill="${fill("glutes")}"/>
      <ellipse cx="42" cy="134" rx="6" ry="15" fill="${fill("hamstrings")}"/>
      <ellipse cx="40" cy="166" rx="4.5" ry="11" fill="${fill("calves")}"/>`)}
      <path d="M44 62 L50 92 L56 62" fill="none" stroke="${fill("back") === "#3a3e48" ? "#2a2d35" : "none"}"/>`;
    return `<div class="mm"><figure><svg viewBox="0 0 100 200">${front}</svg><figcaption>Front</figcaption></figure><figure><svg viewBox="0 0 100 200">${back}</svg><figcaption>Back</figcaption></figure>
      <div class="mm-key"><span><i style="background:${C.hl}"></i>Main</span><span><i style="background:rgba(255,122,69,.45)"></i>Helper</span></div></div>`;
  }

  return { svg, animated, start, mm };
})();

// ---------- poses (viewBox 200×165, ground at y=160, figure faces right) ----------
const POSES = (() => {
  const P = {};
  const shift = (pose, dx, dy) => { const o = {}; for (const k in pose) o[k] = Array.isArray(pose[k]) ? [pose[k][0] + dx, pose[k][1] + dy] : pose[k]; return o; };

  P.goblet_squat = { impl: "goblet", hl: ["thigh"],
    A: { ank: [100, 155], hip: [100, 94], sh: [101, 54], hand: [112, 60], eb: 1 },
    B: { ank: [100, 155], hip: [80, 124], sh: [94, 87], hand: [109, 92], eb: 1 } };
  P.heel_goblet_squat = { impl: "goblet", hl: ["thigh"], props: [{ t: "box", x: 88, y: 150, w: 14, h: 10, r: 2 }],
    A: { ank: [96, 147], foot: -25, hip: [96, 86], sh: [97, 46], hand: [108, 52] },
    B: { ank: [96, 147], foot: -25, hip: [84, 119], sh: [92, 80], hand: [106, 86] } };
  P.bulgarian_split_squat = { impl: "db2", hl: ["thigh"], props: [{ t: "box", x: 20, y: 124, w: 44, h: 36 }],
    A: { ank: [122, 155], ankF: [56, 119], footF: 180, hip: [100, 96], sh: [102, 56], hand: [103, 99] },
    B: { ank: [122, 155], ankF: [56, 119], footF: 180, hip: [96, 122], sh: [106, 83], hand: [108, 125] } };
  P.reverse_lunge = { impl: "db2", hl: ["thigh"],
    A: { ank: [104, 155], ankF: [98, 155], hip: [101, 93], sh: [102, 53], hand: [103, 96], footF: 0 },
    B: { ank: [112, 155], ankF: [48, 153], footF: -20, hip: [88, 121], sh: [92, 81], hand: [94, 124] } };
  P.db_rdl = { impl: "db2", hl: ["thigh"],
    A: { ank: [100, 155], hip: [100, 94], sh: [101, 54], hand: [103, 97] },
    B: { ank: [100, 155], hip: [84, 96], sh: [122, 82], hand: [118, 124] } };
  P.single_leg_rdl = { impl: "db1", hl: ["thigh"],
    A: { ank: [100, 155], ankF: [92, 150], footF: -30, kbF: 1, hip: [100, 94], sh: [101, 54], hand: [103, 97] },
    B: { ank: [100, 155], ankF: [36, 98], footF: -100, kbF: 1, hip: [93, 96], sh: [131, 84], hand: [128, 126] } };
  P.hip_thrust_floor = { impl: "dbhip", hl: ["hip"],
    A: { ank: [118, 155], hip: [82, 150], sh: [44, 150], hand: [86, 142], eb: -1 },
    B: { ank: [118, 155], hip: [86, 124], sh: [48, 150], hand: [90, 116], eb: -1 } };
  P.sliding_leg_curl = { impl: "slider", hl: ["thigh"],
    A: { ank: [140, 152], hip: [82, 138], sh: [44, 150], hand: [70, 155], eb: -1 },
    B: { ank: [112, 152], hip: [84, 124], sh: [46, 150], hand: [70, 155], eb: -1 } };
  P.calf_raise = { impl: "db1", hl: ["shin"], props: [{ t: "box", x: 92, y: 140, w: 60, h: 20, r: 2 }, { t: "pole", x: 160, y: 30 }],
    A: { ank: [96, 145], foot: 30, ankF: [80, 126], footF: -60, hip: [96, 83], sh: [97, 43], hand: [99, 86], handF: [158, 70] },
    B: { ank: [98, 128], foot: -55, ankF: [82, 110], footF: -60, hip: [98, 66], sh: [99, 26], hand: [101, 69], handF: [158, 54] } };

  P.floor_press = { impl: "db2", hl: ["torso"],
    A: { ank: [138, 155], hip: [102, 150], sh: [62, 150], hand: [63, 107], eb: 1 },
    B: { ank: [138, 155], hip: [102, 150], sh: [62, 150], hand: [66, 132], eb: 1 } };
  P.pushup = { impl: "db2", hl: ["torso"],
    A: { ank: [40, 150], foot: -70, hip: [96, 123], sh: [132, 105], hand: [132, 148], eb: -1, kb: -1 },
    B: { ank: [40, 150], foot: -70, hip: [102, 142], sh: [141, 136], hand: [132, 148], eb: -1, kb: -1 } };
  P.db_ohp = { impl: "db2", hl: ["sh"],
    A: { ank: [100, 155], hip: [100, 94], sh: [100, 54], hand: [104, 44], eb: 1 },
    B: { ank: [100, 155], hip: [100, 94], sh: [100, 54], hand: [102, 11], eb: 1 } };
  P.lateral_raise = { front: true, impl: "db1", hl: ["shR"], props: [{ t: "pole", x: 54, y: 10 }],
    A: { tilt: 14, hipC: [92, 94], ankL: [80, 155], ankR: [90, 155], handL: [57, 52], handR: [118, 94] },
    B: { tilt: 14, hipC: [92, 94], ankL: [80, 155], ankR: [90, 155], handL: [57, 52], handR: [152, 44] } };
  P.reverse_fly = { impl: "db2", hl: ["sh"],
    A: { ank: [96, 155], hip: [86, 95], sh: [124, 82], hand: [124, 124], eb: 1 },
    B: { ank: [96, 155], hip: [86, 95], sh: [124, 82], hand: [122, 70], eb: 1, handF: [126, 70] } };

  P.one_arm_row = { impl: "db1", hl: ["torso"], props: [{ t: "box", x: 124, y: 118, w: 56, h: 42 }],
    A: { ank: [72, 155], ankF: [88, 155], hip: [84, 96], sh: [122, 84], hand: [122, 126], handF: [140, 117], ebF: 1 },
    B: { ank: [72, 155], ankF: [88, 155], hip: [84, 96], sh: [122, 84], hand: [104, 94], handF: [140, 117], ebF: 1, eb: -1 } };
  P.bentover_row = { impl: "db2", hl: ["torso"],
    A: { ank: [96, 155], hip: [86, 95], sh: [120, 73], hand: [120, 115], eb: 1 },
    B: { ank: [96, 155], hip: [86, 95], sh: [120, 73], hand: [104, 96], eb: -1 } };
  P.db_pullover = { impl: "goblet", hl: ["torso"],
    A: { ank: [138, 155], hip: [102, 150], sh: [62, 150], hand: [64, 108], eb: -1 },
    B: { ank: [138, 155], hip: [102, 150], sh: [62, 150], hand: [22, 140], eb: -1 } };

  P.db_curl = { impl: "db2", hl: ["ua"],
    A: { ank: [100, 155], hip: [100, 94], sh: [100, 54], hand: [102, 97], eb: 1 },
    B: { ank: [100, 155], hip: [100, 94], sh: [100, 54], hand: [112, 58], eb: 1 } };
  P.hammer_curl = P.db_curl;
  P.oh_tri_ext = { impl: "goblet", hl: ["ua"],
    A: { ank: [100, 155], hip: [100, 94], sh: [100, 54], hand: [102, 11], eb: -1 },
    B: { ank: [100, 155], hip: [100, 94], sh: [100, 54], hand: [86, 50], eb: -1 } };
  P.floor_skullcrusher = { impl: "db2", hl: ["ua"],
    A: { ank: [138, 155], hip: [102, 150], sh: [62, 150], hand: [63, 107], eb: -1 },
    B: { ank: [138, 155], hip: [102, 150], sh: [62, 150], hand: [42, 136], eb: -1 } };
  P.dead_bug = { hl: ["torso"],
    A: { ank: [132, 118], ankF: [130, 120], kb: 1, hip: [102, 150], sh: [62, 150], hand: [63, 107], handF: [61, 108], eb: 1 },
    B: { ank: [132, 118], ankF: [162, 146], kb: 1, hip: [102, 150], sh: [62, 150], hand: [20, 146], handF: [61, 108], eb: 1 } };
  P.crunch = { impl: "goblet", hl: ["torso"],
    A: { ank: [138, 155], hip: [102, 150], sh: [62, 150], hand: [76, 138], eb: -1 },
    B: { ank: [138, 155], hip: [102, 150], sh: [70, 126], hand: [84, 124], eb: -1 } };

  // ---- gym versions ----
  const barback = (pose) => ({ ...pose, hand: [pose.sh[0] + 6, pose.sh[1] + 4], eb: 1 });
  P.back_squat = { impl: "barback", hl: ["thigh"],
    A: barback({ ank: [100, 155], hip: [100, 94], sh: [101, 54] }),
    B: barback({ ank: [100, 155], hip: [78, 124], sh: [100, 92] }) };
  P.hack_squat = { hl: ["thigh"], props: [{ t: "line", x1: 60, y1: 160, x2: 100, y2: 30, w: 4 }],
    A: { ank: [104, 155], hip: [86, 94], sh: [74, 56], hand: [82, 52], eb: -1 },
    B: { ank: [104, 155], hip: [74, 128], sh: [64, 90], hand: [72, 86], eb: -1 } };
  P.leg_extension = { hl: ["thigh"], props: [{ t: "box", x: 56, y: 124, w: 50, h: 10 }, { t: "line", x1: 62, y1: 124, x2: 54, y2: 70, w: 6 }, { t: "line", x1: 80, y1: 134, x2: 80, y2: 160, w: 6 }],
    A: { ank: [114, 150], hip: [80, 118], sh: [72, 79], hand: [88, 124], eb: -1, foot: -20 },
    B: { ank: [142, 114], hip: [80, 118], sh: [72, 79], hand: [88, 124], eb: -1, foot: 60 } };
  P.barbell_rdl = { ...P.db_rdl, impl: "bar" };
  P.barbell_hip_thrust = { impl: "barhip", hl: ["hip"], props: [{ t: "box", x: 18, y: 126, w: 40, h: 34 }],
    A: { ank: [120, 155], hip: [84, 150], sh: [54, 126], hand: [86, 136], eb: -1 },
    B: { ank: [120, 155], hip: [90, 122], sh: [54, 124], hand: [92, 108], eb: -1 } };
  P.seated_leg_curl = { hl: ["thigh"], props: [{ t: "box", x: 56, y: 124, w: 50, h: 10 }, { t: "line", x1: 62, y1: 124, x2: 54, y2: 70, w: 6 }, { t: "line", x1: 80, y1: 134, x2: 80, y2: 160, w: 6 }],
    A: { ank: [142, 114], hip: [80, 118], sh: [74, 79], hand: [100, 116], eb: -1, foot: 60 },
    B: { ank: [112, 150], hip: [80, 118], sh: [74, 79], hand: [100, 116], eb: -1, foot: -10 } };
  P.standing_calf_machine = { impl: "barback", hl: ["shin"], props: [{ t: "box", x: 92, y: 140, w: 40, h: 20, r: 2 }],
    A: { ...P.calf_raise.A, ankF: [92, 145], footF: 30, hand: [104, 58], handF: [101, 57] },
    B: { ...P.calf_raise.B, ankF: [94, 128], footF: -55, hand: [106, 41], handF: [103, 40] } };
  const bench = [{ t: "box", x: 30, y: 126, w: 84, h: 8 }, { t: "line", x1: 42, y1: 134, x2: 42, y2: 160, w: 5 }, { t: "line", x1: 102, y1: 134, x2: 102, y2: 160, w: 5 }];
  P.db_bench_press = { impl: "db2", hl: ["torso"], props: bench,
    A: { ank: [134, 155], hip: [100, 121], sh: [60, 121], hand: [62, 78], eb: 1 },
    B: { ank: [134, 155], hip: [100, 121], sh: [60, 121], hand: [70, 118], eb: 1 } };
  P.incline_db_press = { impl: "db2", hl: ["torso"], props: [{ t: "line", x1: 98, y1: 128, x2: 62, y2: 86, w: 7 }, { t: "line", x1: 98, y1: 128, x2: 98, y2: 160, w: 5 }],
    A: { ank: [132, 155], hip: [98, 120], sh: [72, 90], hand: [100, 54], eb: 1 },
    B: { ank: [132, 155], hip: [98, 120], sh: [72, 90], hand: [86, 86], eb: 1 } };
  P.one_arm_row_bench = P.one_arm_row;
  P.seated_cable_row = { hl: ["torso"], anchor: [196, 130], props: [{ t: "box", x: 40, y: 140, w: 70, h: 8 }, { t: "box", x: 150, y: 120, w: 12, h: 40 }],
    A: { ank: [148, 136], hip: [80, 136], sh: [96, 99], hand: [138, 112], eb: 1, foot: 70 },
    B: { ank: [148, 136], hip: [80, 136], sh: [80, 96], hand: [94, 118], eb: -1, foot: 70 } };
  P.lat_pulldown = { hl: ["torso"], anchor: [104, 0], props: [{ t: "box", x: 70, y: 122, w: 40, h: 8 }, { t: "box", x: 112, y: 104, w: 14, h: 8 }],
    A: { ank: [122, 155], hip: [90, 118], sh: [92, 78], hand: [100, 36], eb: 1 },
    B: { ank: [122, 155], hip: [90, 118], sh: [88, 79], hand: [104, 76], eb: -1 } };
  P.cable_lateral_raise = { ...P.lateral_raise, impl: "none", anchor: [70, 155], props: [{ t: "box", x: 50, y: 20, w: 14, h: 140 }] };
  P.reverse_pec_deck = P.reverse_fly;
  P.incline_db_curl = { impl: "db2", hl: ["ua"], props: [{ t: "line", x1: 98, y1: 128, x2: 62, y2: 86, w: 7 }, { t: "line", x1: 98, y1: 128, x2: 98, y2: 160, w: 5 }],
    A: { ank: [132, 155], hip: [98, 120], sh: [72, 90], hand: [66, 132], eb: 1 },
    B: { ank: [132, 155], hip: [98, 120], sh: [72, 90], hand: [86, 98], eb: 1 } };
  P.overhead_cable_ext = { ...P.oh_tri_ext, impl: "none", anchor: [40, 30] };
  P.ez_skullcrusher = { impl: "bar", hl: ["ua"], props: bench,
    A: shift(P.floor_skullcrusher.A, -2, -29), B: shift(P.floor_skullcrusher.B, -2, -29) };
  P.ez_skullcrusher.A.ank = [134, 155]; P.ez_skullcrusher.B.ank = [134, 155];
  P.cable_crunch = { hl: ["torso"], anchor: [140, 0],
    A: { ank: [54, 154], foot: 180, hip: [90, 124], sh: [96, 84], hand: [108, 78], eb: 1 },
    B: { ank: [54, 154], foot: 180, hip: [92, 126], sh: [128, 112], hand: [132, 98], eb: 1 } };
  P.hanging_knee_raise = { hl: ["torso"], props: [{ t: "bar", x1: 60, x2: 150, y: 8 }],
    A: { ank: [100, 154], hip: [100, 94], sh: [100, 54], hand: [102, 10], eb: 1, foot: -40 },
    B: { ank: [118, 116], hip: [100, 96], sh: [98, 56], hand: [102, 10], eb: 1, foot: -40, kb: 1 } };
  return P;
})();

// ---------- warm-up moves ----------
(() => {
  const P = POSES;
  P.wu_jacks = { front: true,
    A: { tilt: 0, hipC: [100, 94], ankL: [94, 155], ankR: [106, 155], handL: [87, 98], handR: [113, 98] },
    B: { tilt: 0, hipC: [100, 97], ankL: [80, 155], ankR: [120, 155], handL: [86, 12], handR: [114, 12] } };
  P.wu_armcircle = { front: true, hl: ["shR"],
    A: { tilt: 0, hipC: [100, 94], ankL: [92, 155], ankR: [108, 155], handL: [57, 64], handR: [143, 64] },
    B: { tilt: 0, hipC: [100, 94], ankL: [92, 155], ankR: [108, 155], handL: [59, 40], handR: [141, 40] } };
  P.wu_squat = { hl: ["thigh"],
    A: { ...P.goblet_squat.A, hand: [144, 58] },
    B: { ...P.goblet_squat.B, hand: [136, 88] } };
  P.wu_hinge = { ...P.db_rdl, impl: "none" };
  P.wu_lunge = { ...P.reverse_lunge, impl: "none" };
  P.wu_bridge = { ...P.hip_thrust_floor, impl: "none" };
})();
