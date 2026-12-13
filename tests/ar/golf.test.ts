import { describe, expect, it } from "vitest";
import { BALL_R, dropBall, type Golf, hit, newGolf, nextHole, putterMax, shotLength, step, suggestClub, toPin } from "@/components/ar/golf";

const fly = (g: Golf, secs = 30) => {
  const ev = new Set<string>();
  for (let t = 0; t < secs && (g.phase === "flying" || g.phase === "rolling"); t += 1 / 60) step(g, 1 / 60).forEach((e) => ev.add(e));
  return ev;
};
const dist = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z);

describe("AR golf", () => {
  it("lays the first hole ahead of you, and picks the driver", () => {
    const g = newGolf(60, { x: 0, z: -1 });
    expect(g.cup.z).toBeCloseTo(-48);
    expect(g.cup.x).toBeCloseTo(0);
    expect(g.club).toBe("driver");
    expect(g.par).toBe(4);
  });

  it("a full driver carries about the course length, then bounces and rolls a little", () => {
    const g = newGolf(60, { x: 1, z: 0 });
    g.cup = { x: 500, y: 0, z: 500 }; // out of the way
    expect(hit(g, { x: 0, z: -1 }, 1)).toBe(true);
    let landed: number | null = null;
    for (let t = 0; t < 30 && g.phase !== "rest"; t += 1 / 60) {
      if (step(g, 1 / 60).includes("land") && landed === null) landed = dist(g.ball, { x: 0, z: 0 });
    }
    expect(landed).toBeGreaterThan(57);
    expect(landed).toBeLessThan(62);
    const total = dist(g.ball, { x: 0, z: 0 });
    expect(total).toBeGreaterThan(landed!);
    expect(total).toBeLessThan(landed! + 15);
    expect(g.ball.z).toBeLessThan(0);
    expect(Math.abs(g.ball.x)).toBeLessThan(1e-6);
    expect(g.phase).toBe("rest");
    expect(g.ball.y).toBeCloseTo(BALL_R);
    expect(g.strokes).toBe(1);
  });

  it("a putt rolls the aimed distance on the ground", () => {
    const g = newGolf(60, { x: 1, z: 0 });
    g.cup = { x: 500, y: 0, z: 500 };
    g.club = "putter";
    hit(g, { x: 1, z: 0 }, 0.5);
    expect(g.phase).toBe("rolling");
    fly(g);
    expect(g.ball.x).toBeCloseTo(shotLength(g, "putter", 0.5), 1);
  });

  it("a good putt drops, a rocket lips out", () => {
    const g = newGolf(25, { x: 1, z: 0 });
    g.ball = { x: g.cup.x - 3, y: BALL_R, z: 0 };
    g.club = "putter";
    hit(g, { x: 1, z: 0 }, 3.3 / putterMax(25));
    expect(fly(g).has("holed")).toBe(true);
    expect(g.phase).toBe("holed");
    expect(g.scores).toEqual([{ strokes: 1, par: g.par }]);

    const h = newGolf(25, { x: 1, z: 0 });
    h.ball = { x: h.cup.x - 0.5, y: BALL_R, z: 0 };
    h.club = "putter";
    h.vel = { x: 0, y: 0, z: 0 };
    hit(h, { x: 1, z: 0 }, 1);
    fly(h);
    expect(h.phase).toBe("rest"); // ran past at 6+ m/s
  });

  it("you can't hit while the ball is moving, and dropping costs a stroke", () => {
    const g = newGolf(60, { x: 0, z: -1 });
    hit(g, { x: 0, z: -1 }, 0.5);
    expect(hit(g, { x: 0, z: -1 }, 0.5)).toBe(false);
    fly(g);
    dropBall(g, { x: 2, z: 2 });
    expect(g.strokes).toBe(2);
    expect(g.ball).toEqual({ x: 2, y: BALL_R, z: 2 });
  });

  it("suggests clubs by distance to the pin", () => {
    const g = newGolf(60, { x: 1, z: 0 });
    g.ball = { ...g.cup, x: g.cup.x - 50 };
    expect(suggestClub(g)).toBe("driver");
    g.ball.x = g.cup.x - 25;
    expect(suggestClub(g)).toBe("iron");
    g.ball.x = g.cup.x - 12;
    expect(suggestClub(g)).toBe("wedge");
    g.ball.x = g.cup.x - 3;
    expect(suggestClub(g)).toBe("putter");
  });

  it("the next hole starts at the last cup", () => {
    const g = newGolf(60, { x: 0, z: -1 });
    g.ball = { x: g.cup.x - 1, y: BALL_R, z: g.cup.z };
    g.club = "putter";
    hit(g, { x: 1, z: 0 }, 1.2 / putterMax(60));
    fly(g);
    expect(g.phase).toBe("holed");
    const cup = { ...g.cup };
    nextHole(g, () => 0.5);
    expect(g.hole).toBe(2);
    expect(g.ball.x).toBeCloseTo(cup.x);
    expect(g.ball.z).toBeCloseTo(cup.z);
    expect(g.strokes).toBe(0);
    expect(toPin(g)).toBeGreaterThan(60 * 0.5);
  });
});
