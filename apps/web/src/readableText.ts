// Newsletters set their own text and background colours. Many set dark text
// but leave the background to the reader, so in dark mode that text lands on
// the app's dark background and can hardly be read (and the other way round:
// light text written for a dark email, shown on a light page). This pass looks
// at the colours the browser actually draws and, only where text and what is
// behind it are too close, swaps in a readable colour. Emails that bring their
// own background keep their look.

type Rgb = [number, number, number];

/** Colours that are fine together; below this the text is changed (WCAG large-text level). */
const MIN_CONTRAST = 3;

const DARK_INK = '#1d2327';
const LIGHT_INK = 'var(--ink, #eceff1)';
const DARK_LINK = '#0b6b66';
const LIGHT_LINK = 'var(--teal, #3fb3ab)';

/** "rgb(1, 2, 3)" / "rgba(1, 2, 3, 0.5)" as the browser reports them; null for transparent or anything unknown. */
function parse(css: string): { rgb: Rgb; alpha: number } | null {
  const m = css.match(/rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)/);
  if (!m) return null;
  let alpha = 1;
  if (m[4] !== undefined) alpha = m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
  return { rgb: [Number(m[1]), Number(m[2]), Number(m[3])], alpha };
}

function luminance([r, g, b]: Rgb): number {
  const lin = (v: number) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

export function contrast(a: Rgb, b: Rgb): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

const mix = (fg: Rgb, bg: Rgb, alpha: number): Rgb => [0, 1, 2].map((i) => fg[i]! * alpha + bg[i]! * (1 - alpha)) as Rgb;

const darkScheme = () => typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches;

/** Parent across the shadow boundary, so the page behind the article counts too. */
function up(el: Element): Element | null {
  if (el.parentElement) return el.parentElement;
  const root = el.getRootNode();
  return root instanceof ShadowRoot ? root.host : null;
}

/**
 * Fixes text that can't be read against what is behind it, inside the article's
 * shadow root. Changed elements get data-fixink (the colour goes in --fix-ink,
 * applied by READABLE_CSS so Skim can still fade it). Elements whose own
 * background is light get data-lightbg, so key sentences there use their light
 * colours even in dark mode.
 */
export function fixUnreadableText(root: ShadowRoot) {
  if (typeof getComputedStyle !== 'function') return;
  const page: Rgb = darkScheme() ? [18, 20, 22] : [255, 255, 255];
  // What's drawn behind each element: null when a picture is (colours there are the author's call).
  const behind = new Map<Element, Rgb | null>();

  const backdrop = (el: Element | null): Rgb | null => {
    if (!el) return page;
    const known = behind.get(el);
    if (known !== undefined) return known;
    const cs = getComputedStyle(el);
    let result: Rgb | null;
    if (cs.backgroundImage && cs.backgroundImage !== 'none') result = null;
    else {
      const parentBg = backdrop(up(el));
      const own = parse(cs.backgroundColor);
      if (!own || own.alpha === 0 || parentBg === null) result = parentBg;
      else result = own.alpha >= 1 ? own.rgb : mix(own.rgb, parentBg, own.alpha);
    }
    behind.set(el, result);
    return result;
  };

  for (const el of Array.from(root.querySelectorAll('*'))) {
    if (el instanceof HTMLStyleElement || el instanceof HTMLImageElement) continue;
    const cs = getComputedStyle(el);
    const own = parse(cs.backgroundColor);
    if (own && own.alpha >= 0.5 && luminance(own.rgb) > 0.5) el.setAttribute('data-lightbg', '');
    // Only elements with their own words; the rest pass their colour down.
    const hasText = Array.from(el.childNodes).some((n) => n.nodeType === Node.TEXT_NODE && n.textContent!.trim() !== '');
    if (!hasText) continue;
    const bg = backdrop(el);
    if (!bg) continue;
    const ink = parse(cs.color);
    if (!ink) continue;
    const drawn = ink.alpha >= 1 ? ink.rgb : mix(ink.rgb, bg, ink.alpha);
    if (contrast(drawn, bg) >= MIN_CONTRAST) continue;
    const onDark = luminance(bg) < 0.18;
    const isLink = el.closest('a') !== null;
    (el as HTMLElement).style.setProperty('--fix-ink', isLink ? (onDark ? LIGHT_LINK : DARK_LINK) : onDark ? LIGHT_INK : DARK_INK);
    el.setAttribute('data-fixink', '');
  }
}

/** Goes in the article's shadow root with the other styles. */
export const READABLE_CSS = `[data-fixink] { color: var(--fix-ink) !important; }`;
