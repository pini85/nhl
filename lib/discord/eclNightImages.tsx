// Images for the ECL matchday post the morning after an ECL night, drawn with Satori (next/og):
// the group table with last night's points lit up and places moved, and the points race over the matchdays.
// Satori takes flexbox and inline styles only, and every element with several children needs display: flex.
import { C, Eyebrow, W, frame, ordinal, png } from "@/lib/discord/previewImages";
import { eclGamesOfNight, liveTable } from "@/lib/discord/eclNight";
import { CLUB_NAME } from "@/lib/config";
import { outcomeKey, type EclView } from "@/lib/ecl/model";
import type { EclData } from "@/lib/ecl/sportsgamer";
import type { GameNight } from "@/lib/stats/nights";

const TZ = "Europe/Amsterdam";
const dayFmt = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });
const shortDay = (day: string) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric" }).format(new Date(`${day}T12:00:00Z`));
const INNER = W - 112;

export type EclChartFacts = {
  label: string;
  opponents: { id: number; name: string }[];
  games: { opponent: string; gameNo: number; of: number; gf: number; ga: number; ot: boolean; win: boolean; points: number }[];
  points: number;
  playoffTeams: number;
  /** The table now, with each team's points and place before last night. */
  rows: { id: number; name: string; points: number; before: number; pos: number; prevPos: number; me: boolean; opp: boolean }[];
  /** Points after each matchday, from 0 before the first. Null before there are two matchdays to draw. */
  race: { days: string[]; lastNight: number; teams: { id: number; name: string; me: boolean; opp: boolean; points: number[] }[] } | null;
};

type Counted = { day: string; a: number; b: number; pointsA: number; pointsB: number };

/** Group games that count in the table: sportsgamer's results, plus our EA games it doesn't have yet. */
function countedGames(view: EclView, data: EclData): Counted[] {
  const ids = new Set(view.group.teams.map((t) => t.team.id));
  const pts = { wins: view.league.points.win, otWins: view.league.points.otWin, otLosses: view.league.points.otLoss, losses: view.league.points.loss };
  const theirs = { wins: "losses", otWins: "otLosses", otLosses: "otWins", losses: "wins" } as const;
  const out: Counted[] = [];
  for (const m of data.matchups) {
    const r = m.result;
    if (!r?.hasStats || !ids.has(m.home.id) || !ids.has(m.away.id) || r.goalsHome === r.goalsAway) continue;
    const k = outcomeKey({ outcome: r.goalsHome > r.goalsAway ? "W" : "L", overtime: r.overtime });
    out.push({ day: dayFmt.format(new Date(m.date)), a: m.home.id, b: m.away.id, pointsA: pts[k], pointsB: pts[theirs[k]] });
  }
  for (const f of view.fixtures) {
    for (const s of f.slots) {
      if (!s.game || s.matchup.result?.hasStats) continue;
      const k = outcomeKey(s.game);
      out.push({ day: dayFmt.format(s.game.playedAt), a: view.us.id, b: f.opponent.id, pointsA: pts[k], pointsB: pts[theirs[k]] });
    }
  }
  return out;
}

export function eclChartFacts(view: EclView, data: EclData, night: GameNight): EclChartFacts | null {
  const fixtures = eclGamesOfNight(view, night);
  if (!fixtures.length) return null;
  const pts = { wins: view.league.points.win, otWins: view.league.points.otWin, otLosses: view.league.points.otLoss, losses: view.league.points.loss };
  const table = liveTable(view);
  const counted = countedGames(view, data);
  const nightDays = new Set(night.games.map((g) => dayFmt.format(g.playedAt)));

  const gained = new Map<number, number>();
  for (const g of counted.filter((c) => nightDays.has(c.day))) {
    gained.set(g.a, (gained.get(g.a) ?? 0) + g.pointsA);
    gained.set(g.b, (gained.get(g.b) ?? 0) + g.pointsB);
  }
  const before = table.map((r, i) => ({ id: r.id, points: r.points - (gained.get(r.id) ?? 0), i }));
  before.sort((x, y) => y.points - x.points || x.i - y.i);
  const prevPos = new Map(before.map((r, i) => [r.id, i + 1]));
  const opps = new Set(fixtures.map((f) => f.fixture.opponent.id));

  const games = fixtures.flatMap((f) =>
    f.games.map(({ game: g, gameNo }) => ({
      opponent: f.fixture.opponent.name,
      gameNo,
      of: f.fixture.slots.length,
      gf: g.goalsFor,
      ga: g.goalsAgainst,
      ot: g.overtime,
      win: g.outcome === "W",
      points: pts[outcomeKey(g)],
    })),
  );

  // The race: points after each matchday. Anything the results don't explain (forfeits, penalties) sits at the start.
  const days = [...new Set(counted.map((c) => c.day))].sort();
  let race: EclChartFacts["race"] = null;
  if (days.length >= 2) {
    const teams = table.map((r) => {
      let sum = 0;
      const series = days.map((d) => {
        for (const c of counted) if (c.day === d) sum += c.a === r.id ? c.pointsA : c.b === r.id ? c.pointsB : 0;
        return sum;
      });
      const offset = r.points - sum;
      return { id: r.id, name: r.name, me: r.me, opp: opps.has(r.id), points: [offset, ...series.map((p) => p + offset)] };
    });
    const last = Math.max(...days.map((d, i) => (nightDays.has(d) ? i : -1)));
    race = { days: days.map(shortDay), lastNight: last + 1, teams };
  }

  return {
    label: night.label,
    opponents: fixtures.map((f) => ({ id: f.fixture.opponent.id, name: f.fixture.opponent.name })),
    games,
    points: games.reduce((s, g) => s + g.points, 0),
    playoffTeams: view.league.playoffTeams,
    rows: table.map((r, i) => ({ ...r, before: r.points - (gained.get(r.id) ?? 0), pos: i + 1, prevPos: prevPos.get(r.id) ?? i + 1, opp: opps.has(r.id) })),
    race,
  };
}

