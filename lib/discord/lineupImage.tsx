// The lineup picture for Discord: a half rink seen from above, each player standing in their spot,
// with their gamertag, Discord handle and stats line (ECL or public games), and the opponent for an ECL game. Drawn with Satori (next/og) like the recap images:
// flexbox and inline styles only, and every element with several children needs display: flex. No emoji.
import { C, W, loadAssets, png } from "@/lib/discord/previewImages";
import { CLUB_NAME } from "@/lib/config";
import { type CleanLineup, lineupHeadline } from "@/lib/discord/lineup";
import { type StatLines, statFor } from "@/lib/discord/lineupStats";
import { SLOTS, type SlotKey } from "@/lib/discord/lineupSlots";
import type { ImageFile } from "@/lib/discord/webhook";

const ICE = "#eef6fc";
const RED = "#d8323c";
const BLUE = "#2563c9";
const DISCORD = "#8ea1ff";
const SLOT_COLOR: Record<SlotKey, string> = { LW: C.us, C: C.us, RW: C.us, LD: "#a78bfa", RD: "#a78bfa", G: C.otl };

// The rink, inside the frame's padding. Centre ice at the top, our goal at the bottom.
const RW_ = W - 112;
const RH = 1040;
const BLUE_Y = 0.34 * RH;
const GOAL_Y = 0.88 * RH;
// Where each player stands, as a share of the rink.
const SPOT: Record<SlotKey, [number, number]> = {
  LW: [0.2, 0.15],
  C: [0.5, 0.1],
  RW: [0.8, 0.15],
  LD: [0.28, 0.47],
  RD: [0.72, 0.47],
  G: [0.5, 0.69],
};

const abs = (style: React.CSSProperties): React.CSSProperties => ({ position: "absolute", display: "flex", ...style });

function Circle({ x, y, r, color, fill = "transparent", width = 5 }: { x: number; y: number; r: number; color: string; fill?: string; width?: number }) {
  return <div style={abs({ left: x - r, top: y - r, width: r * 2, height: r * 2, borderRadius: r, border: `${width}px solid ${color}`, background: fill })} />;
}

function Rink() {
  const fo = (x: number, y: number) => (
    <>
      <Circle x={x} y={y} r={110} color={RED} />
      <Circle x={x} y={y} r={11} color={RED} fill={RED} />
    </>
  );
  return (
    <>
      {/* Centre line and half of the centre circle */}
      <div style={abs({ left: 0, top: 0, width: RW_, height: 14, background: RED })} />
      <div style={abs({ left: RW_ / 2 - 120, top: -120, width: 240, height: 240, borderRadius: 120, border: `5px solid ${BLUE}` })} />
      {/* Blue line */}
      <div style={abs({ left: 0, top: BLUE_Y, width: RW_, height: 18, background: BLUE })} />
      {/* Defensive zone faceoff circles */}
      {fo(RW_ * 0.22, 0.64 * RH)}
      {fo(RW_ * 0.78, 0.64 * RH)}
      {/* Goal line, crease and net */}
      <div style={abs({ left: 40, top: GOAL_Y, width: RW_ - 80, height: 5, background: RED })} />
      <div style={abs({ left: RW_ / 2 - 72, top: GOAL_Y - 68, width: 144, height: 70, borderRadius: "72px 72px 0 0", background: "#9cc9f2", border: `5px solid ${RED}`, borderBottom: "none" })} />
      <div style={abs({ left: RW_ / 2 - 46, top: GOAL_Y + 5, width: 92, height: 36, borderRadius: "0 0 14px 14px", border: `5px solid ${RED}`, borderTop: "none", background: "rgba(216,50,60,0.08)" })} />
    </>
  );
}

