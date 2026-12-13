import { describe, expect, it } from "vitest";
import { CONES, type DrillState, newDrill, PUCK_R, RINK, step } from "@/components/ar/drill";

const run = (s: DrillState, secs: number) => {
  const bumps = new Set<string>();
  for (let t = 0; t < secs; t += 1 / 60) step(s, 1 / 60).forEach((b) => bumps.add(b));
  return bumps;
};

describe("AR puck drill", () => {
  it("a sitting puck stays put and the blade follows the finger", () => {
    const s = newDrill();
    s.target = { x: 0.3, z: 0.7 };
    run(s, 1);
    expect(s.blade.x).toBeCloseTo(0.3, 2);
    expect(s.puck).toEqual({ x: 0, z: 0.6 });
  });

  it("keeps the blade inside the boards", () => {
    const s = newDrill();
    s.target = { x: 5, z: -5 };
    run(s, 1);
    expect(s.blade.x).toBeLessThan(RINK.width / 2);
    expect(s.blade.z).toBeGreaterThan(-RINK.length / 2);
  });

  it("pushing through the puck shoots it up ice, and it slows down on its own", () => {
    const s = newDrill();
    s.puck = { x: 0.25, z: 0.6 };
    s.blade = { x: 0.25, z: 0.68 };
    s.target = { x: 0.25, z: 0.3 };
    run(s, 0.15);
    expect(s.puckV.z).toBeLessThan(-0.5);
    s.target = null;
    s.blade = { x: 0.4, z: 0.7 };
    const v0 = Math.hypot(s.puckV.x, s.puckV.z);
    run(s, 0.3);
    expect(Math.hypot(s.puckV.x, s.puckV.z)).toBeLessThan(v0);
  });

  it("bounces off the boards and never leaves the ice", () => {
    const s = newDrill();
    s.blade = { x: -0.4, z: 0.75 };
    s.puck = { x: 0.3, z: 0.6 };
    s.puckV = { x: 3, z: 0 };
    const bumps = run(s, 0.3);
    expect(bumps.has("board")).toBe(true);
    expect(Math.abs(s.puck.x)).toBeLessThanOrEqual(RINK.width / 2 - PUCK_R + 1e-9);
  });

  it("a clean weave then a goal records a best time", () => {
    const s = newDrill();
    s.blade = { x: -0.4, z: 0.75 };
    // Walk the puck down the ice, alternating sides at each cone, then into the net.
    const path = [{ x: 0.1, z: RINK.startZ + 0.02 }, ...CONES.map((c, i) => ({ x: i % 2 === 0 ? 0.11 : -0.11, z: c.z - 0.001 })), { x: 0, z: RINK.goalZ - 0.05 }];
    s.puck = { ...path[0] };
    // Steer the puck along the path with its own velocity (the blade stays out of the way).
    for (const p of path.slice(1)) {
      for (let f = 0; f < 600 && s.phase !== "goal" && Math.hypot(p.x - s.puck.x, p.z - s.puck.z) > 0.01; f++) {
        const dx = p.x - s.puck.x;
        const dz = p.z - s.puck.z;
        const d = Math.hypot(dx, dz);
        s.puckV = { x: (dx / d) * 0.8, z: (dz / d) * 0.8 };
        step(s, 1 / 60);
      }
    }
    expect(s.cones).toEqual(CONES.map(() => "ok"));
    expect(s.phase).toBe("goal");
    expect(s.last?.clean).toBe(CONES.length);
    expect(s.best).not.toBeNull();
    // The puck comes back for the next run.
    run(s, 2);
    expect(s.phase).toBe("ready");
  });

  it("passing two cones on the same side is a miss", () => {
    const s = newDrill();
    s.blade = { x: -0.4, z: 0.75 };
    s.puck = { x: 0.15, z: RINK.startZ + 0.01 };
    s.puckV = { x: 0, z: -1.2 };
    run(s, 0.4);
    expect(s.cones[0]).toBe("ok");
    expect(s.cones[1]).toBe("miss");
  });
});
