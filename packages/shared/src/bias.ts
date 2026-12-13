// Lean and establishment ratings (verity.news style). Each source is rated by the
// PC's model on two 1-5 scales from its recent posts: lean (1 left .. 5 right, on
// the US scale for every outlet) and establishment (1 anti .. 5 pro). Your own say
// always wins. Articles about politics and society also get a hint of their own,
// written with the summary. Shared by the Worker, the PC helper and the web app.

export type LeanSide = 'left' | 'centre' | 'right';
export type EstabSide = 'anti' | 'middle' | 'pro';

/** Below this is the left (or anti) side, above BIAS_HIGH the right (or pro) side. */
export const BIAS_LOW = 2.4;
export const BIAS_HIGH = 3.6;
/** An article tilts further than its source when it is this far from the source's rating. */
export const BIAS_TILT = 1;
/** A story needs this many rated sources before a blind spot is called. */
export const BLIND_SPOT_MIN = 3;
/** The PC rates a source again after this many days. */
export const BIAS_RERATE_DAYS = 90;
/** A source needs this many summarised posts before the PC rates it. */
export const BIAS_MIN_POSTS = 3;

export const leanSide = (v: number): LeanSide => (v <= BIAS_LOW ? 'left' : v >= BIAS_HIGH ? 'right' : 'centre');
export const estabSide = (v: number): EstabSide => (v <= BIAS_LOW ? 'anti' : v >= BIAS_HIGH ? 'pro' : 'middle');

export function leanLabel(v: number): string {
  if (v < 1.8) return 'Left';
  if (v <= BIAS_LOW) return 'Centre-left';
  if (v < BIAS_HIGH) return 'Centre';
  if (v <= 4.2) return 'Centre-right';
  return 'Right';
}

export function estabLabel(v: number): string {
  if (v < 1.8) return 'Anti-establishment';
  if (v <= BIAS_LOW) return 'Leans anti-establishment';
  if (v < BIAS_HIGH) return 'Neither pro nor anti';
  if (v <= 4.2) return 'Leans pro-establishment';
  return 'Pro-establishment';
}

export const LEAN_SIDES: LeanSide[] = ['left', 'centre', 'right'];
export const ESTAB_SIDES: EstabSide[] = ['anti', 'middle', 'pro'];
export const SIDE_NAMES: Record<LeanSide | EstabSide, string> = {
  left: 'Left',
  centre: 'Centre',
  right: 'Right',
  anti: 'Anti-establishment',
  middle: 'Neither pro nor anti',
  pro: 'Pro-establishment',
};

/** Settings > PC helper and AI > Bias and establishment. */
export interface BiasSettings {
  /** Rate sources on the PC and show the ratings. */
  enabled: boolean;
  /** Ask for a hint on each article about politics or society, with its summary. */
  articleHints: boolean;
  /** Two small dots beside the source name on inbox rows. */
  inboxDots: boolean;
}

export const DEFAULT_BIAS_SETTINGS: BiasSettings = { enabled: true, articleHints: true, inboxDots: true };

/** Every rated, political source: [lean, estab] in use (yours, else the PC's). For dots and splits. */
export interface BiasMap {
  settings: BiasSettings;
  sources: Record<string, [number, number]>;
}

export interface SourceBiasDetail {
  settings: BiasSettings;
  /** not_rated: too few posts yet. waiting: queued for the PC. */
  status: 'not_rated' | 'waiting' | 'rated' | 'failed';
  /** In use: yours, else the PC's. null political = not known yet. */
  political: boolean | null;
  lean: number | null;
  estab: number | null;
  ai: {
    political: boolean;
    lean: number | null;
    estab: number | null;
    conf: string | null;
    why: string | null;
    model: string | null;
    posts: number | null;
    ratedAt: number;
  } | null;
  you: { political: boolean | null; lean: number | null; estab: number | null };
  ref: { lean: number; name: string } | null;
  /** The average of its articles' own hints. */
  articles: { n: number; lean: number | null; estab: number | null };
  error: string | null;
}

