// The lasting record of what was picked for you (item_picks, migration 0058): what,
// when, why and by which version of the rules. The flags on items come and go; these
// rows stay, so a change to the rules can be judged by what you then did with the picks.
// Written in the same batch as the flag itself, one row per new pick.

import { PICK_RULES, type AppSettings, type PickKind, type PickMarker } from '@newsletterapp/shared';
import { readJson, writeJson } from './ai';
import type { Env } from './env';
import { chunks, now } from './ids';

export interface Pick {
  id: string;
  why?: string | null;
  /** How close in meaning (0-1), when that's what picked it. */
  score?: number | null;
}

/** Records new picks. One picked before and dropped since counts as picked again, from its first date. */
export function pickStatements(env: Env, pick: Exclude<PickKind, 'news'>, picks: Pick[], at = now()): D1PreparedStatement[] {
  // 12 rows of 6 values stay under D1's 100 bound values a query.
  const out: D1PreparedStatement[] = [];
  for (let i = 0; i < picks.length; i += 12) {
    const part = picks.slice(i, i + 12);
    out.push(
      env.DB.prepare(
        `INSERT INTO item_picks (item_id, pick, rule, at, why, score) VALUES ${part.map(() => '(?, ?, ?, ?, ?, ?)').join(', ')}
         ON CONFLICT(item_id, pick) DO UPDATE SET off_at = NULL WHERE off_at IS NOT NULL`,
      ).bind(...part.flatMap((p) => [p.id, pick, PICK_RULES[pick], at, p.why ?? null, Number.isFinite(p.score) ? p.score! : null])),
    );
  }
  return out;
}

/** Notes that these are no longer picked. */
export function unpickStatements(env: Env, pick: Exclude<PickKind, 'news'>, ids: string[], at = now()): D1PreparedStatement[] {
  return chunks(ids).map((part) =>
    env.DB.prepare(`UPDATE item_picks SET off_at = ? WHERE pick = ? AND off_at IS NULL AND item_id IN (${part.map(() => '?').join(',')})`).bind(at, pick, ...part),
  );
}

const MARKERS_KEEP = 200;

/** Settings that change what gets picked, in words, for the markers on later charts. */
function pickSettings(s: AppSettings): Record<string, string> {
  return {
    'Expiring news': s.expiry.mode === 'off' ? 'off' : `${s.expiry.mode}, after ${s.expiry.days} days`,
    'Top sort leans towards': s.tuning.topLean,
    'Likely interesting shows': `${s.tuning.likelyShare}%`,
    'Hide Probably not for you': s.tuning.hideUnlikely ? 'on' : 'off',
  };
}

/** After Settings are saved: a dated note of each change to what gets picked (one write, only when one did). */
export async function noteRuleChanges(env: Env, before: AppSettings, after: AppSettings): Promise<void> {
  const was = pickSettings(before);
  const is = pickSettings(after);
  const at = now();
  const notes: PickMarker[] = Object.keys(is)
    .filter((k) => is[k] !== was[k])
    .map((k) => ({ at, what: `${k}: ${was[k]} to ${is[k]}` }));
  if (!notes.length) return;
  const kept = (await readJson<PickMarker[]>(env, 'pick_markers')) ?? [];
  await writeJson(env, 'pick_markers', [...kept, ...notes].slice(-MARKERS_KEEP));
}
