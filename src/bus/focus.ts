// The round as a short task between two App Focus sessions (SPEC §5.8.1): Plantes reads App Focus's
// hub/focus/session_fin on the hub's bus, and after a finished session (`completed`) proposes the home's round as the
// break's task on hub/plantes/pause, with its plants and an estimate of its minutes. App Focus shows it (its own item);
// Plantes only proposes. Nothing is sent when the round is empty.
import type { Store } from "../store/store.ts";
import { roundData, type BusLink, type Round } from "./link.ts";

/** App Focus's session_fin v1 data (hub-apps docs/bus.md), the fields Plantes reads. */
export interface FocusEnd {
  sessionId: string;
  minutes: number;
  outcome: string;
  eventId?: string;
  endedAt?: string;
}

/** The catalogue's plantes/pause v1 data: the round proposed for the break after a focus session. */
export interface Pause extends Round {
  /** The focus session it follows. */
  sessionId: string;
  /** About a minute a plant, 2 to 15. */
  minutes: number;
}

/** Minutes a round takes: about one a plant, at least 2, at most 15. */
export const roundMinutes = (plants: number): number => Math.min(15, Math.max(2, plants));

/** Whether a session_fin's data is one Plantes acts on: a finished session (`completed`), with its id. */
export function isFinished(d: unknown): d is FocusEnd {
  if (!d || typeof d !== "object") return false;
  const o = d as Record<string, unknown>;
  return typeof o.sessionId === "string" && o.sessionId !== "" && o.outcome === "completed";
}

/** The pause to propose after `end`, from the round: null when nothing is due. */
export function pauseFor(round: Round, end: FocusEnd): Pause | null {
  if (!round.aVerifier) return null;
  return { ...round, sessionId: end.sessionId, minutes: roundMinutes(round.aVerifier) };
}

export interface FocusLink {
  /** Handles one session_fin's data (what the subscription calls); resolves once done. */
  handle(data: unknown): Promise<void>;
  stop(): void;
}

/**
 * Listens to App Focus's session ends and proposes the home's round after each finished one. A session is handled
 * once (QoS 1 may deliver twice: its eventId, else its sessionId, is remembered).
 */
export function startFocusLink({ store, bus, log = () => {} }: {
  store: Pick<Store, "homeHousehold" | "round">;
  bus: BusLink;
  log?: (line: string) => void;
}): FocusLink {
  const seen: string[] = [];
  async function handle(data: unknown): Promise<void> {
    if (!isFinished(data)) return;
    const key = data.eventId || data.sessionId;
    if (seen.includes(key)) return;
    seen.push(key);
    if (seen.length > 100) seen.shift();
    const home = await store.homeHousehold();
    if (!home) return;
    const pause = pauseFor(roundData(await store.round(home)), data);
    if (pause) await bus.pause(pause);
  }
  const off = bus.onFocusEnd((d) => {
    handle(d).catch((e: unknown) => log(`plantes bus: the pause not proposed (${e instanceof Error ? e.message : String(e)})`));
  });
  return { handle, stop: off };
}
