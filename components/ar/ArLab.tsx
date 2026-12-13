"use client";

// AR test bench, two games:
//  - Hockey: a small rink (boards, net, cones, puck and a stick you control) placed in the room.
//  - Golf: hit a ball across a real field, walk to it, hole out (WebXR only: it tracks you walking).
// Self-contained: it only needs react, three and lucide-react, so the components/ar folder can move
// to its own repo later.
import { ArrowUp, Box, Camera, Crosshair, Flag, Footprints, Maximize2, RotateCcw, Smartphone, X } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { CONES } from "./drill";
import { CLUB_ORDER, CLUBS, type ClubId, COURSES, type CourseId, putterMax } from "./golf";
import type { GolfHandle, GolfView } from "./golfRuntime";
import type { Handle, Status, View } from "./runtime";

type Runtime = typeof import("./runtime");

type Kind = "webxr" | "camera" | "golf";
type Game = "hockey" | "golf";
type Support = { webxr: boolean; quickLook: boolean };
const SCALES = [
  { s: 1, label: "Floor" },
  { s: 0.45, label: "Table" },
];

const loadRuntime = () => import("./runtime");

export function ArLab() {
  const [support, setSupport] = useState<Support | null>(null);
  const [running, setRunning] = useState<Kind | null>(null);
  const [status, setStatus] = useState<Status>("searching");
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [noCamera, setNoCamera] = useState(false);
  const [scale, setScale] = useState(0);
  const [busy, setBusy] = useState(false);
  const host = useRef<HTMLDivElement>(null);
  const overlay = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const handle = useRef<Handle | null>(null);
  const runtime = useRef<Runtime | null>(null);
  const [game, setGame] = useState<Game>("hockey");
  const [courseId, setCourseId] = useState<CourseId>("park");
  const [golfView, setGolfView] = useState<GolfView | null>(null);
  const golf = useRef<GolfHandle | null>(null);

  useEffect(() => {
    let live = true;
    void loadRuntime().then(async (r) => {
      runtime.current = r;
      const webxr = await r.webxrSupported();
      if (live) setSupport({ webxr, quickLook: r.quickLookSupported() });
    });
    return () => {
      live = false;
      handle.current?.stop();
      handle.current = null;
      golf.current?.stop();
      golf.current = null;
    };
  }, []);

  const finish = () => {
    handle.current = null;
    golf.current = null;
    setRunning(null);
    setView(null);
    setGolfView(null);
    setNoCamera(false);
  };

  const start = async (kind: Kind) => {
    setError(null);
    // iOS only grants motion access straight from a tap, so ask before anything else is awaited.
    const r = runtime.current;
    if (!r) return;
    if (kind === "camera") await r.askMotion();
    flushSync(() => {
      setRunning(kind);
      setStatus(kind === "webxr" ? "searching" : "playing");
      setScale(0);
    });
    const common = { host: host.current!, overlay: overlay.current!, onStatus: setStatus, onView: setView, best: r.readBest() };
    try {
      if (kind === "golf") {
        const { startGolf } = await import("./golfRuntime");
        const length = COURSES.find((c) => c.id === courseId)!.length;
        golf.current = await startGolf({ host: host.current!, overlay: overlay.current!, length, onStatus: setStatus, onView: setGolfView, onEnd: finish });
      } else if (kind === "webxr") {
        handle.current = await r.startWebXR({ ...common, onEnd: finish });
      } else {
        const h = await r.startCamera({ ...common, video: video.current! });
        handle.current = h;
        setNoCamera(!h.hasCamera);
      }
    } catch (e) {
      finish();
      setError(e instanceof Error ? e.message : "Could not start AR");
    }
  };

  const stop = () => {
    if (running === "golf") return golf.current ? golf.current.stop() : finish();
    const h = handle.current;
    if (!h) return finish();
    h.stop();
    if (running === "camera") finish(); // WebXR calls finish when its session ends
  };

  const quickLook = async () => {
    setBusy(true);
    setError(null);
    try {
      await (runtime.current ?? (await loadRuntime())).openQuickLook();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not open Quick Look");
    } finally {
      setBusy(false);
    }
  };

  const nextScale = () => {
    const i = (scale + 1) % SCALES.length;
    setScale(i);
    handle.current?.setScale(SCALES[i].s);
  };

  return (
    <>
      {!running && (
        <Intro
          support={support}
          error={error}
          busy={busy}
          game={game}
          onGame={setGame}
          courseId={courseId}
          onCourse={setCourseId}
          onStart={start}
          onQuickLook={quickLook}
        />
      )}
      <div className={running ? "fixed inset-0 z-[60] overflow-hidden bg-[#03060d] select-none" : "hidden"}>
        <video ref={video} playsInline muted className={running === "camera" && !noCamera ? "absolute inset-0 h-full w-full object-cover" : "hidden"} />
        <div ref={host} className="absolute inset-0" />
        {/* The overlay is the touch surface for the stick in both modes (and the WebXR DOM overlay). */}
        <div ref={overlay} className="absolute inset-0 touch-none text-white" style={{ touchAction: "none" }}>
          {running === "golf" && (
            <GolfHud
              status={status}
              view={golfView}
              length={COURSES.find((c) => c.id === courseId)!.length}
              onExit={stop}
              onClub={(c) => golf.current?.setClub(c)}
              onDrop={() => golf.current?.drop()}
              onNext={() => golf.current?.next()}
            />
          )}
          {running && running !== "golf" && (
            <Hud
              kind={running}
              status={status}
              view={view}
              noCamera={noCamera}
              scaleLabel={SCALES[scale].label}
              onExit={stop}
              onReset={() => handle.current?.reset()}
              onScale={nextScale}
              onPlace={() => (running === "webxr" ? handle.current?.replace?.() : handle.current?.recenter?.())}
            />
          )}
        </div>
      </div>
    </>
  );
}

