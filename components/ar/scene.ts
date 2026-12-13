// The 3D objects for the puck control drill, built from plain three.js shapes (no model files),
// so the same group renders in WebXR, in camera mode, and exports to USDZ for iPhone Quick Look.
// Only MeshStandardMaterial is used, because that is what the USDZ exporter understands.
import * as THREE from "three";
import { BLADE_HALF, CONE_R, CONES, type ConeMark, type DrillState, PUCK_H, PUCK_R, RINK } from "./drill";

const ICE_T = 0.012; // ice slab thickness; the ice surface is at y = 0 in rink space
const BOARD_H = 0.07;

const mat = (color: string, extra: Partial<THREE.MeshStandardMaterialParameters> = {}) =>
  new THREE.MeshStandardMaterial({ color, roughness: 0.6, metalness: 0, ...extra });

export type RinkModel = {
  root: THREE.Group; // everything, in rink space (metres)
  puck: THREE.Mesh;
  blade: THREE.Group;
  shaft: THREE.Mesh;
  cones: THREE.Mesh[];
  coneMats: THREE.MeshStandardMaterial[];
  lamp: THREE.MeshStandardMaterial;
  shadow: THREE.Mesh;
  dispose: () => void;
};

export function buildRink(): RinkModel {
  const root = new THREE.Group();
  root.name = "PuckControlRink";
  const geoms: THREE.BufferGeometry[] = [];
  const mats: THREE.Material[] = [];
  const add = (g: THREE.BufferGeometry, m: THREE.Material, name: string, parent: THREE.Object3D = root) => {
    geoms.push(g);
    if (!mats.includes(m)) mats.push(m);
    const mesh = new THREE.Mesh(g, m);
    mesh.name = name;
    parent.add(mesh);
    return mesh;
  };
  const W = RINK.width;
  const L = RINK.length;

  // Ice slab.
  const ice = add(new THREE.BoxGeometry(W, ICE_T, L), mat("#eef6ff", { roughness: 0.15 }), "Ice");
  ice.position.y = -ICE_T / 2;

  // Markings, a hair above the ice.
  const line = (w: number, l: number, x: number, z: number, color: string, name: string) => {
    const m = add(new THREE.PlaneGeometry(w, l), mat(color, { roughness: 0.3 }), name);
    m.rotation.x = -Math.PI / 2;
    m.position.set(x, 0.0008, z);
    return m;
  };
  line(W, 0.012, 0, RINK.goalZ, "#d4202c", "GoalLine");
  line(W, 0.03, 0, RINK.startZ, "#1f5fd6", "StartLine");
  line(W, 0.012, 0, 0.05, "#d4202c", "CenterLine");
  const crease = add(new THREE.CircleGeometry(0.15, 32, Math.PI, Math.PI), mat("#7cc4ff", { roughness: 0.3 }), "Crease");
  crease.rotation.x = -Math.PI / 2;
  crease.position.set(0, 0.0006, RINK.goalZ);
  // Cone weave guide dots, alternating sides.
  CONES.forEach((c, i) => {
    const side = i % 2 === 0 ? 1 : -1;
    const dot = add(new THREE.CircleGeometry(0.012, 16), mat("#1f5fd6"), `Guide${i}`);
    dot.rotation.x = -Math.PI / 2;
    dot.position.set(c.x + side * 0.1, 0.0009, c.z);
  });

  // Boards: white walls with a yellow kick plate and a blue top rail.
  const boardMat = mat("#ffffff", { roughness: 0.4 });
  const kickMat = mat("#f2c230");
  const railMat = mat("#1f5fd6");
  const wall = (w: number, l: number, x: number, z: number, name: string) => {
    const b = add(new THREE.BoxGeometry(w, BOARD_H, l), boardMat, name);
    b.position.set(x, BOARD_H / 2 - ICE_T, z);
    const k = add(new THREE.BoxGeometry(w + 0.002, 0.012, l + 0.002), kickMat, `${name}Kick`);
    k.position.set(x, 0.006 - ICE_T + 0.004, z);
    const r = add(new THREE.BoxGeometry(w + 0.004, 0.008, l + 0.004), railMat, `${name}Rail`);
    r.position.set(x, BOARD_H - ICE_T + 0.004, z);
  };
  const t = 0.02;
  wall(t, L + 2 * t, -W / 2 - t / 2, 0, "BoardLeft");
  wall(t, L + 2 * t, W / 2 + t / 2, 0, "BoardRight");
  wall(W, t, 0, -L / 2 - t / 2, "BoardFar");
  wall(W, t, 0, L / 2 + t / 2, "BoardNear");

  // Net: red frame, white mesh.
  const red = mat("#d4202c", { roughness: 0.35, metalness: 0.2 });
  const netMat = mat("#ffffff", { transparent: true, opacity: 0.55, side: THREE.DoubleSide });
  const w = RINK.netHalfWidth;
  const hgt = RINK.netHeight;
  const back = RINK.goalZ - RINK.netDepth;
  for (const x of [-w, w]) {
    const post = add(new THREE.CylinderGeometry(0.006, 0.006, hgt, 12), red, "Post");
    post.position.set(x, hgt / 2, RINK.goalZ);
  }
  const bar = add(new THREE.CylinderGeometry(0.006, 0.006, 2 * w, 12), red, "Crossbar");
  bar.rotation.z = Math.PI / 2;
  bar.position.set(0, hgt, RINK.goalZ);
  const netBack = add(new THREE.PlaneGeometry(2 * w, hgt), netMat, "NetBack");
  netBack.position.set(0, hgt / 2, back);
  const netTop = add(new THREE.PlaneGeometry(2 * w, RINK.netDepth), netMat, "NetTop");
  netTop.rotation.x = -Math.PI / 2;
  netTop.position.set(0, hgt, RINK.goalZ - RINK.netDepth / 2);
  for (const x of [-w, w]) {
    const side = add(new THREE.PlaneGeometry(RINK.netDepth, hgt), netMat, "NetSide");
    side.rotation.y = Math.PI / 2;
    side.position.set(x, hgt / 2, RINK.goalZ - RINK.netDepth / 2);
  }
  // Goal lamp on the far boards.
  const lamp = mat("#5a1010", { emissive: "#000000" });
  const lampMesh = add(new THREE.SphereGeometry(0.02, 16, 12), lamp, "GoalLamp");
  lampMesh.position.set(0, BOARD_H + 0.01, -L / 2 - t / 2);

  // Cones.
  const cones: THREE.Mesh[] = [];
  const coneMats: THREE.MeshStandardMaterial[] = [];
  CONES.forEach((c, i) => {
    const m = mat("#ff7a1a", { roughness: 0.5 });
    coneMats.push(m);
    const cone = add(new THREE.ConeGeometry(CONE_R, 0.08, 20), m, `Cone${i}`);
    cone.position.set(c.x, 0.04, c.z);
    cones.push(cone);
  });

  // Puck, with a soft dark disc under it as a contact shadow.
  const shadow = add(new THREE.CircleGeometry(PUCK_R * 1.25, 24), mat("#9fb3c8", { transparent: true, opacity: 0.6, roughness: 1 }), "PuckShadow");
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.0004;
  const puck = add(new THREE.CylinderGeometry(PUCK_R, PUCK_R, PUCK_H, 32), mat("#111111", { roughness: 0.35 }), "Puck");
  puck.position.y = PUCK_H / 2;

  // Stick: blade on the ice and a shaft rising towards the player.
  const blade = new THREE.Group();
  blade.name = "Blade";
  root.add(blade);
  const tape = mat("#f4f4f4", { roughness: 0.8 });
  const bladeMesh = add(new THREE.BoxGeometry(BLADE_HALF * 2, 0.028, 0.008), tape, "BladeTape", blade);
  bladeMesh.position.y = 0.014;
  const toe = add(new THREE.CylinderGeometry(0.014, 0.014, 0.008, 16, 1, false, 0, Math.PI), tape, "BladeToe", blade);
  toe.rotation.x = Math.PI / 2;
  toe.position.set(-BLADE_HALF, 0.014, 0);
  const shaft = add(new THREE.CylinderGeometry(0.01, 0.012, 1, 10), mat("#1b1f2a", { roughness: 0.45, metalness: 0.1 }), "Shaft");

  return {
    root,
    puck,
    blade,
    shaft,
    cones,
    coneMats,
    lamp,
    shadow,
    dispose: () => {
      geoms.forEach((g) => g.dispose());
      mats.forEach((m) => m.dispose());
    },
  };
}

