// Runs the AR scene. Three ways in, best first:
//  - WebXR "immersive-ar" (Android Chrome): finds the real floor with hit testing, you tap to place
//    the rink, and it stays put in the room while you walk around it.
//  - Camera mode (iPhone Safari, which has no WebXR): the rear camera fills the screen and the rink is
//    drawn on top, turning with the phone's motion sensors. Not anchored to the floor, but close.
//  - Quick Look (iPhone): the rink is exported to USDZ in the browser and opened in Apple's AR viewer,
//    which does anchor it to the floor, but you can't play.
// Dragging a finger on the ice moves the stick blade in every mode that plays.
import * as THREE from "three";
import { type Bump, type DrillState, newDrill, resetPuck, step, type V2 } from "./drill";
import { buildRink, type RinkModel, syncRink } from "./scene";

export type Status = "searching" | "place" | "playing";
export type View = Pick<DrillState, "phase" | "time" | "cones" | "last" | "best" | "goals">;
export type Handle = {
  stop: () => void;
  reset: () => void;
  replace?: () => void; // WebXR: pick a new spot for the rink
  recenter?: () => void; // camera mode: put the rink straight ahead again
  setScale: (s: number) => void;
};
type Common = {
  host: HTMLElement;
  overlay: HTMLElement; // full-screen layer over the scene: buttons, and the touch surface for the stick
  onStatus: (s: Status) => void;
  onView: (v: View) => void;
  best: number | null;
};

const BEST_KEY = "ddd-ar-best";
export function readBest(): number | null {
  try {
    const v = Number(localStorage.getItem(BEST_KEY));
    return Number.isFinite(v) && v > 0 ? v : null;
  } catch {
    return null;
  }
}
function saveBest(v: number | null) {
  try {
    if (v) localStorage.setItem(BEST_KEY, String(v));
  } catch {}
}

// ---------- shared scene + loop ----------

function makeWorld(host: HTMLElement, best: number | null, transparent: boolean) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: transparent });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(host.clientWidth, host.clientHeight);
  renderer.setClearColor(0x03060d, transparent ? 0 : 1);
  renderer.domElement.style.cssText = "position:absolute;inset:0;width:100%;height:100%;touch-action:none";
  host.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xffffff, 0x445566, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 1.6);
  sun.position.set(0.5, 2, 1);
  scene.add(sun);
  const camera = new THREE.PerspectiveCamera(60, host.clientWidth / host.clientHeight, 0.01, 30);

  const rink = buildRink();
  scene.add(rink.root);
  const drill = newDrill(best);
  const sound = makeSound();
  let lastView = 0;
  let lastBest = best;

  const tick = (now: number, dt: number, onView: (v: View) => void) => {
    const bumps = step(drill, dt);
    sound(bumps, drill);
    syncRink(rink, drill, now / 1000);
    if (drill.best !== lastBest) {
      lastBest = drill.best;
      saveBest(drill.best);
    }
    if (now - lastView > 100 || bumps.includes("goal")) {
      lastView = now;
      onView({ phase: drill.phase, time: drill.time, cones: [...drill.cones], last: drill.last, best: drill.best, goals: drill.goals });
    }
  };

  const onResize = () => {
    if (renderer.xr.isPresenting) return;
    camera.aspect = host.clientWidth / host.clientHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(host.clientWidth, host.clientHeight);
  };
  window.addEventListener("resize", onResize);

  const dispose = () => {
    window.removeEventListener("resize", onResize);
    renderer.setAnimationLoop(null);
    rink.dispose();
    renderer.dispose();
    renderer.domElement.remove();
  };
  return { renderer, scene, camera, rink, drill, tick, dispose };
}

