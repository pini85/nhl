"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { postLineupAction, previewLineup } from "@/app/me/admin-actions";
import { Button } from "@/components/ui/button";
import type { Lineup, LineupPlayer } from "@/lib/discord/lineup";
import {
  dayKey,
  dayLabel,
  discordOnlyPlayers,
  type EclGameChoice,
  type Handle,
  MAX_BENCH,
  nextDays,
  PUCK_DROP_TIMES,
  SLOTS,
  type SlotKey,
  withKnownHandles,
} from "@/lib/discord/lineupSlots";

export type LineupRosterPlayer = { eaPlayerId: string; name: string; position: string };

const STORE = "ddd-lineup";
const OTHER = "__other";
type Pick = { id: string; other: string }; // id: an eaPlayerId, "" (open) or OTHER (a typed name)
type Saved = { slots: Record<SlotKey, Pick>; bench: string[]; when: string; note: string; date?: string; ecl?: boolean; opponent?: string };

function loadSaved(): Saved | null {
  try {
    return typeof localStorage === "undefined" ? null : (JSON.parse(localStorage.getItem(STORE) ?? "null") as Saved | null);
  } catch {
    return null;
  }
}

const emptySlots = () => Object.fromEntries(SLOTS.map((s) => [s.key, { id: "", other: "" }])) as Record<SlotKey, Pick>;

const MESSAGES: Record<string, string> = {
  posted: "✅ Lineup posted in Discord.",
  error: "Didn't post.",
  forbidden: "Only the admin can post the lineup.",
};

const input = "w-full rounded-lg border border-[var(--card-border)] bg-white/[0.04] px-3 py-2 text-sm outline-none focus:border-[var(--accent-blue)]";

