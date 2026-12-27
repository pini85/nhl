import Link from "next/link";
import { Suspense } from "react";
import { RelativeTime } from "@/components/club/RelativeTime";
import { Section, EmptyState } from "@/components/club/Section";
import { StatTile } from "@/components/club/StatTile";
import { Skeleton } from "@/components/ui/skeleton";
import { SlotRow, StandingsTable, TeamLogo, TeamName, fixtureRecord } from "@/components/ecl/parts";
import { CLUB_ID, CLUB_NAME } from "@/lib/config";
import { getGames, getOurLines, getSnapshot } from "@/lib/data/club";
import { getEcl } from "@/lib/data/ecl";
import { buildEcl, type EclView } from "@/lib/ecl/model";
import { ECL_LEAGUE_ID, SG_BASE } from "@/lib/ecl/sportsgamer";
import { playerTotals } from "@/lib/stats/players";

export const metadata = { title: "ECL" };

export default function EclPage() {
  return (
    <Suspense fallback={<Skeleton className="mt-4 h-96 w-full rounded-2xl" />}>
      <EclContent />
    </Suspense>
  );
}

function ordinal(n: number) {
  const teen = n % 100 >= 11 && n % 100 <= 13;
  return `${n}${teen ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th")}`;
}
const signed = (n: number) => (n > 0 ? `+${n}` : String(n));
const SCHEDULE_URL = `${SG_BASE}/leagues/${ECL_LEAGUE_ID}/schedule`;