const resultColor = (g: { win: boolean; ot: boolean }) => (g.win ? C.win : g.ot ? C.otl : C.loss);

/** A small up/down triangle and the places moved; a dash when unchanged. */
function Move({ from, to }: { from: number; to: number }) {
  const d = from - to;
  if (!d) return <div style={{ display: "flex", width: 56, fontSize: 20, color: C.muted }}>–</div>;
  const up = d > 0;
  const color = up ? C.win : C.loss;
  return (
    <div style={{ display: "flex", width: 56, alignItems: "center" }}>
      <svg width="14" height="12" viewBox="0 0 14 12">
        <polygon points={up ? "7,0 14,12 0,12" : "0,0 14,0 7,12"} fill={color} />
      </svg>
      <div style={{ display: "flex", marginLeft: 6, fontSize: 20, fontWeight: 700, color }}>{String(Math.abs(d))}</div>
    </div>
  );
}

/** Last night's results and the table: each team's points with last night's gain lit up, and places moved. */
export async function eclTableImage(f: EclChartFacts): Promise<Buffer | null> {
  if (!f.rows.length) return null;
  const rowH = 50;
  const header = 230;
  const line = f.playoffTeams && f.playoffTeams < f.rows.length ? 26 : 0;
  const height = 88 + header + 60 + f.rows.length * rowH + line + 40;
  const max = Math.max(1, ...f.rows.map((r) => r.points));
  const barW = 400;
  const me = f.rows.find((r) => r.me);

  return png(
    frame(
      height,
      <div style={{ display: "flex", flexDirection: "column" }}>
        <div style={{ display: "flex", justifyContent: "space-between", height: header }}>
          <div style={{ display: "flex", flexDirection: "column" }}>
            <Eyebrow>{`ECL matchday · ${f.label}`}</Eyebrow>
            <div style={{ display: "flex", fontSize: 36, fontWeight: 900, marginTop: 6 }}>{`${CLUB_NAME} vs ${f.opponents.map((o) => o.name).join(" & ")}`}</div>
            <div style={{ display: "flex", marginTop: 20 }}>
              {f.games.map((g, i) => (
                <div
                  key={i}
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    width: 168,
                    marginRight: 14,
                    padding: "12px 16px",
                    borderRadius: 14,
                    background: C.panel,
                    borderTop: `6px solid ${resultColor(g)}`,
                  }}
                >
                  <div style={{ display: "flex", fontSize: 16, letterSpacing: 2, color: C.muted }}>{`GAME ${g.gameNo}/${g.of}`}</div>
                  <div style={{ display: "flex", fontSize: 34, fontWeight: 900 }}>{`${g.gf}-${g.ga}${g.ot ? " OT" : ""}`}</div>
                  <div style={{ display: "flex", fontSize: 18, fontWeight: 700, color: resultColor(g) }}>{`${g.win ? (g.ot ? "OT win" : "Win") : g.ot ? "OT loss" : "Loss"} · +${g.points} pts`}</div>
                </div>
              ))}
            </div>
          </div>
          <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", justifyContent: "center" }}>
            <div style={{ display: "flex", fontSize: 96, fontWeight: 900, lineHeight: 1, color: C.us }}>{`+${f.points}`}</div>
            <div style={{ display: "flex", fontSize: 20, fontWeight: 700, letterSpacing: 4, color: C.muted }}>POINTS</div>
            {me ? (
              <div style={{ display: "flex", fontSize: 24, marginTop: 14, color: C.text }}>
                {me.prevPos === me.pos ? `Still ${ordinal(me.pos)}` : `${ordinal(me.prevPos)} → ${ordinal(me.pos)}`}
              </div>
            ) : null}
          </div>
        </div>

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", height: 60 }}>
          <Eyebrow>Group table · live</Eyebrow>
          <div style={{ display: "flex", alignItems: "center", fontSize: 18, color: C.muted }}>
            <div style={{ display: "flex", width: 18, height: 14, borderRadius: 3, background: C.muted, opacity: 0.45, marginRight: 8 }} />
            before
            <div style={{ display: "flex", width: 18, height: 14, borderRadius: 3, background: C.text, margin: "0 8px 0 20px" }} />
            gained last night
          </div>
        </div>
        {f.rows.map((r) => {
          const hl = r.me || r.opp;
          const color = r.me ? C.us : r.opp ? C.them : C.muted;
          const gain = r.points - r.before;
          return (
            <div key={r.id} style={{ display: "flex", flexDirection: "column" }}>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  height: rowH - 6,
                  marginBottom: 6,
                  padding: "0 16px",
                  borderRadius: 12,
                  background: r.me ? "rgba(92,200,255,0.12)" : r.opp ? "rgba(255,138,61,0.12)" : "transparent",
                }}
              >
                <div style={{ display: "flex", width: 44, fontSize: 22, fontWeight: 700, color: hl ? color : C.muted }}>{String(r.pos)}</div>
                <Move from={r.prevPos} to={r.pos} />
                <div style={{ display: "flex", width: 340, flexShrink: 0, fontSize: 22, fontWeight: hl ? 900 : 400, color: hl ? C.text : "#b8c6dc" }}>{r.name}</div>
                <div style={{ display: "flex", width: 50, justifyContent: "flex-end", marginRight: 16, fontSize: 24, fontWeight: 900, color: hl ? color : C.text }}>
                  {String(r.points)}
                </div>
                <div style={{ display: "flex", alignItems: "center", width: barW + 90 }}>
                  {r.before > 0 ? (
                    <div style={{ display: "flex", width: (r.before / max) * barW - (gain ? 2 : 0), height: 18, borderRadius: gain ? "4px 0 0 4px" : 4, background: color, opacity: 0.4 }} />
                  ) : null}
                  {r.before > 0 && gain ? <div style={{ display: "flex", width: 2 }} /> : null}
                  {gain ? (
                    <div style={{ display: "flex", width: (gain / max) * barW, height: 18, borderRadius: r.before > 0 ? "0 4px 4px 0" : 4, background: hl ? color : C.text }} />
                  ) : null}
                  {gain ? <div style={{ display: "flex", marginLeft: 10, fontSize: 18, fontWeight: 700, color: C.text }}>{`+${gain}`}</div> : null}
                </div>
              </div>
              {r.pos === f.playoffTeams && r.pos < f.rows.length ? (
                <div style={{ display: "flex", alignItems: "center", height: 20, marginBottom: 6 }}>
                  <div style={{ display: "flex", flexGrow: 1, borderTop: `2px dashed ${C.win}`, opacity: 0.6 }} />
                  <div style={{ display: "flex", fontSize: 14, fontWeight: 700, color: C.win, margin: "0 12px", letterSpacing: 3 }}>PLAYOFF LINE</div>
                  <div style={{ display: "flex", flexGrow: 1, borderTop: `2px dashed ${C.win}`, opacity: 0.6 }} />
                </div>
              ) : null}
            </div>
          );
        })}
      </div>,
    ),
    height,
  );
}