/** Your say on a source; null clears that part (back to the PC's). */
export interface SourceBiasInput {
  political?: boolean | null;
  lean?: number | null;
  estab?: number | null;
}

/** The reader's hint for one article. */
export interface ItemBiasHint {
  lean: number;
  estab: number;
  why: string | null;
  loaded: string[];
  /** Article minus source, when the source is rated. */
  tilt: { lean: number | null; estab: number | null };
  wrong: boolean;
  model: string | null;
}

// ---------- The PC's side ----------

export interface BiasSourceJob {
  sourceId: string;
  name: string;
  url: string | null;
  prompt: string;
  /** Recent posts: headline and summary. */
  posts: { subject: string; summary: string | null }[];
}

export interface BiasSourceResult {
  sourceId: string;
  ok: boolean;
  provider: string;
  model: string;
  seconds: number;
  watts?: number;
  political?: boolean;
  lean?: number;
  estab?: number;
  conf?: string;
  why?: string;
  /** How many posts it read. */
  posts?: number;
  error?: string;
}

/** What the summary JSON carries when the article hint is asked for. */
export interface AiBiasOutput {
  political: boolean;
  lean: number;
  establishment: number;
  why: string;
  loaded: string[];
}

// ---------- Statistics > Balance ----------

export type BalanceDays = 7 | 30 | 90;
export const BALANCE_DAYS: BalanceDays[] = [7, 30, 90];

/** Three shares that add up to the total, in LEAN_SIDES or ESTAB_SIDES order. */
export type Split3 = [number, number, number];

export interface BalanceStats {
  days: BalanceDays;
  /** Items that arrived in the period from rated political sources, and how much of them you read (weighted). */
  arrived: number;
  read: number;
  /** Items from sources not rated yet, and from Not political sources. */
  notRated: number;
  notPolitical: number;
  lean: { arrived: Split3; read: Split3 };
  estab: { arrived: Split3; read: Split3 };
  /** Weighted averages: your centre of gravity, and the inbox's. */
  centre: { arrived: { lean: number; estab: number } | null; read: { lean: number; estab: number } | null };
  /** Points for the compass, on a half-point grid. */
  cloud: { lean: number; estab: number; arrived: number; read: number }[];
  /** The last 12 weeks of reading (weighted), oldest first. */
  weeks: { start: number; lean: Split3; estab: Split3 }[];
  /** Sources that make up the biggest share of each side of your reading. */
  pulls: { sourceId: string; name: string; lean: number; estab: number; side: LeanSide | EstabSide; share: number }[];
  categories: { name: string; lean: Split3; estab: Split3 }[];
  /** Recent stories covered only by one side. */
  blindSpots: { storyId: string; title: string; lastAt: number; missing: string; sources: number }[];
}

/** How much a level of reading counts (DEPTH_LEVELS order: not interested, skipped, glanced, summary, article, kept). */
export const BALANCE_WEIGHTS = [0, 0, 0.25, 0.5, 1, 1] as const;

/** A story's blind spot from the ratings of its sources, or null when both sides cover it (or too few are rated). */
export function blindSpot(ratings: [number, number][]): string | null {
  if (ratings.length < BLIND_SPOT_MIN) return null;
  const lean = new Set(ratings.map(([l]) => leanSide(l)));
  const estab = new Set(ratings.map(([, e]) => estabSide(e)));
  const missing: string[] = [];
  if (!lean.has('left') && lean.has('right')) missing.push('no left-leaning sources');
  if (!lean.has('right') && lean.has('left')) missing.push('no right-leaning sources');
  if (!estab.has('anti') && estab.has('pro')) missing.push('no anti-establishment sources');
  if (!estab.has('pro') && estab.has('anti')) missing.push('no pro-establishment sources');
  return missing.length ? missing.join(', ') : null;
}
