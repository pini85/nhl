// AR golf: hit the ball far across a real field, walk to where it landed, hit again, hole out.
// Pure physics and scoring in "course space": metres, origin on the ground at the first tee, y up.
// The ground is treated as flat at y = 0 (the floor height found when the tee was placed).

export type V3 = { x: number; y: number; z: number };
export type ClubId = "driver" | "iron" | "wedge" | "putter";
export type GolfPhase = "rest" | "flying" | "rolling" | "holed";
export type GolfEvent = "land" | "bounce" | "stop" | "holed";

export const G = 9.81;
export const BALL_R = 0.03; // a bit bigger than a real ball (2.1 cm) so it's easier to see
export const CUP_R = 0.13; // forgiving: a real cup is only 5.4 cm in radius
export const HIT_RANGE = 3; // you must be this close (metres, on the ground) to hit
const ROLL_DECEL = 3; // m/s² on grass
const BOUNCE_VY = 0.3;
const BOUNCE_VH = 0.35;
const STEP = 1 / 240;

export const CLUBS: Record<ClubId, { label: string; loft: number; reach: number }> = {
  driver: { label: "Driver", loft: 13, reach: 1 }, // full power carries the whole course length
  iron: { label: "Iron", loft: 24, reach: 0.55 },
  wedge: { label: "Wedge", loft: 48, reach: 0.25 },
  putter: { label: "Putter", loft: 0, reach: 0 },
};
export const CLUB_ORDER: ClubId[] = ["driver", "iron", "wedge", "putter"];

export const COURSES = [
  { id: "yard", label: "Yard", length: 25 },
  { id: "park", label: "Park", length: 60 },
  { id: "field", label: "Field", length: 120 },
] as const;
export type CourseId = (typeof COURSES)[number]["id"];

export type Golf = {
  length: number; // course length: a full driver carries this far
  ball: V3;
  vel: V3;
  phase: GolfPhase;
  club: ClubId;
  cup: V3;
  tee: V3;
  hole: number;
  par: number;
  strokes: number; // this hole
  scores: { strokes: number; par: number }[]; // finished holes
  shotFrom: V3 | null;
  lastShot: number | null; // metres the last shot travelled
  heading: { x: number; z: number }; // direction the current hole runs, unit
};

export const putterMax = (length: number) => Math.min(8, Math.max(4, length * 0.15));
const flat = (a: V3, b: V3) => Math.hypot(a.x - b.x, a.z - b.z);
export const toPin = (g: Golf) => flat(g.ball, g.cup);

/** A new round. The first hole runs along `heading` (the way you face when placing the tee). */
export function newGolf(length: number, heading: { x: number; z: number }): Golf {
  const h = norm(heading);
  const g: Golf = {
    length,
    ball: { x: 0, y: BALL_R, z: 0 },
    vel: { x: 0, y: 0, z: 0 },
    phase: "rest",
    club: "driver",
    cup: { x: 0, y: 0, z: 0 },
    tee: { x: 0, y: 0, z: 0 },
    hole: 1,
    par: 3,
    strokes: 0,
    scores: [],
    shotFrom: null,
    lastShot: null,
    heading: h,
  };
  layHole(g, { x: 0, y: 0, z: 0 }, h, 0.8);
  return g;
}

function layHole(g: Golf, tee: V3, heading: { x: number; z: number }, frac: number) {
  const d = g.length * frac;
  g.tee = { ...tee, y: 0 };
  g.heading = heading;
  g.cup = { x: tee.x + heading.x * d, y: 0, z: tee.z + heading.z * d };
  g.ball = { x: tee.x, y: BALL_R, z: tee.z };
  g.vel = { x: 0, y: 0, z: 0 };
  g.phase = "rest";
  g.strokes = 0;
  g.shotFrom = null;
  g.lastShot = null;
  g.par = d > g.length * 0.75 ? 4 : 3;
  g.club = suggestClub(g);
}

/** After holing out: the next hole starts at this cup and bends up to 40° left or right. */
export function nextHole(g: Golf, rand: () => number = Math.random) {
  if (g.phase !== "holed") return;
  const turn = (rand() * 2 - 1) * (40 * Math.PI) / 180;
  const c = Math.cos(turn);
  const s = Math.sin(turn);
  const h = { x: g.heading.x * c - g.heading.z * s, z: g.heading.x * s + g.heading.z * c };
  g.hole += 1;
  layHole(g, g.cup, norm(h), 0.55 + rand() * 0.4);
}

/** Lost it? Drop a ball at your feet, one stroke penalty. */
export function dropBall(g: Golf, at: { x: number; z: number }) {
  if (g.phase === "holed") return;
  g.ball = { x: at.x, y: BALL_R, z: at.z };
  g.vel = { x: 0, y: 0, z: 0 };
  g.phase = "rest";
  g.strokes += 1;
  g.club = suggestClub(g);
}

