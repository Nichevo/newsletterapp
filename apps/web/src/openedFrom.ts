import { OPEN_PLACE_RE, type ItemSort, type ItemView } from '@newsletterapp/shared';

// Where the next article is opened from, sent with its "open" event so the sorts
// and picks can be judged later by what gets read from them. Pages note their place
// as they show; Previous / Next in the reader keep it. Kept in sessionStorage so a
// reload of an article still knows.

const KEY = 'opened:from';

export function setOpenedFrom(place: string | null) {
  try {
    if (place && OPEN_PLACE_RE.test(place)) sessionStorage.setItem(KEY, place);
    else sessionStorage.removeItem(KEY);
  } catch {
    // storage blocked: opens just don't say where from
  }
}

/** An article opened with nothing before it came from a link (a notification, a bookmark, another app). */
export function openedFrom(): string {
  try {
    return sessionStorage.getItem(KEY) ?? 'link';
  } catch {
    return 'link';
  }
}

/** The inbox lists say which view and sort: "inbox:top", "unread:newest". */
export const inboxPlace = (view: ItemView, sort: ItemSort) => `${view}:${sort}`;

/** The place a page stands for; null for the inbox lists, which say so themselves, and pages with no articles. */
export function placeOf(path: string): string | null {
  const first = path.split('/')[1] ?? '';
  if (path === '/review/day' || path.startsWith('/review/day/')) return 'catch-up';
  if (path.startsWith('/saved/')) return path === '/saved/interesting' ? null : 'saved-lists';
  if (first === 'review') return 'review';
  if (first === 'story') return 'story';
  if (first === 'tag' || first === 'tags') return 'tag';
  if (first === 'search') return 'search';
  if (first === 'expired') return 'expired';
  if (first === 'source') return 'source';
  if (first === 'stats' || first === 'study' || first === 'studies' || first === 'link') return 'stats';
  return null;
}