function Intro(p: {
  support: Support | null;
  error: string | null;
  busy: boolean;
  game: Game;
  onGame: (g: Game) => void;
  courseId: CourseId;
  onCourse: (c: CourseId) => void;
  onStart: (k: Kind) => void;
  onQuickLook: () => void;
}) {
  const { support, error, busy, game } = p;
  const chip = (on: boolean) =>
    "rounded-full border px-3 py-1.5 text-sm font-semibold transition-colors " +
    (on ? "border-[var(--accent-blue)] bg-[rgba(92,200,255,0.15)] text-white" : "border-[var(--card-border)] text-[var(--muted-fg)]");
  return (
    <div className="space-y-4 pt-2">
      <div>
        <p className="text-xs font-semibold tracking-widest text-[var(--accent-blue)] uppercase">Only you can see this tab</p>
        <h1 className="mt-1 text-2xl font-bold">AR lab</h1>
        <div className="mt-3 flex gap-2">
          <button type="button" className={chip(game === "hockey")} onClick={() => p.onGame("hockey")}>
            Hockey rink
          </button>
          <button type="button" className={chip(game === "golf")} onClick={() => p.onGame("golf")}>
            Golf
          </button>
        </div>
      </div>

      {game === "hockey" ? (
        <>
          <p className="text-sm text-[var(--muted-fg)]">
            A small practice rink in your room: boards, a net, four cones, a puck and your stick. Drag a finger on the ice to stickhandle. Weave the cones on alternating sides
            (follow the blue dots), then score.
          </p>
          {support === null ? (
            <p className="text-sm text-[var(--muted-fg)]">Checking what this phone can do…</p>
          ) : (
            <div className="space-y-3">
              {support.webxr && (
                <Choice icon={<Box className="size-5" />} title="Start AR" hint="Finds your floor and pins the rink to it, so you can walk around it." onClick={() => p.onStart("webxr")} primary />
              )}
              {support.quickLook && (
                <Choice
                  icon={<Smartphone className="size-5" />}
                  title={busy ? "Building the model…" : "View in AR (Quick Look)"}
                  hint="Apple's AR viewer pins the rink to your floor. Look only, no playing."
                  onClick={p.onQuickLook}
                  primary={!support.webxr}
                  disabled={busy}
                />
              )}
              <Choice
                icon={<Camera className="size-5" />}
                title="Play over the camera"
                hint={support.webxr ? "The rink floats over the camera view and turns with the phone." : "The rink sits over the camera view and turns with the phone. Works on iPhone."}
                onClick={() => p.onStart("camera")}
                primary={!support.webxr && !support.quickLook}
              />
            </div>
          )}
          <p className="text-xs text-[var(--muted-fg)]">
            Full AR (pinned to the floor, playable) runs in Chrome on Android. iPhone browsers don&apos;t offer WebXR, so on iPhone use Quick Look to see it on your floor and camera
            mode to play.
          </p>
        </>
      ) : (
        <>
          <p className="text-sm text-[var(--muted-fg)]">
            Go outside. Tap the grass to set your tee and a flag appears down the field, in the direction you&apos;re facing. Face where you want to hit, pull a finger back down the
            screen for power (slide sideways to fine-tune the aim) and let go. Then walk to your ball: a glowing beacon and an arrow lead you there.
          </p>
          <div>
            <p className="mb-2 text-xs font-semibold tracking-wide text-[var(--muted-fg)] uppercase">How much space do you have?</p>
            <div className="flex flex-wrap gap-2">
              {COURSES.map((c) => (
                <button key={c.id} type="button" className={chip(p.courseId === c.id)} onClick={() => p.onCourse(c.id)}>
                  {c.label} · {c.length} m
                </button>
              ))}
            </div>
          </div>
          {support === null ? (
            <p className="text-sm text-[var(--muted-fg)]">Checking what this phone can do…</p>
          ) : support.webxr ? (
            <Choice icon={<Flag className="size-5" />} title="Start golf" hint="A full drive carries about the course length. Watch your step while you look at the phone." onClick={() => p.onStart("golf")} primary />
          ) : (
            <p className="rounded-xl border border-[var(--card-border)] p-3 text-sm text-[var(--muted-fg)]">
              Golf needs full AR so the phone can follow you as you walk to your ball. That works in Chrome on Android; iPhone browsers don&apos;t support it yet.
            </p>
          )}
        </>
      )}
      {error && <p className="rounded-xl border border-red-500/40 bg-red-500/10 p-3 text-sm text-red-200">{error}</p>}
    </div>
  );
}