/** The points race: every team's points after each matchday, us and last night's opponent drawn on top. */
export async function eclRaceImage(f: EclChartFacts): Promise<Buffer | null> {
  const race = f.race;
  if (!race) return null;
  const height = 640;
  const plotW = INNER - 260;
  const plotH = 380;
  const padL = 50;
  const steps = race.days.length; // points has steps + 1 entries
  const maxPts = Math.max(3, ...race.teams.flatMap((t) => t.points));
  const yMax = Math.ceil(maxPts / 3) * 3;
  const x = (i: number) => padL + (i / steps) * (plotW - padL);
  const y = (p: number) => plotH - (p / yMax) * plotH;
  const path = (pts: number[]) => pts.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p).toFixed(1)}`).join(" ");
  // The playoff line: the last playoff spot's points after each matchday.
  const cut = f.playoffTeams && f.playoffTeams < race.teams.length
    ? race.teams[0].points.map((_, i) => [...race.teams.map((t) => t.points[i])].sort((a, b) => b - a)[f.playoffTeams - 1])
    : null;
  const others = race.teams.filter((t) => !t.me && !t.opp);
  const lit = [...race.teams.filter((t) => t.opp), ...race.teams.filter((t) => t.me)];
  const ticks = Array.from({ length: yMax / 3 + 1 }, (_, i) => i * 3);

  // End labels, nudged apart so they don't overlap.
  const labels = lit.map((t) => ({ t, y: y(t.points.at(-1)!) })).sort((a, b) => a.y - b.y);
  for (let i = 1; i < labels.length; i++) if (labels[i].y - labels[i - 1].y < 30) labels[i].y = labels[i - 1].y + 30;

  return png(
    frame(
      height,
      <div style={{ display: "flex", flexDirection: "column" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", height: 80 }}>
          <div style={{ display: "flex", flexDirection: "column" }}>
            <Eyebrow>{`ECL points race · after ${f.label}`}</Eyebrow>
            <div style={{ display: "flex", fontSize: 34, fontWeight: 900, marginTop: 4 }}>Points after each matchday</div>
          </div>
          <div style={{ display: "flex", alignItems: "center", fontSize: 18, color: C.muted }}>
            <div style={{ display: "flex", width: 26, borderTop: `3px dashed ${C.win}`, marginRight: 8 }} />
            {`${ordinal(f.playoffTeams)} place (playoff line)`}
            <div style={{ display: "flex", width: 26, height: 3, background: "#3a4a66", margin: "0 8px 0 20px" }} />
            other teams
          </div>
        </div>
        <div style={{ display: "flex", position: "relative", marginTop: 30, width: INNER, height: plotH + 50 }}>
          <svg width={plotW} height={plotH + 10} viewBox={`0 -5 ${plotW} ${plotH + 10}`} style={{ position: "absolute", left: 0, top: 0 }}>
            {ticks.map((t) => (
              <line key={t} x1={padL} x2={plotW} y1={y(t)} y2={y(t)} stroke={C.faint} strokeWidth={1} />
            ))}
            <rect x={x(race.lastNight - 1)} y={0} width={x(race.lastNight) - x(race.lastNight - 1)} height={plotH} fill="rgba(92,200,255,0.07)" />
            {others.map((t) => (
              <path key={t.id} d={path(t.points)} fill="none" stroke="#3a4a66" strokeWidth={2} strokeLinejoin="round" />
            ))}
            {cut ? <path d={path(cut)} fill="none" stroke={C.win} strokeWidth={3} strokeDasharray="8 8" opacity={0.8} /> : null}
            {lit.map((t) => (
              <path key={t.id} d={path(t.points)} fill="none" stroke={t.me ? C.us : C.them} strokeWidth={t.me ? 5 : 4} strokeLinejoin="round" />
            ))}
            {lit.flatMap((t) =>
              t.points.map((p, i) => <circle key={`${t.id}-${i}`} cx={x(i)} cy={y(p)} r={6} fill={t.me ? C.us : C.them} stroke="#070b14" strokeWidth={2} />),
            )}
          </svg>
          {ticks.map((t) => (
            <div key={t} style={{ display: "flex", position: "absolute", left: 0, top: y(t) - 6, width: padL - 14, justifyContent: "flex-end", fontSize: 16, color: C.muted }}>
              {String(t)}
            </div>
          ))}
          {["Start", ...race.days].map((d, i) => (
            <div
              key={d}
              style={{
                display: "flex",
                position: "absolute",
                left: x(i) - 90,
                top: plotH + 18,
                width: 180,
                whiteSpace: "nowrap",
                justifyContent: "center",
                fontSize: 16,
                fontWeight: i === race.lastNight ? 900 : 400,
                color: i === race.lastNight ? C.text : C.muted,
              }}
            >
              {i === race.lastNight ? `${d} · last night` : d}
            </div>
          ))}
          {labels.map(({ t, y: ly }) => (
            <div key={t.id} style={{ display: "flex", position: "absolute", left: plotW + 16, top: ly - 8, width: 240, alignItems: "center" }}>
              <div style={{ display: "flex", width: 12, height: 12, borderRadius: 6, background: t.me ? C.us : C.them, marginRight: 8 }} />
              <div style={{ display: "flex", fontSize: 18, fontWeight: 700, color: C.text, overflow: "hidden", whiteSpace: "nowrap" }}>{`${t.name} · ${t.points.at(-1)}`}</div>
            </div>
          ))}
        </div>
      </div>,
    ),
    height,
  );
}

/** Both images, skipping any that fail to draw: the text post goes out regardless. */
export async function eclNightImages(f: EclChartFacts): Promise<{ name: string; data: Buffer }[]> {
  const out: { name: string; data: Buffer }[] = [];
  for (const [name, make] of [
    ["ecl-table.png", eclTableImage],
    ["ecl-race.png", eclRaceImage],
  ] as const) {
    try {
      const data = await make(f);
      if (data) out.push({ name, data });
    } catch (e) {
      console.log(`ecl-night: ${name} failed (${e instanceof Error ? e.message : e})`);
    }
  }
  return out;
}