/** Where a world-space ray meets the ice, in rink space; null if it misses. */
const plane = new THREE.Plane();
const hitPoint = new THREE.Vector3();
function rayToIce(ray: THREE.Ray, rink: RinkModel): V2 | null {
  rink.root.updateMatrixWorld();
  plane.setFromNormalAndCoplanarPoint(new THREE.Vector3(0, 1, 0).applyQuaternion(rink.root.quaternion), rink.root.position);
  if (!ray.intersectPlane(plane, hitPoint)) return null;
  const local = rink.root.worldToLocal(hitPoint.clone());
  return { x: local.x, z: local.z };
}

/**
 * Finger on the screen moves the blade. Plain DOM pointer events on the overlay, in both modes: in
 * WebXR, Chrome on Android delivers these to the DOM overlay reliably, while the XR touch input's
 * ray does not keep following a moving finger. The ray is cast again every frame while the finger
 * is down, so the blade stays under the finger as the phone moves too.
 */
function fingerDrag(el: HTMLElement, rink: RinkModel, drill: DrillState, camera: () => THREE.Camera | null, enabled: () => boolean) {
  const rc = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  let pointer: number | null = null;
  const read = (e: PointerEvent) => {
    const r = el.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  };
  const aim = () => {
    const cam = camera();
    if (pointer === null || !cam || !enabled()) return;
    rc.setFromCamera(ndc, cam);
    const t = rayToIce(rc.ray, rink);
    if (t) drill.target = t;
  };
  const down = (e: PointerEvent) => {
    if ((e.target as HTMLElement | null)?.closest("button,a")) return;
    pointer = e.pointerId;
    try {
      el.setPointerCapture(e.pointerId);
    } catch {}
    read(e);
    aim();
  };
  const move = (e: PointerEvent) => {
    if (e.pointerId !== pointer) return;
    read(e);
    aim();
  };
  const up = (e: PointerEvent) => {
    if (e.pointerId !== pointer) return;
    pointer = null;
    drill.target = null;
  };
  el.addEventListener("pointerdown", down);
  el.addEventListener("pointermove", move);
  el.addEventListener("pointerup", up);
  el.addEventListener("pointercancel", up);
  return {
    update: aim,
    stop: () => {
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
    },
  };
}

// ---------- WebXR ----------

export async function webxrSupported(): Promise<boolean> {
  try {
    return !!(await navigator.xr?.isSessionSupported("immersive-ar"));
  } catch {
    return false;
  }
}