const meters = (m: number) => (m < 10 ? `${m.toFixed(1)} m` : `${Math.round(m)} m`);
const signed = (n: number) => (n === 0 ? "E" : n > 0 ? `+${n}` : `${n}`);

function GolfHud(p: {
  status: Status;
  view: GolfView | null;
  length: number;
  onExit: () => void;
  onClub: (c: ClubId) => void;
  onDrop: () => void;
  onNext: () => void;
}) {
  const v = p.view;
  const btn = "pointer-events-auto flex items-center gap-1.5 rounded-full bg-black/55 px-3 py-2 text-xs font-semibold backdrop-blur";
  const far = v && (v.phase === "rest" || v.phase === "rolling") && !v.canHit;
  const ahead = v && Math.abs(v.bearing) < 20;
  const hint =
    p.status === "searching"
      ? "Point at the ground and move the phone slowly"
      : p.status === "place"
        ? "Tap the ground to set your tee"
        : !v
          ? null
          : v.phase === "flying" || v.phase === "rolling"
            ? null
            : v.phase === "holed"
              ? null
              : v.canHit && v.power === null
                ? "Face your target, pull a finger down the screen and let go"
                : v.power !== null
                  ? `Power ${Math.round(v.power * 100)}% · slide sideways to aim`
                  : null;
  return (
    <div className="flex h-full flex-col justify-between p-3" style={{ paddingTop: "max(env(safe-area-inset-top), 12px)", paddingBottom: "max(env(safe-area-inset-bottom), 12px)" }}>
      <div className="flex items-start justify-between gap-2">
        <button type="button" onClick={p.onExit} className={btn} aria-label="Exit AR">
          <X className="size-4" /> Exit
        </button>
        {v && (
          <div className="rounded-2xl bg-black/55 px-3 py-2 text-right backdrop-blur">
            <div className="text-xs text-white/70">
              Hole {v.hole} · Par {v.par}
            </div>
            <div className="font-mono text-xl font-bold tabular-nums">
              {v.strokes} {v.strokes === 1 ? "shot" : "shots"}
            </div>
            <div className="text-[11px] text-white/70">
              Pin {meters(v.toPin)}
              {v.holes > 0 ? ` · Round ${signed(v.toPar)}` : ""}
            </div>
          </div>
        )}
      </div>

      {/* Finder: where's my ball? */}
      {v && far && (
        <div className="flex flex-col items-center gap-1 self-center">
          <ArrowUp className="size-14 drop-shadow-[0_2px_6px_rgba(0,0,0,0.7)]" style={{ transform: `rotate(${v.bearing}deg)`, color: ahead ? "#2fd36b" : "#5cc8ff" }} />
          <div className="flex items-center gap-1.5 rounded-full bg-black/55 px-3 py-1.5 text-sm font-semibold backdrop-blur">
            <Footprints className="size-4" /> Your ball · {meters(v.toBall)}
          </div>
          {v.lastShot !== null && <div className="text-[11px] text-white/80 drop-shadow">Last shot {meters(v.lastShot)}</div>}
        </div>
      )}

      <div className="flex flex-col items-center gap-3">
        {v?.phase === "holed" && (
          <div className="pointer-events-auto flex flex-col items-center gap-2 rounded-2xl bg-emerald-600/90 px-5 py-3 text-center shadow-lg">
            <div className="text-2xl font-black">{v.result}</div>
            <div className="text-xs">
              {v.strokes} {v.strokes === 1 ? "shot" : "shots"} on a par {v.par} · Round {signed(v.toPar)}
            </div>
            <button type="button" onClick={p.onNext} className="rounded-full bg-white px-4 py-2 text-sm font-bold text-emerald-800">
              Next hole
            </button>
          </div>
        )}
        {v?.power != null && (
          <div className="h-3 w-56 overflow-hidden rounded-full bg-black/55">
            <div className="h-full rounded-full" style={{ width: `${v.power * 100}%`, background: v.power > 0.9 ? "#e0303a" : v.power > 0.6 ? "#ffd23f" : "#2fd36b" }} />
          </div>
        )}
        {hint && <p className="max-w-xs rounded-full bg-black/55 px-4 py-2 text-center text-xs backdrop-blur">{hint}</p>}
        {v && v.phase === "rest" && (
          <div className="flex flex-wrap justify-center gap-1.5">
            {CLUB_ORDER.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => p.onClub(c)}
                className={"pointer-events-auto rounded-full px-3 py-2 text-xs font-semibold backdrop-blur " + (v.club === c ? "bg-[var(--accent-blue)] text-[#03060d]" : "bg-black/55 text-white")}
              >
                {CLUBS[c].label}
                <span className="ml-1 opacity-70">{Math.round(c === "putter" ? putterMax(p.length) : p.length * CLUBS[c].reach)}m</span>
              </button>
            ))}
          </div>
        )}
        {v && v.phase === "rest" && !v.canHit && (
          <button type="button" onClick={p.onDrop} className={btn}>
            <RotateCcw className="size-4" /> Lost it? Drop a ball here (+1)
          </button>
        )}
      </div>
    </div>
  );
}

