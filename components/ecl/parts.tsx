import Link from "next/link";
import { LocalTime } from "@/components/club/LocalTime";
import { ResultPill } from "@/components/club/ResultPill";
import type { EclFixture, EclSlot, EclView, SlotStatus } from "@/lib/ecl/model";
import type { SgStanding, SgTeam } from "@/lib/ecl/sportsgamer";
import { cn } from "@/lib/utils";

export function TeamLogo({ team, size = 28 }: { team: SgTeam; size?: number }) {
  if (!team.logo) {
    return (
      <span
        className="flex shrink-0 items-center justify-center rounded-lg bg-white/[0.06] text-[9px] font-black"
        style={{ width: size, height: size }}
        aria-hidden
      >
        {team.abbreviation.slice(0, 3)}
      </span>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element -- sportsgamer logos, not worth the image optimizer
    <img src={team.logo} alt="" width={size} height={size} loading="lazy" className="shrink-0 rounded-lg object-contain" style={{ width: size, height: size }} />
  );
}

/** A team's name, linking to its ECL stats. */
export function TeamName({ team, className }: { team: SgTeam; className?: string }) {
  return (
    <Link href={`/ecl/${team.id}`} className={cn("active:text-[var(--accent-blue)]", className)}>
      {team.name}
    </Link>
  );
}

const STATUS: Record<SlotStatus, { label: string; cls: string }> = {
  entered: { label: "on sportsgamer", cls: "text-[var(--muted-fg)]" },
  needs_entry: { label: "stats not entered", cls: "text-[var(--otl-fg)]" },
  sg_only: { label: "on sportsgamer", cls: "text-[var(--muted-fg)]" },
  scheduled: { label: "scheduled", cls: "text-[var(--muted-fg)]" },
  overdue: { label: "not played yet", cls: "text-[var(--otl-fg)]" },
};

/** Our score in a slot: from our EA game, or else from sportsgamer's report. */
export function slotScore(slot: EclSlot, us: SgTeam): { gf: number; ga: number; outcome: "W" | "L"; overtime: boolean } | null {
  if (slot.game) return { gf: slot.game.goalsFor, ga: slot.game.goalsAgainst, outcome: slot.game.outcome, overtime: slot.game.overtime };
  const r = slot.matchup.result;
  if (!r || slot.status !== "sg_only") return null;
  const home = slot.matchup.home.id === us.id;
  const gf = home ? r.goalsHome : r.goalsAway;
  const ga = home ? r.goalsAway : r.goalsHome;
  return { gf, ga, outcome: gf > ga ? "W" : "L", overtime: r.overtime };
}

export function SlotRow({ slot, us, n }: { slot: EclSlot; us: SgTeam; n: number }) {
  const score = slotScore(slot, us);
  const st = STATUS[slot.status];
  const inner = (
    <>
      <span className="w-12 shrink-0">{score ? <ResultPill outcome={score.outcome} overtime={score.overtime} /> : <ResultPill outcome={null} />}</span>
      <span className="tabular w-10 font-bold">{score ? `${score.gf}-${score.ga}` : "–"}</span>
      <span className="min-w-0 flex-1 truncate text-xs text-[var(--muted-fg)]">
        Game {n} ·{" "}
        {slot.game ? <LocalTime iso={slot.game.playedAt.toISOString()} format="date" /> : <LocalTime iso={slot.matchup.date} format="datetime" />}
      </span>
      <span className={cn("shrink-0 text-[10px] font-semibold", st.cls)}>{st.label}</span>
    </>
  );
  return slot.game ? (
    <Link href={`/games/${slot.game.matchId}`} className="flex items-center gap-2 py-1.5 active:bg-white/[0.05]">
      {inner}
    </Link>
  ) : (
    <div className="flex items-center gap-2 py-1.5">{inner}</div>
  );
}

export function fixtureRecord(f: EclFixture, us: SgTeam): string | null {
  const scores = f.slots.map((s) => slotScore(s, us)).filter((s) => s !== null);
  if (!scores.length) return null;
  const w = scores.filter((s) => s.outcome === "W").length;
  return `${w}-${scores.length - w}`;
}

export function StandingsTable({ view }: { view: EclView }) {
  const { group, us, live } = view;
  return (
    <div className="-mx-1 overflow-x-auto">
      <table className="tabular w-full text-[11px]">
        <thead>
          <tr className="text-[9px] tracking-wide text-[var(--muted-fg)] uppercase">
            <th className="w-5 py-1 text-left font-semibold">#</th>
            <th className="py-1 text-left font-semibold">Team</th>
            <th className="px-1 font-semibold">GP</th>
            <th className="px-1 font-semibold">W</th>
            <th className="px-1 font-semibold">OTW</th>
            <th className="px-1 font-semibold">OTL</th>
            <th className="px-1 font-semibold">L</th>
            <th className="px-1 font-semibold">GD</th>
            <th className="px-1 font-semibold">P</th>
            {live && <th className="px-1 font-semibold text-[var(--otl-fg)]">Live</th>}
          </tr>
        </thead>
        <tbody>
          {group.teams.map((row, i) => (
            <StandingRow key={row.team.id} row={row} pos={i + 1} me={row.team.id === us.id} live={view.livePoints?.get(row.team.id) ?? null} changed={(view.livePoints?.get(row.team.id) ?? row.points) !== row.points} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function StandingRow({ row, pos, me, live, changed }: { row: SgStanding; pos: number; me: boolean; live: number | null; changed: boolean }) {
  const gd = row.goalsFor - row.goalsAgainst;
  return (
    <tr className={cn("border-t border-[var(--card-border)] text-center", me && "bg-[rgba(92,200,255,0.12)] font-bold")}>
      <td className="py-1.5 text-left text-[var(--muted-fg)]">{pos}</td>
      <td className="py-1.5 text-left">
        <Link href={`/ecl/${row.team.id}`} className="flex items-center gap-1.5 active:text-[var(--accent-blue)]">
          <TeamLogo team={row.team} size={18} />
          <span className="max-w-[9.5rem] truncate">{row.team.name}</span>
        </Link>
      </td>
      <td className="px-1">{row.gp}</td>
      <td className="px-1">{row.wins}</td>
      <td className="px-1">{row.otWins}</td>
      <td className="px-1">{row.otLosses}</td>
      <td className="px-1">{row.losses}</td>
      <td className="px-1">{gd > 0 ? `+${gd}` : gd}</td>
      <td className="px-1 font-black">{row.points}</td>
      {live !== null && <td className={cn("px-1", changed ? "font-black text-[var(--otl-fg)]" : "text-[var(--muted-fg)]")}>{live}</td>}
    </tr>
  );
}
