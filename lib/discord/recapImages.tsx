// Images for the morning game night recap, drawn with Satori (next/og) like the ECL preview:
// a night card (every game as goals for vs against, three stars, tonight vs the games before)
// and a players chart (points split into goals and assists, shots, hits, +/-, the goalie's saves).
// Satori takes flexbox and inline styles only, and every element with several children needs display: flex.
import { C, Eyebrow, W, frame, png } from "@/lib/discord/previewImages";
import { CLUB_NAME } from "@/lib/config";
import type { GameNight } from "@/lib/stats/nights";
import type { GameLite, PlayerLine } from "@/lib/stats/types";

const ASSIST = "#2a6f9e";
const INNER = W - 112;

export type RecapChartFacts = {
  label: string;
  wins: number;
  losses: number;
  otLosses: number;
  goalsFor: number;
  goalsAgainst: number;
  /** Oldest first. */
  games: { opponent: string; gf: number; ga: number; ot: boolean; win: boolean; tag: string | null }[];
  skaters: { name: string; goals: number; assists: number; shots: number; hits: number; plusMinus: number }[];
  goalie: { name: string; saves: number; shots: number } | null;
  /** Per game, tonight against the games before it. Null when there are too few earlier games. */
  compare: { before: number; rows: { label: string; tonight: number; usual: number; fmt: "one" | "pct"; higherIsBetter: boolean }[] } | null;
};

export function recapChartFacts(night: GameNight, games: GameLite[], lines: PlayerLine[], ourClubId: number, minBefore = 5): RecapChartFacts {
  const ids = new Set(night.games.map((g) => g.matchId));
  const ours = lines.filter((l) => ids.has(l.matchId) && l.clubId === ourClubId);
  const skaters = new Map<string, RecapChartFacts["skaters"][number]>();
  const goalies = new Map<string, { name: string; saves: number; shots: number }>();
  for (const l of ours) {
    if (l.position === "goalie") {
      const g = goalies.get(l.eaPlayerId) ?? { name: l.playerName, saves: 0, shots: 0 };
      g.saves += l.glSaves;
      g.shots += l.glShots;
      goalies.set(l.eaPlayerId, g);
      continue;
    }
    const s = skaters.get(l.eaPlayerId) ?? { name: l.playerName, goals: 0, assists: 0, shots: 0, hits: 0, plusMinus: 0 };
    s.goals += l.goals;
    s.assists += l.assists;
    s.shots += l.shots;
    s.hits += l.hits;
    s.plusMinus += l.plusMinus;
    s.name = l.playerName;
    skaters.set(l.eaPlayerId, s);
  }

  const first = night.games.at(-1)!.playedAt;
  const before = games.filter((g) => !ids.has(g.matchId) && g.playedAt < first);
  const per = (list: GameLite[], v: (g: GameLite) => number) => (list.length ? list.reduce((s, g) => s + v(g), 0) / list.length : 0);
  const tonight = night.games;
  const compare =
    before.length >= minBefore
      ? {
          before: before.length,
          rows: [
            { label: "Win %", tonight: per(tonight, (g) => +(g.outcome === "W")), usual: per(before, (g) => +(g.outcome === "W")), fmt: "pct" as const, higherIsBetter: true },
            { label: "Goals for", tonight: per(tonight, (g) => g.goalsFor), usual: per(before, (g) => g.goalsFor), fmt: "one" as const, higherIsBetter: true },
            { label: "Goals against", tonight: per(tonight, (g) => g.goalsAgainst), usual: per(before, (g) => g.goalsAgainst), fmt: "one" as const, higherIsBetter: false },
          ],
        }
      : null;

  return {
    label: night.label,
    wins: night.wins,
    losses: night.losses,
    otLosses: night.otLosses,
    goalsFor: night.goalsFor,
    goalsAgainst: night.goalsAgainst,
    games: [...tonight].reverse().map((g) => ({
      opponent: g.opponentName ?? `Club ${g.opponentClubId}`,
      gf: g.goalsFor,
      ga: g.goalsAgainst,
      ot: g.overtime,
      win: g.outcome === "W",
      tag: g.matchType === "gameType10" ? "PLAYOFFS" : g.dnf === "opponent_quit" ? "THEY QUIT" : null,
    })),
    skaters: [...skaters.values()]
      .sort((a, b) => b.goals + b.assists - (a.goals + a.assists) || b.goals - a.goals || b.plusMinus - a.plusMinus)
      .slice(0, 8),
    goalie: [...goalies.values()].sort((a, b) => b.shots - a.shots)[0] ?? null,
    compare,
  };
}

