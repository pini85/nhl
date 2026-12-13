// Images for the ECL game day preview, drawn with Satori (next/og) like the site's link cards:
// a matchup card (tale of the tape as mirrored bars, last-10 form, danger men) and the group table.
// Satori takes flexbox and inline styles only, and every element with several children needs display: flex.
// No emoji here: Satori fetches emoji images from a CDN, and the post shouldn't depend on it.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import type { EclPreviewFacts, Score } from "@/lib/discord/eclPreview";
import { CLUB_NAME } from "@/lib/config";

export const W = 1200;
export const C = {
  bg: "radial-gradient(120% 70% at 50% 0%, #12305a 0%, #070b14 70%)",
  text: "#e8f1ff",
  muted: "#7f95b5",
  faint: "#2a3a55",
  panel: "rgba(255,255,255,0.04)",
  us: "#5cc8ff",
  them: "#ff8a3d",
  win: "#3ddc84",
  otl: "#f5c542",
  loss: "#ff5c5c",
};

let assets: Promise<{ fonts: { name: string; data: Buffer; weight: 400 | 700 | 900; style: "normal" }[]; logo: string | null }> | undefined;
export function loadAssets() {
  assets ??= (async () => {
    const font = (file: string) => readFile(join(process.cwd(), "assets/fonts", file));
    const [regular, bold, black] = await Promise.all([font("Geist-Regular.ttf"), font("Geist-Bold.ttf"), font("Geist-Black.ttf")]);
    const logo = await readFile(join(process.cwd(), "public/brand/logo-og.jpg"))
      .then((b) => `data:image/jpeg;base64,${b.toString("base64")}`)
      .catch(() => null);
    return {
      fonts: [
        { name: "Geist", data: regular, weight: 400 as const, style: "normal" as const },
        { name: "Geist", data: bold, weight: 700 as const, style: "normal" as const },
        { name: "Geist", data: black, weight: 900 as const, style: "normal" as const },
      ],
      logo,
    };
  })();
  return assets;
}

export async function png(node: React.ReactElement, height: number): Promise<Buffer> {
  const { fonts } = await loadAssets();
  const res = new ImageResponse(node, { width: W, height, fonts });
  return Buffer.from(await res.arrayBuffer());
}

export const frame = (height: number, children: React.ReactNode) => (
  <div
    style={{
      width: W,
      height,
      display: "flex",
      flexDirection: "column",
      padding: "44px 56px",
      background: C.bg,
      backgroundColor: "#070b14",
      color: C.text,
      fontFamily: "Geist",
    }}
  >
    {children}
  </div>
);

export const Eyebrow = ({ children, color = C.muted }: { children: React.ReactNode; color?: string }) => (
  <div style={{ display: "flex", fontSize: 22, fontWeight: 700, letterSpacing: 4, color, textTransform: "uppercase" }}>{children}</div>
);

function Badge({ text, color, size }: { text: string; color: string; size: number }) {
  return (
    <div
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        border: `4px solid ${color}`,
        background: "rgba(255,138,61,0.12)",
        color,
        fontSize: size * 0.3,
        fontWeight: 900,
      }}
    >
      {text}
    </div>
  );
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 3)
    .map((w) => w[0]!.toUpperCase())
    .join("");

/** Short positions (from the preview facts) in full, for the cards. */
const POSITION_NAME: Record<string, string> = { C: "Center", LW: "Left wing", RW: "Right wing", D: "Defense", G: "Goalie" };

const resultColor = (s: Score) => (s.gf > s.ga ? C.win : s.ot ? C.otl : C.loss);

function FormStrip({ label, color, games }: { label: string; color: string; games: Score[] }) {
  // Oldest on the left, so the strip reads like a timeline into tonight.
  const list = [...games].reverse();
  return (
    <div style={{ display: "flex", alignItems: "center", marginTop: 12 }}>
      <div style={{ display: "flex", width: 120, flexShrink: 0, fontSize: 24, fontWeight: 700, color }}>{label}</div>
      <div style={{ display: "flex" }}>
        {list.map((g, i) => (
          <div
            key={i}
            style={{
              width: 86,
              height: 52,
              marginRight: 8,
              flexShrink: 0,
              borderRadius: 10,
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              background: resultColor(g),
              color: "#0b1220",
            }}
          >
            <div style={{ display: "flex", fontSize: 22, fontWeight: 900 }}>{`${g.gf}-${g.ga}`}</div>
            {g.ot ? <div style={{ display: "flex", fontSize: 12, fontWeight: 700, marginTop: -2 }}>OT</div> : null}
          </div>
        ))}
      </div>
    </div>
  );
}

