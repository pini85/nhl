// 3D objects for AR golf, in course space (see golf.ts). Things far away are drawn bigger than life
// so a ball 80 m off is still a dot you can find, and a tall beacon marks where it came to rest.
import * as THREE from "three";
import { BALL_R, CUP_R, type Golf, HIT_RANGE } from "./golf";

export type GolfModel = {
  root: THREE.Group;
  sync: (g: Golf, cam: THREE.Vector3, time: number, aim: { dir: { x: number; z: number }; length: number } | null, canHit: boolean) => void;
  trailReset: () => void;
  dispose: () => void;
};

const TRAIL = 160;

export function buildGolf(): GolfModel {
  const root = new THREE.Group();
  const geoms: THREE.BufferGeometry[] = [];
  const mats: THREE.Material[] = [];
  const track = <T extends THREE.BufferGeometry>(g: T) => (geoms.push(g), g);
  const tm = <T extends THREE.Material>(m: T) => (mats.push(m), m);

  // Ball.
  const ball = new THREE.Mesh(track(new THREE.SphereGeometry(BALL_R, 24, 16)), tm(new THREE.MeshStandardMaterial({ color: "#ffffff", emissive: "#bfd8ff", emissiveIntensity: 0.35, roughness: 0.4 })));
  root.add(ball);
  const shadow = new THREE.Mesh(track(new THREE.CircleGeometry(BALL_R * 1.4, 20).rotateX(-Math.PI / 2)), tm(new THREE.MeshBasicMaterial({ color: "#000000", transparent: true, opacity: 0.35, depthWrite: false })));
  root.add(shadow);

  // Beacon over the ball when you're far from it: a glowing column and a bobbing chevron.
  const beaconMat = tm(new THREE.MeshBasicMaterial({ color: "#5cc8ff", transparent: true, opacity: 0.45, depthWrite: false, blending: THREE.AdditiveBlending }));
  const beacon = new THREE.Mesh(track(new THREE.CylinderGeometry(0.03, 0.03, 6, 12, 1, true).translate(0, 3, 0)), beaconMat);
  root.add(beacon);
  const chevron = new THREE.Mesh(track(new THREE.ConeGeometry(0.12, 0.25, 4).rotateX(Math.PI)), tm(new THREE.MeshBasicMaterial({ color: "#5cc8ff" })));
  root.add(chevron);

  // "Close enough to hit" ring around the ball.
  const ring = new THREE.Mesh(track(new THREE.RingGeometry(0.25, 0.29, 40).rotateX(-Math.PI / 2)), tm(new THREE.MeshBasicMaterial({ color: "#2fd36b", transparent: true, opacity: 0.85, depthWrite: false })));
  root.add(ring);

  // Flag, pole and cup.
  const pin = new THREE.Group();
  root.add(pin);
  const pole = new THREE.Mesh(track(new THREE.CylinderGeometry(0.012, 0.012, 2.2, 8).translate(0, 1.1, 0)), tm(new THREE.MeshStandardMaterial({ color: "#f4f4f4", roughness: 0.4 })));
  pin.add(pole);
  const flagShape = new THREE.Shape();
  flagShape.moveTo(0, 0);
  flagShape.lineTo(0.55, -0.17);
  flagShape.lineTo(0, -0.34);
  flagShape.closePath();
  const flag = new THREE.Mesh(track(new THREE.ShapeGeometry(flagShape)), tm(new THREE.MeshStandardMaterial({ color: "#e0303a", side: THREE.DoubleSide, roughness: 0.7 })));
  flag.position.y = 2.2;
  pin.add(flag);
  const cup = new THREE.Mesh(track(new THREE.CircleGeometry(CUP_R, 32).rotateX(-Math.PI / 2)), tm(new THREE.MeshBasicMaterial({ color: "#05070a" })));
  cup.position.y = 0.003;
  pin.add(cup);
  const lip = new THREE.Mesh(track(new THREE.RingGeometry(CUP_R, CUP_R + 0.025, 32).rotateX(-Math.PI / 2)), tm(new THREE.MeshBasicMaterial({ color: "#ffffff" })));
  lip.position.y = 0.004;
  pin.add(lip);

  // Tee markers.
  const teeMat = tm(new THREE.MeshStandardMaterial({ color: "#1f5fd6", roughness: 0.5 }));
  const teeGeo = track(new THREE.SphereGeometry(0.05, 16, 12));
  const tees = [new THREE.Mesh(teeGeo, teeMat), new THREE.Mesh(teeGeo, teeMat)];
  tees.forEach((t) => root.add(t));

  // Aim: a strip on the ground and a landing ring.
  const aimMat = tm(new THREE.MeshBasicMaterial({ color: "#ffffff", transparent: true, opacity: 0.7, depthWrite: false }));
  // A wedge on the ground: narrow at the ball, wider where it lands. Local -z is the aim direction.
  const aimGeo = track(new THREE.BufferGeometry());
  const aimPos = new Float32Array(12);
  aimGeo.setAttribute("position", new THREE.BufferAttribute(aimPos, 3));
  aimGeo.setIndex([0, 1, 2, 1, 3, 2]); // counter-clockwise seen from above, so it faces up
  const aimStrip = new THREE.Mesh(aimGeo, aimMat);
  aimStrip.frustumCulled = false;
  root.add(aimStrip);
  const landing = new THREE.Mesh(track(new THREE.RingGeometry(0.85, 1, 40).rotateX(-Math.PI / 2)), tm(new THREE.MeshBasicMaterial({ color: "#ffd23f", transparent: true, opacity: 0.85, depthWrite: false })));
  root.add(landing);

  // Flight trail.
  const trailPos = new Float32Array(TRAIL * 3);
  const trailGeo = track(new THREE.BufferGeometry());
  trailGeo.setAttribute("position", new THREE.BufferAttribute(trailPos, 3));
  trailGeo.setDrawRange(0, 0);
  const trail = new THREE.Line(trailGeo, tm(new THREE.LineBasicMaterial({ color: "#ffd23f", transparent: true, opacity: 0.9 })));
  trail.frustumCulled = false;
  root.add(trail);
  let trailN = 0;
  let lastTrail = -1;

  const tmp = new THREE.Vector3();
  const sync: GolfModel["sync"] = (g, cam, time, aim, canHit) => {
    const b = g.ball;
    tmp.set(b.x, b.y, b.z);
    const dBall = tmp.distanceTo(cam);
    // Grow with distance so it's always a few pixels wide.
    const grow = Math.max(1, dBall / 6);
    ball.position.set(b.x, b.y + (grow - 1) * BALL_R, b.z);
    ball.scale.setScalar(grow);
    ball.visible = g.phase !== "holed";
    shadow.position.set(b.x, 0.002, b.z);
    shadow.scale.setScalar(grow);
    shadow.visible = g.phase === "flying";

    const flatD = Math.hypot(b.x - cam.x, b.z - cam.z);
    const findIt = (g.phase === "rest" || g.phase === "rolling") && flatD > HIT_RANGE;
    beacon.visible = chevron.visible = findIt;
    if (findIt) {
      const w = Math.max(1, flatD / 15);
      beacon.position.set(b.x, 0, b.z);
      beacon.scale.set(w, 1, w);
      chevron.position.set(b.x, 6.3 + Math.sin(time * 3) * 0.25, b.z);
      chevron.scale.setScalar(w);
      chevron.rotation.y = time;
      beaconMat.opacity = 0.35 + 0.15 * Math.sin(time * 4);
    }
    ring.visible = canHit;
    ring.position.set(b.x, 0.003, b.z);

    pin.position.set(g.cup.x, 0, g.cup.z);
    const dPin = Math.hypot(g.cup.x - cam.x, g.cup.z - cam.z);
    const pw = Math.max(1, dPin / 25);
    pole.scale.set(pw, 1, pw);
    flag.scale.setScalar(Math.max(1, dPin / 40));
    flag.rotation.y = Math.sin(time * 2.2) * 0.35 + Math.atan2(cam.x - g.cup.x, cam.z - g.cup.z); // broadside to you, waving

    const side = { x: -g.heading.z * 1.2, z: g.heading.x * 1.2 };
    tees[0].position.set(g.tee.x + side.x, 0.05, g.tee.z + side.z);
    tees[1].position.set(g.tee.x - side.x, 0.05, g.tee.z - side.z);

    aimStrip.visible = landing.visible = !!aim;
    if (aim) {
      aimStrip.position.set(b.x, 0.004, b.z);
      aimStrip.rotation.y = Math.atan2(-aim.dir.x, -aim.dir.z);
      const near = 0.03;
      const far = Math.max(0.15, aim.length / 45);
      aimPos.set([-near, 0, 0, near, 0, 0, -far, 0, -aim.length, far, 0, -aim.length]);
      aimGeo.attributes.position.needsUpdate = true;
      landing.position.set(b.x + aim.dir.x * aim.length, 0.005, b.z + aim.dir.z * aim.length);
      landing.scale.setScalar(Math.max(0.3, aim.length / 25));
    }

    // Trail: record points while the ball is in the air.
    if (g.phase === "flying" && time - lastTrail > 0.02 && trailN < TRAIL) {
      lastTrail = time;
      trailPos.set([b.x, b.y, b.z], trailN * 3);
      trailN += 1;
      trailGeo.setDrawRange(0, trailN);
      trailGeo.attributes.position.needsUpdate = true;
    }
    trail.visible = trailN > 1;
  };

  return {
    root,
    sync,
    trailReset: () => {
      trailN = 0;
      trailGeo.setDrawRange(0, 0);
    },
    dispose: () => {
      geoms.forEach((g) => g.dispose());
      mats.forEach((m) => m.dispose());
    },
  };
}