const initials = (name: string) =>
  name
    .replace(/[^\p{L}\p{N}\s_.-]/gu, "")
    .replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2")
    .split(/[\s_.-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("") || "?";

function Token({ slot, name, handle, stat }: { slot: SlotKey; name?: string; handle?: string; stat?: string }) {
  const [px, py] = SPOT[slot];
  const color = SLOT_COLOR[slot];
  const box = 300;
  return (
    <div style={abs({ left: px * RW_ - box / 2, top: py * RH - 56, width: box, flexDirection: "column", alignItems: "center" })}>
      <div
        style={{
          width: 112,
          height: 112,
          borderRadius: 56,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: name ? "#0b1628" : "rgba(11,22,40,0.35)",
          border: `7px solid ${color}`,
          boxShadow: "0 10px 24px rgba(4,12,28,0.45)",
          color: name ? C.text : color,
          fontSize: 38,
          fontWeight: 900,
        }}
      >
        {name ? initials(name) : "?"}
      </div>
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          marginTop: -14,
          padding: "8px 18px 10px",
          borderRadius: 16,
          background: "#0b1628",
          boxShadow: "0 8px 20px rgba(4,12,28,0.35)",
          maxWidth: box,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", fontSize: 18, fontWeight: 900, letterSpacing: 3, color }}>{slot}</div>
        <div style={{ display: "flex", fontSize: 28, fontWeight: 900, color: name ? C.text : C.muted, maxWidth: box - 36, overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis" }}>
          {name ?? "Open"}
        </div>
        {handle ? <div style={{ display: "flex", fontSize: 22, fontWeight: 700, color: DISCORD, maxWidth: box - 36, overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis" }}>@{handle}</div> : null}
        {stat ? (
          <div style={{ display: "flex", marginTop: 4, padding: "3px 12px", borderRadius: 999, background: "rgba(255,255,255,0.08)", fontSize: 19, fontWeight: 700, color: C.text }}>{stat}</div>
        ) : null}
      </div>
    </div>
  );
}

export async function lineupImage(l: CleanLineup, opts: { now?: Date; stats?: StatLines } = {}): Promise<ImageFile> {
  const { logo } = await loadAssets();
  const h = lineupHeadline(l, opts.now);
  const stats = opts.stats ?? {};
  const bench = l.bench;
  const head = h.opponent ? 200 : 150;
  const height = 44 + head + RH + 40 + (bench.length ? 130 : 0) + 44;
  const node = (
    <div style={{ width: W, height, display: "flex", flexDirection: "column", padding: "44px 56px", background: C.bg, backgroundColor: "#070b14", color: C.text, fontFamily: "Geist" }}>
      <div style={{ display: "flex", alignItems: "center", height: head }}>
        {logo ? <img src={logo} alt="" width={110} height={110} style={{ borderRadius: 24, marginRight: 28 }} /> : null}
        <div style={{ display: "flex", flexDirection: "column", flex: 1 }}>
          <div style={{ display: "flex", fontSize: 22, fontWeight: 700, letterSpacing: 5, color: C.us, textTransform: "uppercase" }}>
            {`${h.title}${l.ecl ? " · ECL" : ""}`}
          </div>
          <div style={{ display: "flex", fontSize: 60, fontWeight: 900, lineHeight: 1.05 }}>{CLUB_NAME}</div>
          {h.opponent ? (
            <div style={{ display: "flex", alignItems: "baseline", marginTop: 6 }}>
              <div style={{ display: "flex", fontSize: 28, fontWeight: 900, color: C.them, marginRight: 14 }}>VS</div>
              <div style={{ display: "flex", fontSize: 40, fontWeight: 900, color: C.text, maxWidth: 560, overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis" }}>{h.opponent}</div>
            </div>
          ) : null}
        </div>
        {l.when ? (
          <div style={{ display: "flex", padding: "14px 26px", borderRadius: 999, background: "rgba(92,200,255,0.14)", border: `2px solid ${C.us}`, fontSize: 30, fontWeight: 900, color: C.us }}>{l.when}</div>
        ) : null}
      </div>
      <div style={{ position: "relative", display: "flex", width: RW_, height: RH, marginTop: 20, background: ICE, borderRadius: "28px 28px 220px 220px", border: "10px solid #c9d6e3", overflow: "hidden" }}>
        <Rink />
        {SLOTS.map((s) => {
          const p = l.slots[s.key];
          return <Token key={s.key} slot={s.key} name={p?.name} handle={p?.handle || undefined} stat={statFor(stats, p?.eaPlayerId, s.key === "G") || undefined} />;
        })}
      </div>
      {bench.length ? (
        <div style={{ display: "flex", flexDirection: "column", marginTop: 30 }}>
          <div style={{ display: "flex", fontSize: 22, fontWeight: 700, letterSpacing: 5, color: C.muted, textTransform: "uppercase" }}>Bench</div>
          <div style={{ display: "flex", flexWrap: "wrap", marginTop: 12 }}>
            {bench.map((p, i) => (
              <div key={i} style={{ display: "flex", alignItems: "baseline", marginRight: 16, padding: "10px 20px", borderRadius: 999, background: C.panel, border: `2px solid ${C.faint}` }}>
                <div style={{ display: "flex", fontSize: 26, fontWeight: 900 }}>{p.name}</div>
                {p.handle ? <div style={{ display: "flex", marginLeft: 10, fontSize: 22, fontWeight: 700, color: DISCORD }}>@{p.handle}</div> : null}
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
  return { name: "lineup.png", data: await png(node, height) };
}
