import type { NewsStory } from '@newsletterapp/shared';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { relativeTime } from '../format';
import { count, ms, topicName, webUrl } from '../news';

/** A story's picture, straight from the outlet's site; one that won't load leaves no gap. */
export function NewsPicture({ url, className, eager }: { url: string | null; className: string; eager?: boolean }) {
  const [failed, setFailed] = useState(false);
  const src = webUrl(url);
  if (!src || failed) return null;
  return (
    <img
      className={className}
      src={src}
      alt=""
      loading={eager ? 'eager' : 'lazy'}
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      // Some sites answer with a 1x1 spacer instead of the picture.
      onLoad={(e) => e.currentTarget.naturalWidth < 60 && setFailed(true)}
    />
  );
}

/** Left, centre and right outlets as one bar; the same colours as leanings everywhere else in the app. */
export function LeanBar({ story, wide }: { story: NewsStory; wide?: boolean }) {
  const { left = 0, centre = 0, right = 0 } = story.leaning?.lean ?? {};
  if (left + centre + right === 0) return null;
  return (
    <span className={`leanbar ${wide ? 'leanbar--wide' : ''}`} role="img" aria-label={`${left} left, ${centre} centre, ${right} right`}>
      {left > 0 && <span style={{ flexGrow: left, background: 'var(--bias-left)' }} />}
      {centre > 0 && <span style={{ flexGrow: centre, background: 'var(--bias-centre)' }} />}
      {right > 0 && <span style={{ flexGrow: right, background: 'var(--bias-right)' }} />}
    </span>
  );
}

/** A small line of daily numbers, the last one dotted. */
export function Spark({ values, label, quiet, big }: { values: number[]; label: string; quiet?: boolean; big?: boolean }) {
  if (values.length < 2) return null;
  const w = big ? 300 : 92;
  const h = big ? 48 : 26;
  const max = Math.max(...values, 1);
  const at = values.map((v, i) => [3 + (i * (w - 8)) / (values.length - 1), h - 4 - ((h - 8) * v) / max] as const);
  const [x, y] = at[at.length - 1]!;
  return (
    <svg className={`nspark ${quiet ? 'nspark--quiet' : ''}`} viewBox={`0 0 ${w} ${h}`} width={w} height={h} role="img" aria-label={label}>
      <polyline points={at.map(([a, b]) => `${a.toFixed(1)},${b.toFixed(1)}`).join(' ')} />
      <circle cx={x} cy={y} r={3} />
    </svg>
  );
}

const FLAG = { mostly_claims: 'Mostly claims', good_news: 'Good news' } as const;

/** Importance, left against right, how unusual, and a flag: one line under each story. */
export function NewsRates({ story, atHome }: { story: NewsStory; atHome?: boolean }) {
  const lean = story.leaning?.lean;
  const rated = (lean?.left ?? 0) + (lean?.centre ?? 0) + (lean?.right ?? 0) > 0;
  const importance = atHome ? story.home_score : story.score;
  return (
    <div className="nrates">
      {importance !== null && importance !== undefined && (
        <span>
          {atHome ? 'Importance here' : 'Importance'} <b>{Math.round(importance)}</b>
        </span>
      )}
      {rated && (
        <span className="nrates__lean">
          Left {lean?.left ?? 0} <LeanBar story={story} /> Right {lean?.right ?? 0}
        </span>
      )}
      {story.unusual && <span className={story.unusual.label === 'routine' ? '' : 'nrates__strong'}>{cap(story.unusual.label)}</span>}
      {story.flag && FLAG[story.flag] && <span className={`nrates__flag nrates__flag--${story.flag}`}>{FLAG[story.flag]}</span>}
    </div>
  );
}

export const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** One story in the News tab: a card with its picture on top on wide screens, a row with a thumbnail on phones. */
export function NewsCard({ story, seen, lead, atHome, why }: { story: NewsStory; seen: boolean; lead?: boolean; atHome?: boolean; why?: boolean }) {
  const reasons = why ? story.because.filter(Boolean) : [];
  return (
    <Link to={`/news/${story.id}`} className={`ncard ${lead ? 'ncard--lead' : ''} ${seen ? 'ncard--seen' : ''}`}>
      <NewsPicture url={story.picture} className="ncard__pic" eager={lead} />
      <div className="ncard__meta">
        <b>{count(story.outlets, 'outlet')}</b>
        {story.topics[0] && <span className="ncard__topic">{topicName(story.topics[0])}</span>}
        {story.mark && <span className="ncard__mark">{story.mark === 'new' ? 'New' : 'Growing'}</span>}
        <span className="ncard__ago">{relativeTime(ms(story.last_seen))}</span>
      </div>
      <h3 className="ncard__title">{story.title}</h3>
      {reasons.length > 0 ? (
        <p className="ncard__sum ncard__because">{reasons.map(cap).join(' · ')}</p>
      ) : (
        story.summary && <p className="ncard__sum">{story.summary}</p>
      )}
      <NewsRates story={story} atHome={atHome} />
    </Link>
  );
}