async function EclContent() {
  const [data, games, lines, snapshot] = await Promise.all([getEcl(), getGames(), getOurLines(), getSnapshot()]);
  if (!data) return <EmptyState title="Can't reach sportsgamer.gg right now" hint="The ECL table comes back on its own in a few minutes." />;
  const view = buildEcl(data, games, CLUB_ID, CLUB_NAME);
  if (!view) return <EmptyState title={`${CLUB_NAME} isn't in this ECL league`} />;

  const { us, ourRow, league, live, pending } = view;

  return (
    <>
      <header className="flex items-center gap-3 py-2">
        {league.logo && (
          // eslint-disable-next-line @next/next/no-img-element -- league logo from sportsgamer
          <img src={league.logo} alt="" width={56} height={56} className="rounded-2xl" />
        )}
        <div className="min-w-0">
          <h1 className="truncate text-lg leading-tight font-extrabold">{league.name.replace(/[\s\u{1F1E6}-\u{1F1FF}]+$/u, "")}</h1>
          <p className="text-[11px] text-[var(--muted-fg)]">
            {view.group.name} · {league.phase === "regular" ? "Regular season" : league.phase}
            {league.playoffTeams ? ` · ${league.playoffTeams} teams make the playoffs` : ""}
          </p>
        </div>
      </header>

      <Section>
        <div className="flex items-center gap-3">
          <div className="text-center">
            <div className="glow tabular text-4xl font-black text-[var(--accent-blue)]">{view.position ? ordinal(view.position) : "–"}</div>
            <div className="text-[10px] tracking-wide text-[var(--muted-fg)] uppercase">in {view.group.name}</div>
            {live && live.position !== view.position && (
              <div className="mt-0.5 text-[10px] font-bold text-[var(--otl-fg)]">{ordinal(live.position)} live</div>
            )}
          </div>
          <div className="grid flex-1 grid-cols-3 gap-1.5">
            <StatTile label="Points" value={ourRow?.points ?? 0} glow />
            <StatTile label="GP" value={ourRow?.gp ?? 0} />
            <StatTile label="Goal diff" value={ourRow ? signed(ourRow.goalsFor - ourRow.goalsAgainst) : 0} />
          </div>
        </div>
        {ourRow && (
          <p className="tabular mt-2 text-center text-[11px] text-[var(--muted-fg)]">
            W {ourRow.wins} · OTW {ourRow.otWins} · OTL {ourRow.otLosses} · L {ourRow.losses} · GF {ourRow.goalsFor} · GA {ourRow.goalsAgainst}
            {ourRow.streak && ` · streak ${ourRow.streak}`}
          </p>
        )}
        {live && (
          <p className="mt-2.5 rounded-lg bg-[var(--otl-bg)] px-2.5 py-1.5 text-[11px] text-[var(--otl-fg)]">
            <b>
              Live: {live.points} pts, {ordinal(live.position)}
            </b>{" "}
            {`with our ${pending.gp} ${pending.gp === 1 ? "game" : "games"} not on sportsgamer yet (${pending.wins + pending.otWins}-${pending.otLosses + pending.losses}, +${pending.points} pts). The official table catches up once the stats are entered there.`}
          </p>
        )}
      </Section>

      {view.needsEntry.length > 0 && (
        <Section title="Enter these on sportsgamer" right={<a href={SCHEDULE_URL} target="_blank" rel="noreferrer" className="text-[11px] font-semibold text-[var(--accent-blue)]">Open schedule ↗</a>}>
          <p className="mb-1 text-[11px] text-[var(--muted-fg)]">Played, but the box score isn&apos;t on sportsgamer yet, so the table doesn&apos;t count them.</p>
          {view.needsEntry.map((s) => {
            const f = view.fixtures.find((x) => x.slots.includes(s))!;
            return (
              <div key={s.matchup.id} className="border-t border-[var(--card-border)] pt-1">
                <div className="flex items-center gap-1.5 pt-1 text-xs font-semibold">
                  <TeamLogo team={f.opponent} size={16} /> vs {f.opponent.name}
                  {s.matchup.result?.url && (
                    <a href={s.matchup.result.url} target="_blank" rel="noreferrer" className="ml-auto text-[11px] text-[var(--accent-blue)]">
                      Match page ↗
                    </a>
                  )}
                </div>
                <SlotRow slot={s} us={us} n={f.slots.indexOf(s) + 1} />
                {(f.opponent.eaId === 0 || f.opponent.eaIdNotOnSg) && (
                  <p className="pb-1 text-[11px] text-[var(--otl-fg)]">
                    ⚠️ {f.opponent.name} has no EA club linked on sportsgamer, so its EA import can&apos;t pick this game (&quot;Wrong home/away&quot;).
                    {s.game ? ` Ask them or sportsgamer support to link EA club ${s.game.opponentClubId}.` : " Ask them or sportsgamer support to link their EA club."}
                  </p>
                )}
              </div>
            );
          })}
        </Section>
      )}

      {view.next && <NextUp view={view} />}

      <Section title="Standings" right={<span className="text-[10px] text-[var(--muted-fg)]">updated <RelativeTime iso={data.fetchedAt} /></span>}>
        <StandingsTable view={view} />
      </Section>

      <EclLeaders view={view} lines={lines} games={games} roster={snapshot?.members ?? null} />

      <Section title="Fixtures">
        <p className="mb-1 text-[11px] text-[var(--muted-fg)]">Two games against every team in the group. Dates move when we reschedule.</p>
        {view.fixtures.map((f) => {
          const rec = fixtureRecord(f, us);
          return (
            <div key={f.opponent.id} className="border-t border-[var(--card-border)] py-1.5">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <TeamLogo team={f.opponent} size={22} />
                <TeamName team={f.opponent} className="min-w-0 flex-1 truncate" />
                {rec && <span className="tabular text-xs text-[var(--muted-fg)]">{rec}</span>}
              </div>
              {f.slots.map((s, i) => (
                <SlotRow key={s.matchup.id} slot={s} us={us} n={i + 1} />
              ))}
            </div>
          );
        })}
      </Section>

      <p className="mt-4 mb-2 text-center text-[11px] text-[var(--muted-fg)]">
        <a href={`${SG_BASE}/leagues/${ECL_LEAGUE_ID}/standings`} target="_blank" rel="noreferrer" className="text-[var(--accent-blue)]">
          ECL on sportsgamer ↗
        </a>
        {league.rulesUrl && (
          <>
            {" · "}
            <a href={league.rulesUrl} target="_blank" rel="noreferrer" className="text-[var(--accent-blue)]">
              Rules ↗
            </a>
          </>
        )}
      </p>
    </>
  );
}

function NextUp({ view }: { view: EclView }) {
  const f = view.next!;
  const idx = view.group.teams.findIndex((t) => t.team.id === f.opponent.id);
  const row = view.group.teams[idx];
  const open = f.slots.filter((s) => s.status === "scheduled" || s.status === "overdue");
  return (
    <Section title="Next up">
      <div className="flex items-center gap-3">
        <TeamLogo team={f.opponent} size={48} />
        <div className="min-w-0 flex-1">
          <TeamName team={f.opponent} className="block truncate font-bold" />
          {row && (
            <div className="tabular text-[11px] text-[var(--muted-fg)]">
              {ordinal(idx + 1)} · {row.points} pts · {row.wins + row.otWins}-{row.otLosses + row.losses} · GF {row.goalsFor} GA {row.goalsAgainst}
            </div>
          )}
        </div>
        {f.opponent.eaId > 0 && (
          <Link href={`/clubs/${f.opponent.eaId}`} className="shrink-0 rounded-full border border-[var(--card-border)] px-3 py-1 text-xs font-semibold text-[var(--accent-blue)]">
            Scout →
          </Link>
        )}
      </div>
      <div className="mt-2">
        {f.slots.map((s, i) => (open.includes(s) || s.game ? <SlotRow key={s.matchup.id} slot={s} us={view.us} n={i + 1} /> : null))}
      </div>
    </Section>
  );
}