export function suggestClub(g: Golf): ClubId {
  const d = toPin(g);
  if (d <= putterMax(g.length)) return "putter";
  if (d > g.length * CLUBS.iron.reach * 1.05) return "driver";
  if (d > g.length * CLUBS.wedge.reach * 1.05) return "iron";
  return "wedge";
}

/** How far a shot with this club and power (0..1) is aimed to go before it bounces (putter: rolls). */
export function shotLength(g: Golf, club: ClubId, power: number): number {
  const p = Math.max(0, Math.min(1, power));
  return club === "putter" ? p * putterMax(g.length) : p * g.length * CLUBS[club].reach;
}

/** Hit the ball along `dir` (on the ground, any length) with power 0..1. */
export function hit(g: Golf, dir: { x: number; z: number }, power: number): boolean {
  if (g.phase !== "rest" || power <= 0.02) return false;
  const d = norm(dir);
  const len = shotLength(g, g.club, power);
  if (g.club === "putter") {
    const v = Math.sqrt(2 * ROLL_DECEL * len);
    g.vel = { x: d.x * v, y: 0, z: d.z * v };
    g.phase = "rolling";
  } else {
    const th = (CLUBS[g.club].loft * Math.PI) / 180;
    const v = Math.sqrt((G * len) / Math.sin(2 * th)); // carry on flat ground, no air
    g.vel = { x: d.x * v * Math.cos(th), y: v * Math.sin(th), z: d.z * v * Math.cos(th) };
    g.phase = "flying";
  }
  g.strokes += 1;
  g.shotFrom = { ...g.ball };
  return true;
}

export function step(g: Golf, dt: number): GolfEvent[] {
  const ev = new Set<GolfEvent>();
  if (g.phase === "rest" || g.phase === "holed") return [];
  const n = Math.max(1, Math.ceil(Math.min(dt, 0.1) / STEP));
  const h = Math.min(dt, 0.1) / n;
  for (let i = 0; i < n && (g.phase === "flying" || g.phase === "rolling"); i++) sub(g, h, ev);
  return [...ev];
}

function sub(g: Golf, h: number, ev: Set<GolfEvent>) {
  const b = g.ball;
  const v = g.vel;
  if (g.phase === "flying") {
    v.y -= G * h;
    b.x += v.x * h;
    b.y += v.y * h;
    b.z += v.z * h;
    if (b.y <= BALL_R && v.y < 0) {
      b.y = BALL_R;
      ev.add(g.shotFrom && flat(b, g.shotFrom) > 0.5 && Math.abs(v.y) > 3 ? "land" : "bounce");
      if (flat(b, g.cup) < CUP_R) return holeOut(g, ev); // straight in
      v.y = -v.y * BOUNCE_VY;
      v.x *= BOUNCE_VH;
      v.z *= BOUNCE_VH;
      if (v.y < 1) {
        v.y = 0;
        g.phase = "rolling";
      }
    }
    return;
  }
  // rolling
  const s = Math.hypot(v.x, v.z);
  const ns = Math.max(0, s - ROLL_DECEL * h);
  if (s > 0) {
    v.x *= ns / s;
    v.z *= ns / s;
  }
  b.x += v.x * h;
  b.z += v.z * h;
  b.y = BALL_R;
  // Drops in if it rolls over the cup slowly enough (fast putts lip out and run past).
  if (flat(b, g.cup) < CUP_R && ns < 3.5) return holeOut(g, ev);
  if (ns < 0.03) {
    v.x = v.z = 0;
    g.phase = "rest";
    g.lastShot = g.shotFrom ? flat(b, g.shotFrom) : null;
    g.club = suggestClub(g);
    ev.add("stop");
  }
}

function holeOut(g: Golf, ev: Set<GolfEvent>) {
  g.lastShot = g.shotFrom ? flat(g.cup, g.shotFrom) : null;
  g.ball = { x: g.cup.x, y: -0.02, z: g.cup.z };
  g.vel = { x: 0, y: 0, z: 0 };
  g.phase = "holed";
  g.scores.push({ strokes: g.strokes, par: g.par });
  ev.add("holed");
}

export function scoreName(strokes: number, par: number): string {
  if (strokes === 1) return "Hole in one!";
  const d = strokes - par;
  return d <= -3 ? "Albatross!" : d === -2 ? "Eagle!" : d === -1 ? "Birdie!" : d === 0 ? "Par" : d === 1 ? "Bogey" : d === 2 ? "Double bogey" : `+${d}`;
}

export function toPar(g: Golf): number {
  return g.scores.reduce((t, s) => t + s.strokes - s.par, 0);
}

function norm(v: { x: number; z: number }) {
  const l = Math.hypot(v.x, v.z) || 1;
  return { x: v.x / l, z: v.z / l };
}