export async function startWebXR(o: Common & { onEnd: () => void }): Promise<Handle> {
  const xr = navigator.xr;
  if (!xr) throw new Error("WebXR is not available");
  const session = await xr.requestSession("immersive-ar", {
    requiredFeatures: ["hit-test"],
    optionalFeatures: ["dom-overlay"],
    domOverlay: { root: o.overlay },
  });
  const w = makeWorld(o.host, o.best, true);
  const { renderer, scene, rink, drill } = w;
  renderer.xr.enabled = true;
  renderer.xr.setReferenceSpaceType("local");
  await renderer.xr.setSession(session);
  const viewer = await session.requestReferenceSpace("viewer");
  const hitSource = await session.requestHitTestSource?.({ space: viewer });

  const reticle = new THREE.Mesh(
    new THREE.RingGeometry(0.08, 0.1, 40).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0x5cc8ff }),
  );
  reticle.matrixAutoUpdate = false;
  reticle.visible = false;
  scene.add(reticle);
  rink.root.visible = false;

  let placed = false;
  let status: Status | null = null;
  const setStatus = (s: Status) => {
    if (s !== status) o.onStatus((status = s));
  };
  setStatus("searching");

  const camPos = new THREE.Vector3();
  const onSelect = () => {
    if (placed || !reticle.visible) return;
    const p = new THREE.Vector3().setFromMatrixPosition(reticle.matrix);
    renderer.xr.getCamera().getWorldPosition(camPos);
    rink.root.position.copy(p);
    rink.root.rotation.set(0, Math.atan2(camPos.x - p.x, camPos.z - p.z), 0);
    rink.root.visible = true;
    reticle.visible = false;
    placed = true;
    setStatus("playing");
  };
  // Taps on our buttons (DOM overlay) should not also place the rink.
  const blockButtons = (e: Event) => {
    if ((e.target as HTMLElement | null)?.closest("button,a")) e.preventDefault();
  };
  session.addEventListener("select", onSelect);
  const drag = fingerDrag(
    o.overlay,
    rink,
    drill,
    () => {
      const c = renderer.xr.getCamera();
      return c.cameras[0] ?? c; // the phone's single view, with this frame's pose and projection
    },
    () => placed,
  );
  o.overlay.addEventListener("beforexrselect", blockButtons);

  let stopped = false;
  const cleanup = () => {
    if (stopped) return;
    stopped = true;
    o.overlay.removeEventListener("beforexrselect", blockButtons);
    drag.stop();
    hitSource?.cancel();
    w.dispose();
    o.onEnd();
  };
  session.addEventListener("end", cleanup);

  let prev = 0;
  renderer.setAnimationLoop((now, frame) => {
    const dt = prev ? (now - prev) / 1000 : 0;
    prev = now;
    const ref = renderer.xr.getReferenceSpace();
    if (frame && ref) {
      if (!placed && hitSource) {
        const hit = frame.getHitTestResults(hitSource)[0];
        const pose = hit?.getPose(ref);
        reticle.visible = !!pose;
        if (pose) reticle.matrix.fromArray(pose.transform.matrix);
        setStatus(pose ? "place" : "searching");
      }
    }
    if (placed) drag.update();
    if (placed) w.tick(now, dt, o.onView);
    renderer.render(scene, w.camera);
  });

  return {
    stop: () => {
      session.end().catch(cleanup);
    },
    reset: () => resetPuck(drill),
    replace: () => {
      placed = false;
      drill.target = null;
      rink.root.visible = false;
      setStatus("searching");
    },
    setScale: (s) => rink.root.scale.setScalar(s),
  };
}

// ---------- camera mode (iPhone and everything else) ----------

/** iOS asks for motion permission; call this straight from the tap that starts camera mode. */
export async function askMotion(): Promise<boolean> {
  const D = (globalThis as { DeviceOrientationEvent?: { requestPermission?: () => Promise<string> } }).DeviceOrientationEvent;
  if (!D?.requestPermission) return true;
  try {
    return (await D.requestPermission()) === "granted";
  } catch {
    return false;
  }
}

export async function startCamera(o: Common & { video: HTMLVideoElement }): Promise<Handle & { hasCamera: boolean }> {
  let stream: MediaStream | null = null;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
    o.video.srcObject = stream;
    await o.video.play().catch(() => {});
  } catch {
    stream = null; // no camera (or denied): play over a dark background instead
  }
  const w = makeWorld(o.host, o.best, !!stream);
  const { renderer, camera, rink, drill } = w;
  // The phone is held at chest height looking down at the floor in front.
  rink.root.position.set(0, -1.15, -1.45);
  camera.position.set(0, 0, 0);
  camera.lookAt(rink.root.position);
  o.onStatus("playing");

  // Device orientation to camera rotation (the classic DeviceOrientationControls maths).
  const euler = new THREE.Euler();
  const q0 = new THREE.Quaternion();
  const q1 = new THREE.Quaternion(-Math.sqrt(0.5), 0, 0, Math.sqrt(0.5));
  const zee = new THREE.Vector3(0, 0, 1);
  const yawFix = new THREE.Quaternion();
  const raw = new THREE.Quaternion();
  let needCenter = true;
  let gotMotion = false;
  const onOrient = (e: DeviceOrientationEvent) => {
    if (e.alpha === null || e.beta === null || e.gamma === null) return;
    const d = THREE.MathUtils.DEG2RAD;
    const orient = (screen.orientation?.angle ?? 0) * d;
    euler.set(e.beta * d, e.alpha * d, -e.gamma * d, "YXZ");
    raw.setFromEuler(euler).multiply(q1).multiply(q0.setFromAxisAngle(zee, -orient));
    if (needCenter) {
      const f = new THREE.Vector3(0, 0, -1).applyQuaternion(raw);
      yawFix.setFromAxisAngle(new THREE.Vector3(0, 1, 0), -Math.atan2(-f.x, -f.z));
      needCenter = false;
    }
    gotMotion = true;
    camera.quaternion.copy(yawFix).multiply(raw);
  };
  window.addEventListener("deviceorientation", onOrient);

  const drag = fingerDrag(o.overlay, rink, drill, () => camera, () => true);

  let prev = 0;
  renderer.setAnimationLoop((now) => {
    const dt = prev ? (now - prev) / 1000 : 0;
    prev = now;
    if (!gotMotion) camera.lookAt(rink.root.position);
    drag.update();
    w.tick(now, dt, o.onView);
    renderer.render(w.scene, camera);
  });

  return {
    hasCamera: !!stream,
    stop: () => {
      window.removeEventListener("deviceorientation", onOrient);
      drag.stop();
      stream?.getTracks().forEach((t) => t.stop());
      o.video.srcObject = null;
      w.dispose();
    },
    reset: () => resetPuck(drill),
    recenter: () => {
      needCenter = true;
    },
    setScale: (s) => rink.root.scale.setScalar(s),
  };
}