function EclLeaders({
  view,
  lines,
  games,
  roster,
}: {
  view: EclView;
  lines: Awaited<ReturnType<typeof getOurLines>>;
  games: Awaited<ReturnType<typeof getGames>>;
  roster: Parameters<typeof playerTotals>[2];
}) {
  const ecl = (g: { matchId: string } | undefined) => !!g && view.tags.has(g.matchId);
  const { skaters, goalies } = playerTotals(lines, games, roster, CLUB_ID, [], ecl);
  if (!skaters.length && !goalies.length) {
    return (
      <Section title="ECL leaders">
        <p className="text-xs text-[var(--muted-fg)]">Stats show up here after our first ECL game is saved.</p>
      </Section>
    );
  }
  const best = <K extends "goals" | "assists" | "points" | "plusMinus" | "hits">(k: K) =>
    [...skaters].sort((a, b) => b[k] - a[k] || a.gp - b.gp)[0];
  const tiles = [
    { label: "Points", p: best("points"), v: (s: (typeof skaters)[number]) => s.points },
    { label: "Goals", p: best("goals"), v: (s: (typeof skaters)[number]) => s.goals },
    { label: "Assists", p: best("assists"), v: (s: (typeof skaters)[number]) => s.assists },
    { label: "+/-", p: best("plusMinus"), v: (s: (typeof skaters)[number]) => s.plusMinus },
  ];
  const goalie = goalies[0];
  return (
    <Section title="ECL leaders" right={<span className="text-[10px] text-[var(--muted-fg)]">ECL games only</span>}>
      <div className="grid grid-cols-2 gap-1.5">
        {tiles.map((t) => (
          <Link key={t.label} href={`/players/${t.p.eaPlayerId}`} className="rounded-xl bg-white/[0.04] px-2.5 py-2">
            <div className="text-[10px] tracking-wide text-[var(--muted-fg)] uppercase">{t.label}</div>
            <div className="flex items-baseline justify-between gap-2">
              <span className="truncate text-sm font-bold">{t.p.name}</span>
              <span className="tabular text-lg font-black text-[var(--accent-blue)]">{t.v(t.p) > 0 && t.label === "+/-" ? `+${t.v(t.p)}` : t.v(t.p)}</span>
            </div>
          </Link>
        ))}
      </div>
      <table className="tabular mt-3 w-full text-[11px]">
        <thead>
          <tr className="text-[9px] tracking-wide text-[var(--muted-fg)] uppercase">
            <th className="py-1 text-left font-semibold">Skater</th>
            <th className="px-1 font-semibold">GP</th>
            <th className="px-1 font-semibold">G</th>
            <th className="px-1 font-semibold">A</th>
            <th className="px-1 font-semibold">P</th>
            <th className="px-1 font-semibold">+/-</th>
            <th className="px-1 font-semibold">H</th>
          </tr>
        </thead>
        <tbody>
          {skaters.map((s) => (
            <tr key={s.eaPlayerId} className="border-t border-[var(--card-border)] text-center">
              <td className="max-w-[8rem] truncate py-1.5 text-left">
                <Link href={`/players/${s.eaPlayerId}`}>{s.name}</Link>
              </td>
              <td className="px-1">{s.gp}</td>
              <td className="px-1">{s.goals}</td>
              <td className="px-1">{s.assists}</td>
              <td className="px-1 font-black">{s.points}</td>
              <td className="px-1">{s.plusMinus > 0 ? `+${s.plusMinus}` : s.plusMinus}</td>
              <td className="px-1">{s.hits}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {goalie && (
        <p className="mt-2 text-[11px] text-[var(--muted-fg)]">
          🥅 <Link href={`/players/${goalie.eaPlayerId}`} className="font-semibold text-[var(--fg)]">{goalie.name}</Link>: {goalie.gp} GP · SV%{" "}
          {goalie.savePct.toFixed(3).replace(/^0/, "")} · GAA {goalie.gaa.toFixed(2)} · {goalie.wins} W
        </p>
      )}
    </Section>
  );
}
