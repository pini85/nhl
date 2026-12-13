// AR golf session (WebXR only: it needs the phone to track you as you walk to your ball).
// Tap the ground to set the tee; the hole appears ahead in the direction you're facing.
// Swing: put a finger down, pull it back (down the screen) for power, slide it sideways to fine-tune
// the aim, let go. The shot goes the way the phone faces. Then walk to the ball and go again.
import * as THREE from "three";
import { type ClubId, dropBall, type Golf, type GolfPhase, HIT_RANGE, hit, newGolf, nextHole, scoreName, shotLength, step, toPar, toPin } from "./golf";
import { buildGolf } from "./golfScene";
import type { Status } from "./runtime";

export type GolfView = {
  hole: number;
  par: number;
  strokes: number;
  toPar: number;
  holes: number;
  phase: GolfPhase;
  club: ClubId;
  toPin: number;
  toBall: number; // you to your ball, on the ground
  bearing: number; // degrees from where the phone faces to the ball, + is to the right
  canHit: boolean;
  power: number | null; // 0..1 while pulling back
  lastShot: number | null;
  result: string | null; // "Birdie!" etc. once holed
};

export type GolfHandle = {
  stop: () => void;
  setClub: (c: ClubId) => void;
  drop: () => void;
  next: () => void;
};

const PULL = 0.32; // pulling a third of the screen height is full power
const MAX_AIM = (35 * Math.PI) / 180;