/** Admin only: pick tonight's lineup on a rink, then post it to Discord with a picture. */
export function LineupCard({
  roster: eaRoster,
  handles: saved,
  eclGames = [],
}: {
  roster: LineupRosterPlayer[];
  handles: Record<string, Handle>;
  /** Our upcoming ECL games, to fill in the day, time and opponent with one tap. */
  eclGames?: EclGameChoice[];
}) {
  // Plus our Discord guys with no games for us yet (a new goalie), so they can be picked too.
  const roster = useMemo(() => [...eaRoster, ...discordOnlyPlayers(eaRoster)], [eaRoster]);
  const byId = useMemo(() => new Map(roster.map((p) => [p.eaPlayerId, p])), [roster]);
  // The last lineup comes back on this phone: most nights it's the same guys. (The card starts closed,
  // so reading localStorage here can't make the first render differ from the server's.)
  const [last] = useState(loadSaved);
  const [open, setOpen] = useState(false);
  const [slots, setSlots] = useState(() => ({ ...emptySlots(), ...last?.slots }));
  const [bench, setBench] = useState<string[]>(() => (last?.bench ?? []).filter((id) => byId.has(id)));
  const [when, setWhen] = useState(last?.when || "20:00 CET");
  const [note, setNote] = useState(last?.note ?? "");
  // The game can be a few days out: the day picker starts today, and a saved day that has passed goes back to today.
  const [today] = useState(() => dayKey(new Date()));
  const [date, setDate] = useState(() => (last?.date && last.date >= today ? last.date : today));
  const [ecl, setEcl] = useState(last?.ecl ?? false);
  const [opponent, setOpponent] = useState(last?.opponent ?? "");
  const [handles, setHandles] = useState<Record<string, Handle>>(() => withKnownHandles(roster, saved));
  // Only the guys in our Discord, by default: everyone with a Discord name when the card loaded.
  const [onDiscord] = useState(() => new Set(Object.entries(handles).filter(([, h]) => h.handle).map(([id]) => id)));
  const [showAll, setShowAll] = useState(false);
  // The preview and the last answer belong to the lineup they were made for: any change hides them.
  const [image, setImage] = useState<{ sig: string; src: string } | null>(null);
  const [answer, setAnswer] = useState<{ sig: string; status: string; detail?: string } | null>(null);
  const [previewing, startPreview] = useTransition();
  const [posting, startPost] = useTransition();

  const sig = JSON.stringify({ slots, bench, when, note, date, ecl, opponent, handles });
  useEffect(() => {
    localStorage.setItem(STORE, JSON.stringify({ slots, bench, when, note, date, ecl, opponent } satisfies Saved));
  }, [slots, bench, when, note, date, ecl, opponent]);
  const days = nextDays(new Date(today + "T12:00:00Z"));
  const dayText = (key: string) => dayLabel(key, today).short.replace("Tonight", "Today");
  // Picking an ECL game sets who it's against and the day, but not the time: we often play
  // warm-up games first, so puck drop for the lineup is whatever the admin sets.
  const pickEclGame = (g: EclGameChoice) => {
    setDate(g.day);
    setOpponent(g.opponent);
  };
  const result = answer?.sig === sig ? answer : null;
  const preview = image?.sig === sig ? image.src : null;

  const picked = new Set([...Object.values(slots).map((p) => p.id), ...bench]);
  const choices = showAll || onDiscord.size === 0 ? roster : roster.filter((p) => onDiscord.has(p.eaPlayerId) || picked.has(p.eaPlayerId));

  const inSlots = new Set(Object.values(slots).map((p) => p.id).filter((id) => id && id !== OTHER));
  const keyOf = (p: Pick) => (p.id === OTHER ? `other:${p.other.trim()}` : p.id);

  const toPlayer = (p: Pick): LineupPlayer | undefined => {
    const name = p.id === OTHER ? p.other.trim() : byId.get(p.id)?.name;
    if (!name) return undefined;
    const h = handles[keyOf(p)];
    return { eaPlayerId: p.id === OTHER ? undefined : p.id, name, handle: h?.handle ?? "", discordId: h?.discordId ?? "" };
  };
  const lineup = (): Lineup => ({
    date,
    when,
    ecl,
    opponent: ecl ? opponent : "",
    note,
    slots: Object.fromEntries(SLOTS.map((s) => [s.key, toPlayer(slots[s.key])])) as Lineup["slots"],
    bench: bench.filter((id) => !inSlots.has(id)).map((id) => toPlayer({ id, other: "" })!).filter(Boolean),
  });

  // Everyone in the lineup, for the Discord names list.
  const people = [
    ...SLOTS.map((s) => ({ label: s.key, pick: slots[s.key] })),
    ...bench.filter((id) => !inSlots.has(id)).map((id) => ({ label: "Bench", pick: { id, other: "" } })),
  ].filter(({ pick }) => (pick.id === OTHER ? pick.other.trim() : pick.id));
  const filled = people.length > 0;

  const setHandle = (key: string, patch: Partial<Handle>) =>
    setHandles((all) => ({ ...all, [key]: { handle: all[key]?.handle ?? "", discordId: all[key]?.discordId ?? "", ...patch } }));

  const autoFill = () => {
    const next = emptySlots();
    const used = new Set<string>();
    for (const s of SLOTS) {
      const p = choices.find((r) => r.position === s.ea && !used.has(r.eaPlayerId));
      if (p) {
        next[s.key] = { id: p.eaPlayerId, other: "" };
        used.add(p.eaPlayerId);
      }
    }
    setSlots(next);
  };

  if (!open) {
    return (
      <button onClick={() => setOpen(true)} className="my-4 flex w-full items-center gap-3 rounded-2xl border border-[var(--border)] p-4 text-left active:scale-[0.99]">
        <span className="text-2xl" aria-hidden>🏒</span>
        <span className="min-w-0 flex-1">
          <span className="block font-bold">Lineup</span>
          <span className="block text-sm text-[var(--muted-fg)]">Set who plays where, for tonight or a game later this week, and post it to Discord.</span>
        </span>
        <span className="text-sm font-semibold text-[var(--accent-blue)]">Open</span>
      </button>
    );
  }

  return (
    <div className="my-4 rounded-2xl border border-[var(--border)] p-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-bold">🏒 Lineup</h2>
        <button onClick={() => setOpen(false)} className="text-sm text-[var(--muted-fg)]">Close</button>
      </div>

      {/* The game: ECL (ECL stats, opponent) or public (public stats), and when. */}
      <div className="mt-3 grid grid-cols-2 gap-1 rounded-full border border-[var(--card-border)] p-1 text-sm font-semibold">
        {([false, true] as const).map((v) => (
          <button key={String(v)} onClick={() => setEcl(v)} className={`rounded-full py-1.5 ${ecl === v ? "bg-[var(--accent-blue)] text-[#04101f]" : "text-[var(--muted-fg)]"}`}>
            {v ? "🏆 ECL game" : "🌐 Public games"}
          </button>
        ))}
      </div>
      <p className="mt-1.5 text-xs text-[var(--muted-fg)]">
        {ecl
          ? "Pick the ECL game for the opponent; puck drop is whatever time you set (warm-up games included). The post shows who we play and everyone's ECL stats."
          : "The post shows everyone's stats from public games."} Discord counts down to puck drop, and when it hits zero everyone gets told to get to the dressing room.
      </p>

      {ecl && (
        <>
          {eclGames.length > 0 && (
            <div className="no-scrollbar -mx-4 mt-2 flex gap-1.5 overflow-x-auto px-4">
              {eclGames.map((g) => {
                const on = date === g.day && opponent === g.opponent;
                return (
                  <button
                    key={`${g.opponent}-${g.gameNo}-${g.day}`}
                    onClick={() => pickEclGame(g)}
                    className={`shrink-0 rounded-xl border px-3 py-1.5 text-left text-xs ${on ? "border-[var(--accent-blue)] bg-[var(--accent-blue)] text-[#04101f]" : "border-[var(--card-border)]"}`}
                  >
                    <span className="block font-bold">vs {g.opponent}</span>
                    <span className={on ? "" : "text-[var(--muted-fg)]"}>
                      {dayText(g.day)} · scheduled {g.time} · game {g.gameNo}/{g.of}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
          <input className={`${input} mt-2`} value={opponent} maxLength={60} onChange={(e) => setOpponent(e.target.value)} placeholder="Opponent" aria-label="Opponent" />
        </>
      )}

      <h3 className="mt-4 text-sm font-semibold">Game day</h3>
      <div className="no-scrollbar -mx-4 mt-1.5 flex gap-1.5 overflow-x-auto px-4">
        {days.map((d) => (
          <button key={d.key} onClick={() => setDate(d.key)} className={`shrink-0 rounded-full border px-3 py-1 text-xs font-semibold ${date === d.key ? "border-[var(--accent-blue)] bg-[var(--accent-blue)] text-[#04101f]" : "border-[var(--card-border)]"}`}>
            {d.label}
          </button>
        ))}
        {!days.some((d) => d.key === date) && (
          <span className="shrink-0 rounded-full border border-[var(--accent-blue)] bg-[var(--accent-blue)] px-3 py-1 text-xs font-semibold text-[#04101f]">{dayText(date)}</span>
        )}
      </div>

      <h3 className="mt-4 text-sm font-semibold">Puck drop (CET)</h3>
      <div className="mt-1.5 flex flex-wrap gap-1.5">
        {PUCK_DROP_TIMES.map((t) => (
          <button key={t} onClick={() => setWhen(t)} className={`rounded-full border px-3 py-1 text-xs font-semibold ${when === t ? "border-[var(--accent-blue)] bg-[var(--accent-blue)] text-[#04101f]" : "border-[var(--card-border)]"}`}>
            {t.replace(" CET", "")}
          </button>
        ))}
      </div>
      <input className={`${input} mt-2`} value={when} maxLength={40} onChange={(e) => setWhen(e.target.value)} placeholder="20:00 CET" aria-label="Puck drop" />

      {/* The rink: forwards up top, D behind the blue line, the goalie in the crease. */}
      <div className="relative mt-3 overflow-hidden rounded-t-2xl rounded-b-[5rem] border-4 border-[#c9d6e3] bg-[#eef6fc] px-2 pt-3 pb-8 text-[#0b1628]">
        <div className="absolute inset-x-0 top-0 h-1.5 bg-[#d8323c]" aria-hidden />
        <div className="absolute inset-x-0 top-[38%] h-2 bg-[#2563c9]" aria-hidden />
        <div className="absolute bottom-5 left-1/2 h-7 w-16 -translate-x-1/2 rounded-t-full border-2 border-b-0 border-[#d8323c] bg-[#9cc9f2]" aria-hidden />
        <div className="relative grid grid-cols-3 gap-2">
          {(["LW", "C", "RW"] as const).map((k) => (
            <SlotPicker key={k} slot={k} pick={slots[k]} roster={choices} taken={inSlots} onChange={(p) => setSlots((s) => ({ ...s, [k]: p }))} />
          ))}
        </div>
        <div className="relative mt-10 grid grid-cols-2 gap-6 px-4">
          {(["LD", "RD"] as const).map((k) => (
            <SlotPicker key={k} slot={k} pick={slots[k]} roster={choices} taken={inSlots} onChange={(p) => setSlots((s) => ({ ...s, [k]: p }))} />
          ))}
        </div>
        <div className="relative mx-auto mt-5 w-1/2">
          <SlotPicker slot="G" pick={slots.G} roster={choices} taken={inSlots} onChange={(p) => setSlots((s) => ({ ...s, G: p }))} />
        </div>
      </div>
      <div className="mt-2 flex gap-3 text-xs font-semibold text-[var(--accent-blue)]">
        <button onClick={autoFill}>Auto-fill by usual position</button>
        {onDiscord.size > 0 && (
          <button onClick={() => setShowAll((v) => !v)} className="text-[var(--muted-fg)]">
            {showAll ? "Only our Discord" : "Show all players"}
          </button>
        )}
        <button onClick={() => (setSlots(emptySlots()), setBench([]))} className="text-[var(--muted-fg)]">Clear</button>
      </div>

      <h3 className="mt-4 text-sm font-semibold">Bench</h3>
      <div className="mt-1.5 flex flex-wrap gap-1.5">
        {choices
          .filter((p) => !inSlots.has(p.eaPlayerId))
          .slice(0, 16)
          .map((p) => {
            const on = bench.includes(p.eaPlayerId);
            return (
              <button
                key={p.eaPlayerId}
                disabled={!on && bench.length >= MAX_BENCH}
                onClick={() => setBench((b) => (on ? b.filter((x) => x !== p.eaPlayerId) : [...b, p.eaPlayerId]))}
                className={`rounded-full border px-3 py-1 text-xs font-semibold disabled:opacity-40 ${on ? "border-[var(--accent-blue)] bg-[var(--accent-blue)] text-[#04101f]" : "border-[var(--card-border)]"}`}
              >
                {p.name}
              </button>
            );
          })}
      </div>

      <h3 className="mt-4 text-sm font-semibold">Note (optional)</h3>
      <textarea className={`${input} mt-1.5`} rows={2} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Warm-up lobby opens 19:50" />

      {filled && (
        <>
          <h3 className="mt-4 text-sm font-semibold">Discord names</h3>
          <p className="text-xs text-[var(--muted-fg)]">
            The @name shows on the picture, but Discord only pings someone by their user ID. To get it: Discord → Settings → Advanced → turn on Developer Mode,
            then tap (or right-click) their profile → ⋯ → Copy User ID. Saved for next time.
          </p>
          <div className="mt-2 space-y-2">
            {people.map(({ label, pick }) => {
              const key = keyOf(pick);
              const h = handles[key];
              const name = pick.id === OTHER ? pick.other : byId.get(pick.id)?.name;
              return (
                <div key={`${label}-${key}`} className="rounded-xl bg-white/[0.03] p-2">
                  <div className="flex items-center justify-between gap-2 text-xs font-semibold">
                    <span>
                      <span className="text-[var(--accent-blue)]">{label}</span> {name}
                    </span>
                    {!/^\d{17,20}$/.test(h?.discordId ?? "") && <span className="font-normal text-[var(--muted-fg)]">no ping without ID</span>}
                  </div>
                  <div className="mt-1 grid grid-cols-2 gap-2">
                    <input className={input} value={h?.handle ? `@${h.handle}` : ""} onChange={(e) => setHandle(key, { handle: e.target.value.replace(/^@+/, "") })} placeholder="@discord name" aria-label={`Discord name for ${name}`} />
                    <input className={input} inputMode="numeric" value={h?.discordId ?? ""} onChange={(e) => setHandle(key, { discordId: e.target.value.trim() })} placeholder="User ID (ping)" aria-label={`Discord user ID for ${name}`} />
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}

      {preview && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={preview} alt="The lineup picture as it will look in Discord" className="mt-4 w-full rounded-xl" />
      )}

      <div className="mt-4 flex flex-wrap gap-2">
        <Button
          variant="outline"
          size="lg"
          disabled={!filled || previewing}
          onClick={() =>
            startPreview(async () => {
              const r = await previewLineup(lineup()).catch((e) => ({ status: "error" as const, detail: String(e) }));
              if (r.status === "ok") setImage({ sig, src: r.image });
              else setAnswer({ sig, ...r });
            })
          }
        >
          {previewing ? "Drawing…" : "👀 Preview picture"}
        </Button>
        <Button
          size="lg"
          disabled={!filled || posting || result?.status === "posted"}
          onClick={() =>
            startPost(async () => {
              const r = await postLineupAction(lineup()).catch((e) => ({ status: "error" as const, detail: `The site didn't answer: ${e instanceof Error ? e.message : e}` }));
              setAnswer({ sig, ...r });
            })
          }
        >
          {posting ? "Posting…" : "📣 Post to Discord"}
        </Button>
      </div>
      {result && (
        <p className="mt-2 text-sm" role="status">
          {MESSAGES[result.status]} {result.detail}
        </p>
      )}
    </div>
  );
}

function SlotPicker({ slot, pick, roster, taken, onChange }: { slot: SlotKey; pick: Pick; roster: LineupRosterPlayer[]; taken: Set<string>; onChange: (p: Pick) => void }) {
  const label = SLOTS.find((s) => s.key === slot)!.label;
  return (
    <label className="flex flex-col items-center">
      <span className={`flex size-9 items-center justify-center rounded-full border-[3px] bg-[#0b1628] text-xs font-black text-white ${slot === "G" ? "border-[#f5c542]" : slot.endsWith("D") ? "border-[#a78bfa]" : "border-[#5cc8ff]"}`}>{slot}</span>
      <select
        aria-label={label}
        value={pick.id}
        onChange={(e) => onChange({ id: e.target.value, other: pick.other })}
        className="mt-1 w-full truncate rounded-lg bg-[#0b1628] px-1.5 py-1.5 text-center text-xs font-semibold text-white"
      >
        <option value="">Open</option>
        {roster.map((p) => (
          <option key={p.eaPlayerId} value={p.eaPlayerId} disabled={taken.has(p.eaPlayerId) && p.eaPlayerId !== pick.id}>
            {p.name}
          </option>
        ))}
        <option value={OTHER}>Someone else…</option>
      </select>
      {pick.id === OTHER && (
        <input
          value={pick.other}
          maxLength={40}
          onChange={(e) => onChange({ id: OTHER, other: e.target.value })}
          placeholder="Gamertag"
          className="mt-1 w-full rounded-lg bg-[#0b1628] px-1.5 py-1 text-center text-xs text-white"
        />
      )}
    </label>
  );
}