const resultColor = (g: { win: boolean; ot: boolean }) => (g.win ? C.win : g.ot ? C.otl : C.loss);
const resultText = (g: { win: boolean; ot: boolean }) => (g.win ? (g.ot ? "OTW" : "W") : g.ot ? "OTL" : "L");
const fmtVal = (v: number, fmt: "one" | "pct") => (fmt === "pct" ? `${Math.round(v * 100)}%` : v.toFixed(1));
const signed = (n: number) => (n > 0 ? `+${n}` : String(n));

const Panel = ({ children, mt = 24 }: { children: React.ReactNode; mt?: number }) => (
  <div style={{ display: "flex", flexDirection: "column", marginTop: mt, padding: "22px 28px", borderRadius: 20, background: C.panel }}>{children}</div>
);

/** The night at a glance: record, every game, three stars, and tonight against the games before. */
export async function nightCardImage(f: RecapChartFacts): Promise<Buffer | null> {
  if (!f.games.length) return null;
  const rowH = 50;
  const stars = [...f.skaters].slice(0, 3);
  const header = 150;
  const gamesH = 70 + f.games.length * rowH;
  const starsH = stars.length ? 190 : 0;
  const compareH = f.compare ? 90 + f.compare.rows.length * 46 : 0;
  const height = 88 + header + 24 + gamesH + starsH + compareH + 30;
  const maxGoals = Math.max(1, ...f.games.flatMap((g) => [g.gf, g.ga]));
  const barW = 230;
  const record = `${f.wins}-${f.losses}${f.otLosses ? `-${f.otLosses}` : ""}`;
  const diff = f.goalsFor - f.goalsAgainst;

  return png(
    frame(
      height,
      <div style={{ display: "flex", flexDirection: "column" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", height: header }}>
          <div style={{ display: "flex", flexDirection: "column" }}>
            <Eyebrow>{`Game night · ${f.label}`}</Eyebrow>
            <div style={{ display: "flex", alignItems: "flex-end", marginTop: 6 }}>
              <div style={{ display: "flex", fontSize: 96, fontWeight: 900, lineHeight: 1 }}>{record}</div>
              <div style={{ display: "flex", fontSize: 26, color: C.muted, marginLeft: 18, marginBottom: 12 }}>
                {`${f.otLosses ? "W-L-OTL" : "W-L"} · ${f.games.length} games`}
              </div>
            </div>
          </div>
          <div style={{ display: "flex" }}>
            {[
              ["GF", String(f.goalsFor), C.us],
              ["GA", String(f.goalsAgainst), C.them],
              ["DIFF", signed(diff), diff > 0 ? C.win : diff < 0 ? C.loss : C.muted],
            ].map(([k, v, color]) => (
              <div key={k} style={{ display: "flex", flexDirection: "column", alignItems: "center", marginLeft: 36 }}>
                <div style={{ display: "flex", fontSize: 60, fontWeight: 900, color: C.text }}>{v}</div>
                <div style={{ display: "flex", width: 56, height: 5, borderRadius: 3, background: color, marginTop: 2 }} />
                <div style={{ display: "flex", fontSize: 18, fontWeight: 700, letterSpacing: 3, color: C.muted, marginTop: 8 }}>{k}</div>
              </div>
            ))}
          </div>
        </div>

        {/* Every game, first to last: goals for to the left, goals against to the right */}
        <Panel>
          <div style={{ display: "flex", justifyContent: "space-between" }}>
            <Eyebrow>Game by game · first to last</Eyebrow>
            <div style={{ display: "flex", fontSize: 20, color: C.muted }}>
              <div style={{ display: "flex", color: C.us, fontWeight: 700 }}>goals for</div>
              <div style={{ display: "flex", margin: "0 10px" }}>·</div>
              <div style={{ display: "flex", color: C.them, fontWeight: 700 }}>goals against</div>
            </div>
          </div>
          {f.games.map((g, i) => (
            <div key={i} style={{ display: "flex", alignItems: "center", height: rowH }}>
              <div style={{ display: "flex", width: 44, fontSize: 20, color: C.muted }}>{`G${i + 1}`}</div>
              <div
                style={{
                  display: "flex",
                  width: 64,
                  height: 32,
                  borderRadius: 8,
                  alignItems: "center",
                  justifyContent: "center",
                  background: resultColor(g),
                  color: "#0b1220",
                  fontSize: 18,
                  fontWeight: 900,
                }}
              >
                {resultText(g)}
              </div>
              <div style={{ display: "flex", flexDirection: "column", width: 300, marginLeft: 18 }}>
                <div style={{ display: "flex", fontSize: 24, fontWeight: 700, overflow: "hidden", whiteSpace: "nowrap" }}>{g.opponent}</div>
                {g.tag ? <div style={{ display: "flex", fontSize: 13, fontWeight: 700, letterSpacing: 2, color: C.otl }}>{g.tag}</div> : null}
              </div>
              <div style={{ display: "flex", width: barW, justifyContent: "flex-end" }}>
                <div style={{ display: "flex", width: Math.max(4, (g.gf / maxGoals) * barW), height: 22, borderRadius: 4, background: C.us, opacity: g.win ? 1 : 0.45 }} />
              </div>
              <div style={{ display: "flex", width: 120, justifyContent: "center", fontSize: 28, fontWeight: 900 }}>
                {`${g.gf} - ${g.ga}${g.ot ? " OT" : ""}`}
              </div>
              <div style={{ display: "flex", width: barW }}>
                <div style={{ display: "flex", width: Math.max(4, (g.ga / maxGoals) * barW), height: 22, borderRadius: 4, background: C.them, opacity: g.win ? 0.45 : 1 }} />
              </div>
            </div>
          ))}
        </Panel>

        {stars.length ? (
          <div style={{ display: "flex", flexDirection: "column", marginTop: 26 }}>
            <Eyebrow color={C.us}>Three stars</Eyebrow>
            <div style={{ display: "flex", marginTop: 12 }}>
              {stars.map((s, i) => (
                <div
                  key={s.name}
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    width: (INNER - 32) / 3,
                    marginRight: i < 2 ? 16 : 0,
                    padding: "16px 22px",
                    borderRadius: 16,
                    background: "rgba(92,200,255,0.10)",
                    borderLeft: `6px solid ${C.us}`,
                  }}
                >
                  <div style={{ display: "flex", fontSize: 18, fontWeight: 700, letterSpacing: 3, color: C.muted }}>{["1ST STAR", "2ND STAR", "3RD STAR"][i]}</div>
                  <div style={{ display: "flex", fontSize: 28, fontWeight: 700, marginTop: 4 }}>{s.name}</div>
                  <div style={{ display: "flex", fontSize: 34, fontWeight: 900, color: C.us, marginTop: 2 }}>{`${s.goals}G ${s.assists}A`}</div>
                </div>
              ))}
            </div>
          </div>
        ) : null}

        {f.compare ? (
          <Panel mt={26}>
            <div style={{ display: "flex", justifyContent: "space-between" }}>
              <Eyebrow>Per game · tonight vs before</Eyebrow>
              <div style={{ display: "flex", fontSize: 20, color: C.muted }}>{`compared with the ${f.compare.before} earlier games this season`}</div>
            </div>
            {f.compare.rows.map((r) => {
              const max = Math.max(r.tonight, r.usual, r.fmt === "pct" ? 1 : 0.1);
              const good = r.higherIsBetter ? r.tonight >= r.usual : r.tonight <= r.usual;
              const bar = (v: number, color: string, label: string, bold: boolean) => (
                <div style={{ display: "flex", alignItems: "center", height: 20 }}>
                  <div style={{ display: "flex", width: 110, fontSize: 16, color: C.muted }}>{label}</div>
                  <div style={{ display: "flex", width: Math.max(4, (v / max) * 520), height: 14, borderRadius: 4, background: color }} />
                  <div style={{ display: "flex", marginLeft: 12, fontSize: 18, fontWeight: bold ? 900 : 400, color: bold ? C.text : C.muted }}>{fmtVal(v, r.fmt)}</div>
                </div>
              );
              return (
                <div key={r.label} style={{ display: "flex", alignItems: "center", height: 46, marginTop: 4 }}>
                  <div style={{ display: "flex", width: 200, fontSize: 22, fontWeight: 700 }}>{r.label}</div>
                  <div style={{ display: "flex", flexDirection: "column", flexGrow: 1 }}>
                    {bar(r.tonight, C.us, "tonight", true)}
                    {bar(r.usual, C.faint, "before", false)}
                  </div>
                  <div style={{ display: "flex", width: 110, justifyContent: "flex-end", fontSize: 18, fontWeight: 700, color: good ? C.win : C.loss }}>
                    {good ? "BETTER" : "WORSE"}
                  </div>
                </div>
              );
            })}
          </Panel>
        ) : null}
      </div>,
    ),
    height,
  );
}

