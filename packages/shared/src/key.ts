/**
 * The Key sort: a short list of the articles most worth opening, in three groups,
 * before everything else in Top order. Built by apps/worker/src/key.ts.
 */
export type KeyGroup = 'big' | 'likely' | 'last';

export const KEY_GROUPS: Record<KeyGroup, { title: string; sub: string }> = {
  big: { title: 'Big stories', sub: 'One article for each, however many sources ran it' },
  likely: { title: 'Likely for you', sub: 'From what you read in full, star and follow' },
  last: { title: 'Last chance', sub: 'Closest to what you read, and about to expire' },
};

/** How many of each at most: a list you can finish. */
export const KEY_MAX: Record<KeyGroup, number> = { big: 5, likely: 7, last: 3 };

export interface KeySortMark {
  group: KeyGroup;
  /** Why it's there, in a few words ("6 sources"). Empty when the row already says: a followed story, Likely interesting, its Expires tag. */
  why: string;
}