const CONE_COLOR: Record<ConeMark, string> = { pending: "#ff7a1a", ok: "#2fd36b", miss: "#e0303a" };
const up = new THREE.Vector3(0, 1, 0);
const a = new THREE.Vector3();
const b = new THREE.Vector3();

/** Move the 3D objects to match the drill state. */
export function syncRink(m: RinkModel, s: DrillState, time: number) {
  m.puck.position.set(s.puck.x, PUCK_H / 2, s.puck.z);
  m.shadow.position.set(s.puck.x, 0.0004, s.puck.z);
  m.blade.position.set(s.blade.x, 0, s.blade.z);
  m.blade.rotation.y = -s.bladeAngle;
  // Shaft from the heel of the blade up to where the player's hands would be, just off the near end.
  const heelX = s.blade.x + Math.cos(s.bladeAngle) * BLADE_HALF * 0.8;
  const heelZ = s.blade.z + Math.sin(s.bladeAngle) * BLADE_HALF * 0.8;
  a.set(heelX, 0.02, heelZ);
  b.set(heelX * 0.4 + 0.18, 0.5, Math.max(heelZ + 0.35, RINK.length / 2 + 0.2));
  const len = a.distanceTo(b);
  m.shaft.position.copy(a).add(b).multiplyScalar(0.5);
  m.shaft.scale.set(1, len, 1);
  m.shaft.quaternion.setFromUnitVectors(up, b.sub(a).normalize());

  s.cones.forEach((c, i) => m.coneMats[i].color.set(CONE_COLOR[c]));
  const on = s.phase === "goal" && Math.floor(time * 6) % 2 === 0;
  m.lamp.color.set(on ? "#ff3030" : "#5a1010");
  m.lamp.emissive.set(on ? "#ff2020" : "#000000");
}