/** Who did what: points per skater split into goals and assists, with shots, hits and +/-, and the goalie's saves. */
export async function playersImage(f: RecapChartFacts): Promise<Buffer | null> {
  if (!f.skaters.length) return null;
  const rowH = 54;
  const goalieH = f.goalie && f.goalie.shots ? 130 : 0;
  const height = 88 + 90 + 50 + f.skaters.length * rowH + goalieH + 40;
  const maxPts = Math.max(1, ...f.skaters.map((s) => s.goals + s.assists));
  const barW = 330;
  const unit = barW / maxPts;
  const col = (text: string, bold = false, color: string = C.text) => (
    <div style={{ display: "flex", width: 90, justifyContent: "flex-end", fontSize: 24, fontWeight: bold ? 900 : 400, color }}>{text}</div>
  );

  return png(
    frame(
      height,
      <div style={{ display: "flex", flexDirection: "column" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", height: 90 }}>
          <div style={{ display: "flex", flexDirection: "column" }}>
            <Eyebrow>{`Who did what · ${f.label}`}</Eyebrow>
            <div style={{ display: "flex", fontSize: 40, fontWeight: 900, marginTop: 4 }}>{`${CLUB_NAME} skaters`}</div>
          </div>
          <div style={{ display: "flex", alignItems: "center", fontSize: 20, color: C.muted }}>
            <div style={{ display: "flex", width: 18, height: 18, borderRadius: 4, background: C.us, marginRight: 8 }} />
            goals
            <div style={{ display: "flex", width: 18, height: 18, borderRadius: 4, background: ASSIST, margin: "0 8px 0 22px" }} />
            assists
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", height: 50, marginTop: 10, borderBottom: `1px solid ${C.faint}` }}>
          <div style={{ display: "flex", width: 260, fontSize: 18, letterSpacing: 3, color: C.muted }}>PLAYER</div>
          <div style={{ display: "flex", width: barW + 170, fontSize: 18, letterSpacing: 3, color: C.muted }}>POINTS</div>
          {["SHOTS", "HITS", "+/-"].map((h) => (
            <div key={h} style={{ display: "flex", width: 90, justifyContent: "flex-end", fontSize: 18, letterSpacing: 3, color: C.muted }}>{h}</div>
          ))}
        </div>
        {f.skaters.map((s) => {
          const pts = s.goals + s.assists;
          return (
            <div key={s.name} style={{ display: "flex", alignItems: "center", height: rowH, borderBottom: `1px solid rgba(42,58,85,0.5)` }}>
              <div style={{ display: "flex", width: 260, fontSize: 24, fontWeight: 700, overflow: "hidden", whiteSpace: "nowrap" }}>{s.name}</div>
              <div style={{ display: "flex", width: barW + 170, alignItems: "center" }}>
                {s.goals ? <div style={{ display: "flex", width: s.goals * unit - 2, height: 24, borderRadius: s.assists ? "4px 0 0 4px" : 4, background: C.us }} /> : null}
                {s.goals && s.assists ? <div style={{ display: "flex", width: 2 }} /> : null}
                {s.assists ? (
                  <div style={{ display: "flex", width: s.assists * unit - 2, height: 24, borderRadius: s.goals ? "0 4px 4px 0" : 4, background: ASSIST }} />
                ) : null}
                <div style={{ display: "flex", flexShrink: 0, whiteSpace: "nowrap", marginLeft: 12, fontSize: 22, fontWeight: pts ? 900 : 400, color: pts ? C.text : C.muted }}>
                  {pts ? `${pts} PTS` : "0"}
                </div>
                {pts ? <div style={{ display: "flex", flexShrink: 0, whiteSpace: "nowrap", marginLeft: 8, fontSize: 18, color: C.muted }}>{`${s.goals}G ${s.assists}A`}</div> : null}
              </div>
              {col(String(s.shots))}
              {col(String(s.hits))}
              {col(signed(s.plusMinus), true, s.plusMinus > 0 ? C.win : s.plusMinus < 0 ? C.loss : C.muted)}
            </div>
          );
        })}

        {f.goalie && f.goalie.shots ? (
          <Panel mt={26}>
            <div style={{ display: "flex", alignItems: "center" }}>
              <div style={{ display: "flex", flexDirection: "column", width: 300 }}>
                <Eyebrow>In net</Eyebrow>
                <div style={{ display: "flex", fontSize: 28, fontWeight: 700, marginTop: 4 }}>{f.goalie.name}</div>
              </div>
              <div style={{ display: "flex", flexDirection: "column", flexGrow: 1 }}>
                <div style={{ display: "flex", height: 26 }}>
                  <div style={{ display: "flex", width: (f.goalie.saves / f.goalie.shots) * 560 - 2, height: 26, borderRadius: "4px 0 0 4px", background: C.us }} />
                  <div style={{ display: "flex", width: 2 }} />
                  <div style={{ display: "flex", width: Math.max(4, ((f.goalie.shots - f.goalie.saves) / f.goalie.shots) * 560), height: 26, borderRadius: "0 4px 4px 0", background: C.loss }} />
                </div>
                <div style={{ display: "flex", fontSize: 18, color: C.muted, marginTop: 6 }}>
                  {`${f.goalie.saves} saves · ${f.goalie.shots - f.goalie.saves} goals against · ${f.goalie.shots} shots`}
                </div>
              </div>
              <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", width: 150 }}>
                <div style={{ display: "flex", fontSize: 44, fontWeight: 900 }}>{(f.goalie.saves / f.goalie.shots).toFixed(3).replace(/^0/, "")}</div>
                <div style={{ display: "flex", fontSize: 16, letterSpacing: 3, color: C.muted }}>SAVE %</div>
              </div>
            </div>
          </Panel>
        ) : null}
      </div>,
    ),
    height,
  );
}

/** Both images, skipping any that fail to draw: the text post goes out regardless. */
export async function recapImages(f: RecapChartFacts): Promise<{ name: string; data: Buffer }[]> {
  const out: { name: string; data: Buffer }[] = [];
  for (const [name, make] of [
    ["night.png", nightCardImage],
    ["players.png", playersImage],
  ] as const) {
    try {
      const data = await make(f);
      if (data) out.push({ name, data });
    } catch (e) {
      console.log(`recap: ${name} failed (${e instanceof Error ? e.message : e})`);
    }
  }
  return out;
}
