// Puck control drill: a small practice rink, a stick blade you drag, a puck, a cone weave and a net.
// Pure 2D physics on the ice plane (x across, z along; the player stands at +z, the net is at -z).
// Units are metres. Nothing here knows about three.js or AR, so it can move to another repo as is.

export const RINK = {
  width: 0.9,
  length: 1.6,
  startZ: 0.45, // the run starts once the puck crosses this line going up ice
  goalZ: -0.6, // goal line
  netHalfWidth: 0.13,
  netDepth: 0.12,
  netHeight: 0.1,
} as const;

export const PUCK_R = 0.038; // real puck: 7.6 cm across
export const PUCK_H = 0.025;
export const BLADE_HALF = 0.06; // blade is ~12 cm long
export const BLADE_R = 0.014;
export const CONE_R = 0.03;
export const CONES: readonly { x: number; z: number }[] = [0.25, 0.05, -0.15, -0.35].map((z) => ({ x: 0, z }));

const FRICTION = 0.55; // per second, ice is slick
const MAX_PUCK_SPEED = 4.5;
const MAX_BLADE_SPEED = 3.2; // below the puck's top speed, so the blade can never pass through it
const BOARD_E = 0.6;
const BLADE_E = 0.15;
const CONE_E = 0.5;
const STEP = 1 / 480;
const RESET_AFTER_GOAL = 1.4;

export type V2 = { x: number; z: number };
export type ConeMark = "pending" | "ok" | "miss";
export type Phase = "ready" | "running" | "goal";
export type Bump = "board" | "cone" | "post" | "stick" | "goal";

export type DrillState = {
  puck: V2;
  puckV: V2;
  blade: V2;
  bladeV: V2;
  bladeAngle: number; // radians; the blade runs along (cos, sin) in (x, z)
  target: V2 | null; // where the finger is on the ice, or null when not touching
  phase: Phase;
  time: number; // seconds into the current run
  cones: ConeMark[];
  conesSide: number; // side (+1 / -1) the first cone was passed on, 0 if none yet
  goalTimer: number;
  last: { time: number; clean: number } | null;
  best: number | null; // best clean run time
  goals: number;
};

export function newDrill(best: number | null = null): DrillState {
  return {
    puck: { x: 0, z: 0.6 },
    puckV: { x: 0, z: 0 },
    blade: { x: 0, z: 0.68 },
    bladeV: { x: 0, z: 0 },
    bladeAngle: 0,
    target: null,
    phase: "ready",
    time: 0,
    cones: CONES.map(() => "pending"),
    conesSide: 0,
    goalTimer: 0,
    last: null,
    best,
    goals: 0,
  };
}

export function resetPuck(s: DrillState) {
  s.puck = { x: 0, z: 0.6 };
  s.puckV = { x: 0, z: 0 };
  restartRun(s);
}

function restartRun(s: DrillState) {
  s.phase = "ready";
  s.time = 0;
  s.cones = CONES.map(() => "pending");
  s.conesSide = 0;
  s.goalTimer = 0;
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Keep the blade's target on the ice, inside the boards. */
export function clampToIce(p: V2): V2 {
  const hx = RINK.width / 2 - BLADE_R;
  const hz = RINK.length / 2 - BLADE_R;
  return { x: clamp(p.x, -hx, hx), z: clamp(p.z, -hz, hz) };
}

/** Advance the drill by dt seconds. Returns the bumps that happened, for sound and haptics. */
export function step(s: DrillState, dt: number): Bump[] {
  const bumps = new Set<Bump>();
  dt = Math.min(dt, 0.05);
  // Blade follows the finger quickly but not instantly, so flicks have speed and the motion is smooth.
  const from = { ...s.blade };
  const to = s.target ? clampToIce(s.target) : from;
  const k = 1 - Math.exp(-28 * dt);
  const goal = { x: from.x + (to.x - from.x) * k, z: from.z + (to.z - from.z) * k };
  const move = Math.hypot(goal.x - from.x, goal.z - from.z);
  const maxMove = MAX_BLADE_SPEED * dt;
  if (move > maxMove) {
    goal.x = from.x + ((goal.x - from.x) * maxMove) / move;
    goal.z = from.z + ((goal.z - from.z) * maxMove) / move;
  }
  const vx = (goal.x - from.x) / Math.max(dt, 1e-6);
  const vz = (goal.z - from.z) / Math.max(dt, 1e-6);
  s.bladeV = { x: vx, z: vz };
  const speed = Math.hypot(vx, vz);
  if (speed > 0.15) {
    // The blade face turns towards where it is moving, so it cups the puck on forehand and backhand.
    const want = Math.atan2(vz, vx) + Math.PI / 2;
    let d = want - s.bladeAngle;
    // Blades are symmetric: an angle and angle + PI are the same blade.
    d = ((((d + Math.PI / 2) % Math.PI) + Math.PI) % Math.PI) - Math.PI / 2;
    s.bladeAngle += d * (1 - Math.exp(-10 * dt));
  }

  const n = Math.max(1, Math.ceil(dt / STEP));
  const h = dt / n;
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    s.blade = { x: from.x + (goal.x - from.x) * t, z: from.z + (goal.z - from.z) * t };
    substep(s, h, bumps);
  }
  s.blade = goal;

  if (s.phase === "running") s.time += dt;
  if (s.phase === "goal") {
    s.goalTimer += dt;
    if (s.goalTimer > RESET_AFTER_GOAL) resetPuck(s);
  }
  return [...bumps];
}