function Choice({ icon, title, hint, onClick, primary, disabled }: { icon: ReactNode; title: string; hint: string; onClick: () => void; primary?: boolean; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={
        "flex w-full items-start gap-3 rounded-2xl border p-4 text-left transition-colors disabled:opacity-60 " +
        (primary ? "border-[var(--accent-blue)] bg-[rgba(92,200,255,0.12)]" : "border-[var(--card-border)] bg-[var(--card)]")
      }
    >
      <span className="mt-0.5 text-[var(--accent-blue)]">{icon}</span>
      <span>
        <span className="block font-semibold">{title}</span>
        <span className="block text-sm text-[var(--muted-fg)]">{hint}</span>
      </span>
    </button>
  );
}

const fmt = (t: number) => `${t.toFixed(1)}s`;

function Hud(p: {
  kind: Kind;
  status: Status;
  view: View | null;
  noCamera: boolean;
  scaleLabel: string;
  onExit: () => void;
  onReset: () => void;
  onScale: () => void;
  onPlace: () => void;
}) {
  const v = p.view;
  const hint =
    p.status === "searching"
      ? "Point at the floor and move the phone slowly"
      : p.status === "place"
        ? "Tap to place the rink"
        : !v || v.phase === "ready"
          ? "Drag on the ice to move your stick. Carry the puck over the blue line to start"
          : null;
  const btn = "pointer-events-auto flex items-center gap-1.5 rounded-full bg-black/55 px-3 py-2 text-xs font-semibold backdrop-blur";
  return (
    <div className="flex h-full flex-col justify-between p-3" style={{ paddingTop: "max(env(safe-area-inset-top), 12px)", paddingBottom: "max(env(safe-area-inset-bottom), 12px)" }}>
      <div className="flex items-start justify-between gap-2">
        <button type="button" onClick={p.onExit} className={btn} aria-label="Exit AR">
          <X className="size-4" /> Exit
        </button>
        {p.status === "playing" && v && (
          <div className="rounded-2xl bg-black/55 px-3 py-2 text-right backdrop-blur">
            <div className="font-mono text-xl font-bold tabular-nums">{v.phase === "running" ? fmt(v.time) : v.last ? fmt(v.last.time) : "0.0s"}</div>
            <div className="mt-1 flex justify-end gap-1">
              {v.cones.map((c, i) => (
                <span key={i} className={"size-2.5 rounded-full " + (c === "ok" ? "bg-green-400" : c === "miss" ? "bg-red-500" : "bg-orange-400/70")} />
              ))}
            </div>
            <div className="mt-1 text-[10px] text-white/70">Best clean {v.best ? fmt(v.best) : "–"} · Goals {v.goals}</div>
          </div>
        )}
      </div>

      <div className="flex flex-col items-center gap-3">
        {v?.phase === "goal" && (
          <div className="rounded-2xl bg-red-600/85 px-5 py-3 text-center shadow-lg">
            <div className="text-2xl font-black tracking-wide">GOAL!</div>
            {v.last && (
              <div className="text-xs">
                {fmt(v.last.time)} · {v.last.clean}/{CONES.length} cones clean
                {v.last.clean === CONES.length && v.best === v.last.time ? " · new best" : ""}
              </div>
            )}
          </div>
        )}
        {hint && <p className="max-w-xs rounded-full bg-black/55 px-4 py-2 text-center text-xs backdrop-blur">{hint}</p>}
        {p.noCamera && <p className="text-center text-[11px] text-white/60">No camera here, so the rink is shown on its own.</p>}
        {p.status === "playing" && (
          <div className="flex flex-wrap justify-center gap-2">
            <button type="button" onClick={p.onReset} className={btn}>
              <RotateCcw className="size-4" /> Reset puck
            </button>
            <button type="button" onClick={p.onScale} className={btn}>
              <Maximize2 className="size-4" /> {p.scaleLabel}
            </button>
            <button type="button" onClick={p.onPlace} className={btn}>
              <Crosshair className="size-4" /> {p.kind === "webxr" ? "Move rink" : "Recenter"}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
