// How you treat each source: how many of its articles have been looked at or skipped,
// and how many you read in full. Worked out once a day over the last 90 days and kept
// as one saved record, so the Top sort, the catch-up and expiring news all go by the
// same figures for one row read.

import { depthTotal, depthValue } from '@newsletterapp/shared';
import { readJson, writeJson } from './ai';
import { depthBySource } from './depth';
import type { Env } from './env';
import { now } from './ids';

const DAY = 86_400_000;
const HABIT_DAYS = 90;
const KEY = 'source_habits';

export interface SourceHabit {
  /** Articles that count: looked at, skipped, or left unread for two weeks. */
  rated: number;
  full: number;
  skipped: number;
  notInterested: number;
  /** 0 (always skip it) to 1 (keep or read nearly everything); null when too new to judge. */
  affinity: number | null;
}

type Stored = { at: number; sources: Record<string, [rated: number, full: number, skipped: number, notInterested: number, affinity: number | null]> };

/** Every source's habit. Worked out again when the saved one is a day old. */
export async function sourceHabits(env: Env, at = now()): Promise<Map<string, SourceHabit>> {
  let saved = await readJson<Stored>(env, KEY);
  if (!saved || at - saved.at >= DAY) {
    saved = { at, sources: {} };
    for (const [id, r] of await depthBySource(env, at - HABIT_DAYS * DAY, at)) {
      const rated = depthTotal(r.depth);
      const value = rated < 2 ? null : Math.round(Math.max(0, Math.min(1, (depthValue(r.depth) ?? 0) / 100)) * 1000) / 1000;
      saved.sources[id] = [rated, r.depth.article + r.depth.kept, r.depth.skipped + r.depth.not_interested, r.depth.not_interested, value];
    }
    await writeJson(env, KEY, saved);
  }
  return new Map(
    Object.entries(saved.sources).map(([id, [rated, full, skipped, notInterested, affinity]]) => [id, { rated, full, skipped, notInterested, affinity }]),
  );
}

/** A source you read past the headline this rarely (of 10+ rated) is one you only skim. */
const HEADLINE_ONLY_FULL = 0.05;
const HEADLINE_ONLY_RATED = 10;
/** Read in full at least this often (of 4+ rated): one you usually read. */
const OFTEN_FULL = 0.4;
const OFTEN_RATED = 4;

/** Only ever skimmed (Techmeme): its Likely interesting flags don't mean you'll read it. */
export const headlineOnly = (h: SourceHabit | undefined): boolean => !!h && h.rated >= HEADLINE_ONLY_RATED && h.full / h.rated < HEADLINE_ONLY_FULL;

export const oftenReadInFull = (h: SourceHabit | undefined): boolean => !!h && h.rated >= OFTEN_RATED && h.full / h.rated >= OFTEN_FULL;