function substep(s: DrillState, h: number, bumps: Set<Bump>) {
  const p = s.puck;
  const v = s.puckV;
  const prevZ = p.z;
  const prevX = p.x;

  const f = Math.exp(-FRICTION * h);
  v.x *= f;
  v.z *= f;
  const sp = Math.hypot(v.x, v.z);
  if (sp > MAX_PUCK_SPEED) {
    v.x *= MAX_PUCK_SPEED / sp;
    v.z *= MAX_PUCK_SPEED / sp;
  }
  p.x += v.x * h;
  p.z += v.z * h;

  // Stick blade: a capsule along the blade angle.
  const d = { x: Math.cos(s.bladeAngle), z: Math.sin(s.bladeAngle) };
  if (collideCapsule(p, v, s.blade, d, BLADE_HALF, BLADE_R, s.bladeV, BLADE_E, 0.25)) bumps.add("stick");

  // Cones.
  CONES.forEach((c, i) => {
    if (collideCapsule(p, v, c, { x: 1, z: 0 }, 0, CONE_R, { x: 0, z: 0 }, CONE_E, 0)) {
      bumps.add("cone");
      if (s.phase === "running" && s.cones[i] === "pending") s.cones[i] = "miss";
    }
  });

  // Net: two posts and the cage (sides and back), all solid from outside and inside.
  const g = RINK.goalZ;
  const w = RINK.netHalfWidth;
  const back = g - RINK.netDepth;
  const still = { x: 0, z: 0 };
  let hitNet = false;
  hitNet = collideCapsule(p, v, { x: -w, z: (g + back) / 2 }, { x: 0, z: 1 }, RINK.netDepth / 2, 0.008, still, 0.3, 0) || hitNet;
  hitNet = collideCapsule(p, v, { x: w, z: (g + back) / 2 }, { x: 0, z: 1 }, RINK.netDepth / 2, 0.008, still, 0.3, 0) || hitNet;
  hitNet = collideCapsule(p, v, { x: 0, z: back }, { x: 1, z: 0 }, w, 0.008, still, 0.1, 0) || hitNet;
  if (hitNet) bumps.add("post");

  // Boards.
  const hx = RINK.width / 2 - PUCK_R;
  const hz = RINK.length / 2 - PUCK_R;
  if (p.x < -hx || p.x > hx) {
    p.x = clamp(p.x, -hx, hx);
    v.x = -v.x * BOARD_E;
    bumps.add("board");
  }
  if (p.z < -hz || p.z > hz) {
    p.z = clamp(p.z, -hz, hz);
    v.z = -v.z * BOARD_E;
    bumps.add("board");
  }

  // Run bookkeeping.
  if (s.phase === "ready" && prevZ >= RINK.startZ && p.z < RINK.startZ) {
    s.phase = "running";
    s.time = 0;
  } else if (s.phase === "running" && p.z > RINK.startZ + 0.05) {
    restartRun(s); // came back behind the start line: start over
  }
  if (s.phase === "running") {
    // Weave: each cone must be passed on the opposite side to the one before it.
    CONES.forEach((c, i) => {
      if (s.cones[i] !== "pending" || !(prevZ >= c.z && p.z < c.z)) return;
      const side = Math.sign((prevX + p.x) / 2 - c.x) || 1;
      if (s.conesSide === 0) s.conesSide = i % 2 === 0 ? side : -side; // first cone passed sets the pattern
      const want = i % 2 === 0 ? s.conesSide : -s.conesSide;
      s.cones[i] = side === want ? "ok" : "miss";
    });
  }
  if (s.phase !== "goal" && prevZ >= g - PUCK_R && p.z < g - PUCK_R && Math.abs(p.x) < w - PUCK_R * 0.5) {
    bumps.add("goal");
    s.goals += 1;
    if (s.phase === "running") {
      const clean = s.cones.filter((c) => c === "ok").length;
      s.last = { time: s.time, clean };
      if (clean === CONES.length && (s.best === null || s.time < s.best)) s.best = s.time;
    }
    s.phase = "goal";
    s.goalTimer = 0;
  }
}

/** Push the puck out of a capsule (centre c, unit direction d, half length hl, radius r) moving at cv. */
function collideCapsule(p: V2, v: V2, c: V2, d: V2, hl: number, r: number, cv: V2, e: number, grip: number): boolean {
  const t = clamp((p.x - c.x) * d.x + (p.z - c.z) * d.z, -hl, hl);
  const qx = c.x + d.x * t;
  const qz = c.z + d.z * t;
  let nx = p.x - qx;
  let nz = p.z - qz;
  const dist = Math.hypot(nx, nz);
  const min = PUCK_R + r;
  if (dist >= min) return false;
  if (dist < 1e-6) {
    nx = -d.z;
    nz = d.x;
  } else {
    nx /= dist;
    nz /= dist;
  }
  p.x = qx + nx * min;
  p.z = qz + nz * min;
  const rx = v.x - cv.x;
  const rz = v.z - cv.z;
  const vn = rx * nx + rz * nz;
  if (vn < 0) {
    v.x -= (1 + e) * vn * nx;
    v.z -= (1 + e) * vn * nz;
    // A little grip along the blade, so a moving blade carries the puck with it.
    const tx = rx - vn * nx;
    const tz = rz - vn * nz;
    v.x -= tx * grip;
    v.z -= tz * grip;
  }
  return true;
}
