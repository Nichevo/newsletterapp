import type { NavigateFunction } from 'react-router-dom';

/**
 * Back, for the buttons at the top of a page. When the page was the first one opened (from a
 * link, a share, or straight after signing in) there is nothing of the app's behind it, and
 * the browser's own Back would leave the app or land on the sign-in page: go up a level instead.
 */
export function goBack(navigate: NavigateFunction) {
  const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0;
  if (idx > 0) navigate(-1);
  else if (window.location.pathname.startsWith('/news/')) navigate('/news', { replace: true });
  else navigate(/^\/(settings\/|stats)/.test(window.location.pathname) ? '/settings' : '/', { replace: true });
}
