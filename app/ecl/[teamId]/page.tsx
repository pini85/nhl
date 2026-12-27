import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { LocalTime } from "@/components/club/LocalTime";
import { ResultPill } from "@/components/club/ResultPill";
import { EmptyState, Section } from "@/components/club/Section";
import { StatTile } from "@/components/club/StatTile";
import { TeamLogo, TeamName } from "@/components/ecl/parts";
import { Skeleton } from "@/components/ui/skeleton";
import { CLUB_ID, CLUB_NAME } from "@/lib/config";
import { getGames } from "@/lib/data/club";
import { getEcl } from "@/lib/data/ecl";
import { buildEcl } from "@/lib/ecl/model";
import { buildEclTeam, type TeamGame } from "@/lib/ecl/team";

export const metadata = { title: "ECL team" };

const signed = (n: number) => (n > 0 ? `+${n}` : String(n));

export default function EclTeamPage({ params }: PageProps<"/ecl/[teamId]">) {
  return (
    <Suspense fallback={<Skeleton className="mt-4 h-96 w-full rounded-2xl" />}>
      <EclTeamContent params={params} />
    </Suspense>
  );
}

async function EclTeamContent({ params }: { params: Promise<{ teamId: string }> }) {
  const teamId = Number((await params).teamId);
  if (!Number.isInteger(teamId) || teamId <= 0) notFound();

  const [data, games] = await Promise.all([getEcl(), getGames()]);
  if (!data) return <EmptyState title="Can't reach sportsgamer.gg right now" hint="The ECL stats come back on their own in a few minutes." />;
  const view = buildEcl(data, games, CLUB_ID, CLUB_NAME);
  const team = view && buildEclTeam(view, data.matchups, teamId);
  if (!view || !team) notFound();

  const { row, eaId } = team;
  const isUs = row.team.id === view.us.id;
  const perGame = (n: number) => (row.gp ? (n / row.gp).toFixed(1) : "–");
  const box = row.gp ? row.box : undefined;

  return (
    <>
      <Link href="/ecl" className="inline-block py-1 text-xs font-semibold text-[var(--accent-blue)]">
        ← ECL
      </Link>
      <header className="flex items-center gap-3 py-2">
        <TeamLogo team={row.team} size={56} />
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-xl font-black">{row.team.name}</h1>
          <p className="text-[11px] text-[var(--muted-fg)]">
            #{team.position} in {view.group.name}
          </p>
        </div>
        {(isUs || eaId > 0) && (
          <Link
            href={isUs ? "/players" : `/clubs/${eaId}`}
            className="shrink-0 rounded-full border border-[var(--card-border)] px-3 py-1 text-xs font-semibold text-[var(--accent-blue)]"
          >
            {isUs ? "Players →" : "Scout →"}
          </Link>
        )}
      </header>

      <Section title="ECL stats">
        <div className="grid grid-cols-3 gap-1.5">
          <StatTile label="Points" value={row.points} glow />
          <StatTile label="GP" value={row.gp} />
          <StatTile label="Goal diff" value={signed(row.goalsFor - row.goalsAgainst)} />
          <StatTile label="Goals/GP" value={perGame(row.goalsFor)} />
          <StatTile label="Against/GP" value={perGame(row.goalsAgainst)} />
          <StatTile label="Points/GP" value={perGame(row.points)} />
          {box && (
            <>
              <StatTile label="Shots/GP" value={perGame(box.shots)} />
              <StatTile label="Hits/GP" value={perGame(box.hits)} />
              <StatTile label="PIM/GP" value={perGame(box.pim)} />
              <StatTile label="Power play" value={pct(box.ppPct)} />
              <StatTile label="Pen. kill" value={pct(box.pkPct)} />
              <StatTile label="Faceoffs" value={pct(box.faceoffPct)} />
            </>
          )}
        </div>
        <p className="tabular mt-2 text-center text-[11px] text-[var(--muted-fg)]">
          W {row.wins} · OTW {row.otWins} · OTL {row.otLosses} · L {row.losses} · GF {row.goalsFor} · GA {row.goalsAgainst}
          {row.streak && ` · streak ${row.streak}`}
        </p>
      </Section>

      <Section title="Results">
        {team.played.length ? (
          team.played.map((g) => <GameRow key={g.matchupId} game={g} />)
        ) : (
          <p className="text-sm text-[var(--muted-fg)]">{row.gp ? "Results aren't available right now." : "No ECL games played yet."}</p>
        )}
      </Section>

      {team.upcoming.length > 0 && (
        <Section title="Still to play">
          {team.upcoming.map((g) => (
            <GameRow key={g.matchupId} game={g} />
          ))}
        </Section>
      )}
    </>
  );
}

const pct = (n: number | null) => (n === null ? "–" : `${Math.round(n)}%`);

function GameRow({ game: g }: { game: TeamGame }) {
  const score = g.score ? `${g.score.gf}-${g.score.ga}` : "–";
  return (
    <div className="flex items-center gap-2 border-t border-[var(--card-border)] py-2 text-sm">
      <span className="w-11 shrink-0">
        <ResultPill outcome={g.score?.outcome ?? null} overtime={g.score?.overtime} />
      </span>
      {g.matchId ? (
        <Link href={`/games/${g.matchId}`} className="tabular w-10 shrink-0 font-bold text-[var(--accent-blue)]">
          {score}
        </Link>
      ) : g.score && g.sgUrl ? (
        <a href={g.sgUrl} target="_blank" rel="noreferrer" className="tabular w-10 shrink-0 font-bold text-[var(--accent-blue)]">
          {score}
        </a>
      ) : (
        <span className="tabular w-10 shrink-0 font-bold">{score}</span>
      )}
      <TeamLogo team={g.opponent} size={18} />
      <TeamName team={g.opponent} className="min-w-0 flex-1 truncate" />
      <span className="shrink-0 text-xs text-[var(--muted-fg)]">
        {g.status === "not_entered" ? "stats not entered" : <LocalTime iso={g.date} format="date" />}
      </span>
    </div>
  );
}