/** Us vs them: header, tale of the tape, form and danger men. Null when there's nothing to compare. */
export async function matchupImage(f: EclPreviewFacts): Promise<Buffer | null> {
  const s = f.scout;
  if (!s || (!s.tape.length && !s.recent.length)) return null;
  const { logo } = await loadAssets();
  const oppName = f.opponent.name;
  const danger = [
    ...s.eclScorers.map((p) => ({
      name: p.name,
      pos: p.position ? (POSITION_NAME[p.position] ?? p.position) : null,
      line: `${p.goals}G ${p.assists}A`,
      sub: `in ${p.gp} ECL ${p.gp === 1 ? "game" : "games"}`,
    })),
    ...(s.eclGoalie
      ? [{ name: s.eclGoalie.name, pos: "Goalie", line: `${(s.eclGoalie.saves / s.eclGoalie.shots).toFixed(3).replace(/^0/, "")} SV%`, sub: "save % in ECL games" }]
      : []),
  ].slice(0, 4);

  const header = 190;
  const tapeH = s.tape.length ? 70 + s.tape.length * 50 : 0;
  const formH = s.recent.length || s.ourRecent.length ? 70 + 64 * ((s.recent.length ? 1 : 0) + (s.ourRecent.length ? 1 : 0)) : 0;
  const dangerH = danger.length ? (danger.some((d) => d.pos) ? 192 : 170) : 0;
  const height = 88 + header + tapeH + formH + dangerH + 40;

  const times = f.games.map((g) => g.time).join(" & ");
  return png(
    frame(
      height,
      <div style={{ display: "flex", flexDirection: "column" }}>
        {/* Header: us vs them */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", height: header }}>
          <div style={{ display: "flex", alignItems: "center", width: 390 }}>
            {logo ? (
              // eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text -- Satori image, not a page element
              <img src={logo} width={120} height={120} style={{ borderRadius: 24, border: `4px solid ${C.us}` }} />
            ) : (
              <Badge text="DDD" color={C.us} size={120} />
            )}
            <div style={{ display: "flex", flexDirection: "column", marginLeft: 22 }}>
              <div style={{ display: "flex", fontSize: 36, fontWeight: 900, color: C.us }}>{CLUB_NAME}</div>
              <div style={{ display: "flex", fontSize: 24, color: C.muted, marginTop: 4 }}>{`${ordinal(f.us.position)} · ${f.us.points} pts`}</div>
            </div>
          </div>
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center" }}>
            <Eyebrow color={C.muted}>ECL game day</Eyebrow>
            <div style={{ display: "flex", fontSize: 64, fontWeight: 900, marginTop: 4 }}>VS</div>
            <div style={{ display: "flex", fontSize: 24, color: C.muted }}>{times}</div>
          </div>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", width: 390 }}>
            <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", marginRight: 22 }}>
              <div style={{ display: "flex", fontSize: 36, fontWeight: 900, color: C.them, textAlign: "right" }}>{oppName}</div>
              <div style={{ display: "flex", fontSize: 24, color: C.muted, marginTop: 4 }}>{`${ordinal(f.them.position)} · ${f.them.points} pts`}</div>
            </div>
            <Badge text={f.opponent.abbreviation || initials(oppName)} color={C.them} size={120} />
          </div>
        </div>

        {/* Tale of the tape: mirrored bars, the better side lit up */}
        {s.tape.length ? (
          <div style={{ display: "flex", flexDirection: "column", marginTop: 20, padding: "22px 28px", borderRadius: 20, background: C.panel }}>
            <div style={{ display: "flex", justifyContent: "space-between" }}>
              <Eyebrow color={C.us}>Us</Eyebrow>
              <Eyebrow>Tale of the tape · per game</Eyebrow>
              <Eyebrow color={C.them}>Them</Eyebrow>
            </div>
            {s.tape.map((r) => {
              const max = Math.max(r.a, r.b) || 1;
              const bar = (v: number, side: "us" | "them") => {
                const lit = r.better === side;
                const color = side === "us" ? C.us : C.them;
                return (
                  <div style={{ display: "flex", width: 276, justifyContent: side === "us" ? "flex-end" : "flex-start" }}>
                    <div
                      style={{
                        display: "flex",
                        width: Math.max(6, (v / max) * 276),
                        height: 26,
                        borderRadius: 13,
                        background: color,
                        opacity: lit ? 1 : 0.3,
                      }}
                    />
                  </div>
                );
              };
              const val = (text: string, side: "us" | "them") => {
                const lit = r.better === side;
                // A small EDGE tag on the better number, on the inner side so the numbers stay lined up.
                const tag = lit ? (
                  <div
                    style={{
                      display: "flex",
                      fontSize: 12,
                      fontWeight: 900,
                      letterSpacing: 1,
                      padding: "2px 6px",
                      borderRadius: 6,
                      background: side === "us" ? C.us : C.them,
                      color: "#0b1220",
                      margin: side === "us" ? "0 0 0 8px" : "0 8px 0 0",
                    }}
                  >
                    EDGE
                  </div>
                ) : null;
                return (
                  <div
                    style={{
                      display: "flex",
                      width: 140,
                      alignItems: "center",
                      justifyContent: side === "us" ? "flex-start" : "flex-end",
                      fontSize: 26,
                      fontWeight: lit ? 900 : 400,
                      color: lit ? C.text : C.muted,
                    }}
                  >
                    {side === "them" ? tag : null}
                    <div style={{ display: "flex" }}>{text}</div>
                    {side === "us" ? tag : null}
                  </div>
                );
              };
              return (
                <div key={r.label} style={{ display: "flex", alignItems: "center", height: 50 }}>
                  {val(r.us, "us")}
                  {bar(r.b, "us")}
                  <div style={{ display: "flex", flexDirection: "column", width: 200, alignItems: "center", justifyContent: "center" }}>
                    <div style={{ display: "flex", fontSize: 22, color: C.muted }}>{r.label}</div>
                    {r.lowerIsBetter ? <div style={{ display: "flex", fontSize: 14, color: C.muted, opacity: 0.8, marginTop: -2 }}>lower is better</div> : null}
                  </div>
                  {bar(r.a, "them")}
                  {val(r.them, "them")}
                </div>
              );
            })}
          </div>
        ) : null}

        {/* Form */}
        {formH ? (
          <div style={{ display: "flex", flexDirection: "column", marginTop: 24 }}>
            <Eyebrow>{`Last ${Math.max(s.recent.length, s.ourRecent.length)} · oldest to newest`}</Eyebrow>
            {s.ourRecent.length ? <FormStrip label="Us" color={C.us} games={s.ourRecent} /> : null}
            {s.recent.length ? <FormStrip label={f.opponent.abbreviation || initials(oppName)} color={C.them} games={s.recent} /> : null}
          </div>
        ) : null}

        {/* Danger men */}
        {danger.length ? (
          <div style={{ display: "flex", flexDirection: "column", marginTop: 26 }}>
            <Eyebrow color={C.them}>Danger men</Eyebrow>
            <div style={{ display: "flex", marginTop: 12 }}>
              {danger.map((d) => (
                <div
                  key={d.name}
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    width: 258,
                    marginRight: 16,
                    padding: "16px 20px",
                    borderRadius: 16,
                    background: "rgba(255,138,61,0.10)",
                    borderLeft: `6px solid ${C.them}`,
                  }}
                >
                  {d.pos ? (
                    <div style={{ display: "flex", fontSize: 16, fontWeight: 700, letterSpacing: 2, color: C.them, textTransform: "uppercase", marginBottom: 2 }}>{d.pos}</div>
                  ) : null}
                  <div style={{ display: "flex", fontSize: 26, fontWeight: 700 }}>{d.name}</div>
                  <div style={{ display: "flex", fontSize: 34, fontWeight: 900, color: C.them, marginTop: 4 }}>{d.line}</div>
                  <div style={{ display: "flex", fontSize: 18, color: C.muted, marginTop: 2 }}>{d.sub}</div>
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </div>,
    ),
    height,
  );
}

export const ordinal = (n: number) => {
  const teen = n % 100 >= 11 && n % 100 <= 13;
  return `${n}${teen ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th")}`;
};

/** The group table: points as bars, us and tonight's opponent highlighted, the playoff line, and where a sweep lands. */
export async function tableImage(f: EclPreviewFacts): Promise<Buffer | null> {
  if (!f.table.length) return null;
  const rowH = 52;
  const headH = 34;
  const height = 88 + 70 + headH + f.table.length * rowH + (f.playoffTeams && f.playoffTeams < f.table.length ? 26 : 0) + 30 + 40 + 30;
  const gps = new Set(f.table.map((r) => r.gp));
  const max = Math.max(...f.table.map((r) => r.points), f.sweep?.us.points ?? 0, f.sweep?.them.points ?? 0, 1);
  const barW = 340;
  return png(
    frame(
      height,
      <div style={{ display: "flex", flexDirection: "column" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", height: 70 }}>
          <div style={{ display: "flex", flexDirection: "column" }}>
            <Eyebrow>ECL group table · live</Eyebrow>
            <div style={{ display: "flex", fontSize: 34, fontWeight: 900, marginTop: 4 }}>{`Tonight: ${CLUB_NAME} vs ${f.opponent.name}`}</div>
          </div>
          <div style={{ display: "flex", fontSize: 20, color: C.muted }}>{`Top ${f.playoffTeams} make the playoffs`}</div>
        </div>
        {/* Column heads: games played next to points, since teams have played different numbers of games. */}
        <div style={{ display: "flex", alignItems: "center", height: headH, marginTop: 10, padding: "0 16px", fontSize: 16, fontWeight: 700, letterSpacing: 2, color: C.muted }}>
          <div style={{ display: "flex", width: 48 }}>#</div>
          <div style={{ display: "flex", width: 300 }}>TEAM</div>
          <div style={{ display: "flex", width: 70, justifyContent: "flex-end" }}>GAMES</div>
          <div style={{ display: "flex", width: 76, justifyContent: "flex-end", paddingRight: 16 }}>PTS</div>
        </div>
        <div style={{ display: "flex", flexDirection: "column" }}>
          {f.table.map((r, i) => {
            const pos = i + 1;
            const isThem = r.id === f.opponent.id;
            const color = r.me ? C.us : isThem ? C.them : C.muted;
            const hl = r.me || isThem;
            const sweep = r.me ? f.sweep?.us : isThem ? f.sweep?.them : undefined;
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
                    background: r.me ? "rgba(92,200,255,0.12)" : isThem ? "rgba(255,138,61,0.12)" : "transparent",
                  }}
                >
                  <div style={{ display: "flex", width: 48, fontSize: 24, fontWeight: 700, color: hl ? color : C.muted }}>{String(pos)}</div>
                  <div style={{ display: "flex", width: 300, flexShrink: 0, fontSize: 24, fontWeight: hl ? 900 : 400, color: hl ? C.text : "#b8c6dc", overflow: "hidden", whiteSpace: "nowrap" }}>
                    {r.name}
                  </div>
                  <div style={{ display: "flex", width: 70, flexShrink: 0, justifyContent: "flex-end", fontSize: 22, color: hl ? C.text : C.muted }}>{String(r.gp)}</div>
                  <div style={{ display: "flex", width: 60, justifyContent: "flex-end", marginRight: 16, fontSize: 26, fontWeight: 900, color: hl ? color : C.text }}>
                    {String(r.points)}
                  </div>
                  <div style={{ display: "flex", width: barW + 8, flexShrink: 0, alignItems: "center" }}>
                    <div style={{ display: "flex", width: Math.max(4, (r.points / max) * barW), height: 18, borderRadius: 9, background: color, opacity: hl ? 1 : 0.35 }} />
                    {sweep ? (
                      // Ghost bar: where a regulation sweep takes them.
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          width: Math.max(0, ((sweep.points - r.points) / max) * barW),
                          height: 18,
                          borderRadius: 9,
                          border: `2px dashed ${color}`,
                          marginLeft: 4,
                        }}
                      />
                    ) : null}
                  </div>
                  {sweep ? (
                    <div style={{ display: "flex", marginLeft: 12, fontSize: 18, color, flexShrink: 0 }}>
                      {`${r.me ? "we" : "they"} sweep: ${sweep.points} pts · ${ordinal(sweep.position)}`}
                    </div>
                  ) : null}
                </div>
                {pos === f.playoffTeams && pos < f.table.length ? (
                  <div style={{ display: "flex", alignItems: "center", height: 20, marginBottom: 6 }}>
                    <div style={{ display: "flex", flexGrow: 1, borderTop: `2px dashed ${C.win}`, opacity: 0.6 }} />
                    <div style={{ display: "flex", fontSize: 14, fontWeight: 700, color: C.win, margin: "0 12px", letterSpacing: 3 }}>PLAYOFF LINE</div>
                    <div style={{ display: "flex", flexGrow: 1, borderTop: `2px dashed ${C.win}`, opacity: 0.6 }} />
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
        <div style={{ display: "flex", fontSize: 18, color: C.muted, marginTop: 8 }}>
          {gps.size > 1
            ? "Teams have played different numbers of games, so read GAMES next to PTS. Dashed bar: a regulation sweep tonight."
            : "Dashed bar: where a regulation sweep tonight takes each side."}
        </div>
      </div>,
    ),
    height,
  );
}

/** Both images, skipping any that fail to draw: the text post goes out regardless. */
export async function previewImages(f: EclPreviewFacts): Promise<{ name: string; data: Buffer }[]> {
  const out: { name: string; data: Buffer }[] = [];
  for (const [name, make] of [
    ["matchup.png", matchupImage],
    ["table.png", tableImage],
  ] as const) {
    try {
      const data = await make(f);
      if (data) out.push({ name, data });
    } catch (e) {
      console.log(`ecl-preview: ${name} failed (${e instanceof Error ? e.message : e})`);
    }
  }
  return out;
}