export async function startGolf(o: {
  host: HTMLElement;
  overlay: HTMLElement;
  length: number;
  onStatus: (s: Status) => void;
  onView: (v: GolfView) => void;
  onEnd: () => void;
}): Promise<GolfHandle> {
  const xr = navigator.xr;
  if (!xr) throw new Error("WebXR is not available");
  const session = await xr.requestSession("immersive-ar", {
    requiredFeatures: ["hit-test"],
    optionalFeatures: ["dom-overlay"],
    domOverlay: { root: o.overlay },
  });

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(o.host.clientWidth, o.host.clientHeight);
  renderer.setClearColor(0x000000, 0);
  renderer.domElement.style.cssText = "position:absolute;inset:0;width:100%;height:100%";
  o.host.appendChild(renderer.domElement);
  renderer.xr.enabled = true;
  renderer.xr.setReferenceSpaceType("local");

  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xffffff, 0x556644, 1.8));
  const sun = new THREE.DirectionalLight(0xffffff, 1.4);
  sun.position.set(3, 10, 2);
  scene.add(sun);
  const camera = new THREE.PerspectiveCamera(60, 1, 0.02, 1000); // far: the flag can be 100+ m away

  const course = buildGolf();
  course.root.visible = false;
  scene.add(course.root);

  const reticle = new THREE.Mesh(new THREE.RingGeometry(0.12, 0.15, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x5cc8ff }));
  reticle.matrixAutoUpdate = false;
  reticle.visible = false;
  scene.add(reticle);

  await renderer.xr.setSession(session);
  const viewer = await session.requestReferenceSpace("viewer");
  const hitSource = await session.requestHitTestSource?.({ space: viewer });

  let g: Golf | null = null;
  let status: Status | null = null;
  const setStatus = (s: Status) => {
    if (s !== status) o.onStatus((status = s));
  };
  setStatus("searching");

  // Where the phone is and which way it faces, in course space (course space = world shifted to the tee).
  const camWorld = new THREE.Vector3();
  const camCourse = new THREE.Vector3();
  const fwd = { x: 0, z: -1 };
  const readCamera = () => {
    const xc = renderer.xr.getCamera();
    const c = xc.cameras[0] ?? xc;
    camWorld.setFromMatrixPosition(c.matrixWorld);
    camCourse.copy(camWorld).sub(course.root.position);
    const f = new THREE.Vector3(0, 0, -1).transformDirection(c.matrixWorld);
    const l = Math.hypot(f.x, f.z);
    if (l > 0.05) {
      fwd.x = f.x / l;
      fwd.z = f.z / l;
    }
  };
  const flatToBall = () => (g ? Math.hypot(g.ball.x - camCourse.x, g.ball.z - camCourse.z) : Infinity);
  const canHit = () => !!g && g.phase === "rest" && flatToBall() < HIT_RANGE;

  // Place the tee with a tap on the ground.
  const onSelect = () => {
    if (g || !reticle.visible) return;
    readCamera();
    course.root.position.setFromMatrixPosition(reticle.matrix);
    g = newGolf(o.length, fwd);
    course.root.visible = true;
    reticle.visible = false;
    setStatus("playing");
  };
  const blockButtons = (e: Event) => {
    if ((e.target as HTMLElement | null)?.closest("button,a")) e.preventDefault();
  };
  session.addEventListener("select", onSelect);
  o.overlay.addEventListener("beforexrselect", blockButtons);

  // Slingshot swing on the overlay.
  let swing: { id: number; x0: number; y0: number; x: number; y: number } | null = null;
  const pull = () => (swing ? Math.max(0, Math.min(1, (swing.y - swing.y0) / (o.overlay.clientHeight * PULL))) : 0);
  const aimDir = () => {
    const side = swing ? (swing.x - swing.x0) / o.overlay.clientWidth : 0;
    const a = Math.max(-MAX_AIM, Math.min(MAX_AIM, -side * 2 * MAX_AIM)); // pull left, shoot right
    const r = { x: -fwd.z, z: fwd.x };
    const t = Math.tan(a);
    return { x: fwd.x + r.x * t, z: fwd.z + r.z * t };
  };
  const down = (e: PointerEvent) => {
    if ((e.target as HTMLElement | null)?.closest("button,a") || !canHit()) return;
    swing = { id: e.pointerId, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY };
    try {
      o.overlay.setPointerCapture(e.pointerId);
    } catch {}
  };
  const move = (e: PointerEvent) => {
    if (!swing || e.pointerId !== swing.id) return;
    swing.x = e.clientX;
    swing.y = e.clientY;
  };
  const up = (e: PointerEvent) => {
    if (!swing || e.pointerId !== swing.id) return;
    const p = pull();
    const d = aimDir();
    swing = null;
    if (g && e.type === "pointerup" && p > 0.05 && canHit() && hit(g, d, p)) {
      course.trailReset();
      sound.hit(g.club);
      navigator.vibrate?.(40);
    }
  };
  o.overlay.addEventListener("pointerdown", down);
  o.overlay.addEventListener("pointermove", move);
  o.overlay.addEventListener("pointerup", up);
  o.overlay.addEventListener("pointercancel", up);

  const sound = golfSound();
  let stopped = false;
  const cleanup = () => {
    if (stopped) return;
    stopped = true;
    o.overlay.removeEventListener("beforexrselect", blockButtons);
    o.overlay.removeEventListener("pointerdown", down);
    o.overlay.removeEventListener("pointermove", move);
    o.overlay.removeEventListener("pointerup", up);
    o.overlay.removeEventListener("pointercancel", up);
    hitSource?.cancel();
    renderer.setAnimationLoop(null);
    course.dispose();
    renderer.dispose();
    renderer.domElement.remove();
    o.onEnd();
  };
  session.addEventListener("end", cleanup);

  let prev = 0;
  let lastView = 0;
  let result: string | null = null;
  renderer.setAnimationLoop((now, frame) => {
    const dt = prev ? (now - prev) / 1000 : 0;
    prev = now;
    const ref = renderer.xr.getReferenceSpace();
    if (frame && ref && !g && hitSource) {
      const pose = frame.getHitTestResults(hitSource)[0]?.getPose(ref);
      reticle.visible = !!pose;
      if (pose) reticle.matrix.fromArray(pose.transform.matrix);
      setStatus(pose ? "place" : "searching");
    }
    readCamera();
    if (g) {
      const ev = step(g, dt);
      if (ev.includes("land")) sound.land();
      if (ev.includes("holed")) {
        const s = g.scores[g.scores.length - 1];
        result = scoreName(s.strokes, s.par);
        sound.holed();
        navigator.vibrate?.([60, 50, 60, 50, 200]);
      }
      const aiming = swing && pull() > 0.02 ? { dir: norm(aimDir()), length: shotLength(g, g.club, pull()) } : null;
      course.sync(g, camCourse, now / 1000, aiming, canHit());
      if (now - lastView > 66) {
        lastView = now;
        const tb = { x: g.ball.x - camCourse.x, z: g.ball.z - camCourse.z };
        const r = { x: -fwd.z, z: fwd.x };
        o.onView({
          hole: g.hole,
          par: g.par,
          strokes: g.strokes,
          toPar: toPar(g),
          holes: g.scores.length,
          phase: g.phase,
          club: g.club,
          toPin: toPin(g),
          toBall: Math.hypot(tb.x, tb.z),
          bearing: (Math.atan2(tb.x * r.x + tb.z * r.z, tb.x * fwd.x + tb.z * fwd.z) * 180) / Math.PI,
          canHit: canHit(),
          power: swing ? pull() : null,
          lastShot: g.lastShot,
          result: g.phase === "holed" ? result : null,
        });
      }
    }
    renderer.render(scene, camera);
  });

  return {
    stop: () => {
      session.end().catch(cleanup);
    },
    setClub: (c) => {
      if (g && g.phase === "rest") g.club = c;
    },
    drop: () => {
      if (g) dropBall(g, { x: camCourse.x + fwd.x * 0.8, z: camCourse.z + fwd.z * 0.8 });
    },
    next: () => {
      if (!g) return;
      nextHole(g);
      course.trailReset();
    },
  };
}

function norm(v: { x: number; z: number }) {
  const l = Math.hypot(v.x, v.z) || 1;
  return { x: v.x / l, z: v.z / l };
}

function golfSound() {
  let ctx: AudioContext | null = null;
  try {
    ctx = new AudioContext();
  } catch {}
  const tone = (freq: number, dur: number, type: OscillatorType, vol: number, at = 0, slide = 0.5) => {
    if (!ctx) return;
    if (ctx.state === "suspended") void ctx.resume();
    const t = ctx.currentTime + at;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    osc.frequency.exponentialRampToValueAtTime(freq * slide, t + dur);
    gain.gain.setValueAtTime(vol, t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + dur);
  };
  return {
    hit: (club: ClubId) => (club === "putter" ? tone(700, 0.08, "triangle", 0.2) : tone(1800, 0.12, "triangle", 0.3, 0, 0.3)),
    land: () => tone(120, 0.15, "sine", 0.25),
    holed: () => {
      tone(500, 0.06, "square", 0.12);
      tone(380, 0.08, "square", 0.12, 0.07);
      [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.25, "triangle", 0.18, 0.25 + i * 0.12, 1));
    },
  };
}