// ---------- Quick Look (iPhone / iPad) ----------

export function quickLookSupported(): boolean {
  return document.createElement("a").relList.supports("ar");
}

/** Export the rink to USDZ and open it in AR Quick Look. */
export async function openQuickLook(): Promise<void> {
  const { USDZExporter } = await import("three/addons/exporters/USDZExporter.js");
  const rink = buildRink();
  const s = newDrill();
  s.puck = { x: 0.08, z: -0.25 };
  s.blade = { x: 0.14, z: -0.16 };
  s.bladeAngle = 0.5;
  syncRink(rink, s, 0);
  rink.root.updateMatrixWorld(true);
  const data = await new USDZExporter().parseAsync(rink.root, {
    quickLookCompatible: true,
    ar: { anchoring: { type: "plane" }, planeAnchoring: { alignment: "horizontal" } },
  });
  rink.dispose();
  const url = URL.createObjectURL(new Blob([data], { type: "model/vnd.usdz+zip" }));
  const a = document.createElement("a");
  a.rel = "ar";
  a.href = `${url}#allowsContentScaling=1`;
  a.appendChild(document.createElement("img")); // Quick Look needs an <img> inside the link
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

// ---------- sound ----------

function makeSound() {
  let ctx: AudioContext | null = null;
  try {
    ctx = new AudioContext();
  } catch {}
  let lastStick = 0;
  const tone = (freq: number, dur: number, type: OscillatorType, vol: number) => {
    if (!ctx) return;
    if (ctx.state === "suspended") void ctx.resume();
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    osc.frequency.exponentialRampToValueAtTime(freq * 0.5, t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + dur);
  };
  return (bumps: Bump[], s: DrillState) => {
    const now = performance.now();
    const fast = Math.hypot(s.puckV.x, s.puckV.z) > 0.4;
    if (bumps.includes("stick") && fast && now - lastStick > 90) {
      lastStick = now;
      tone(900, 0.05, "triangle", 0.15);
    }
    if (bumps.includes("board") && fast) tone(160, 0.12, "square", 0.12);
    if (bumps.includes("post")) tone(1400, 0.25, "sine", 0.2);
    if (bumps.includes("cone")) tone(300, 0.08, "sawtooth", 0.08);
    if (bumps.includes("goal")) {
      tone(220, 1.1, "sawtooth", 0.18);
      tone(277, 1.1, "sawtooth", 0.12);
      navigator.vibrate?.([80, 60, 160]);
    }
  };
}
