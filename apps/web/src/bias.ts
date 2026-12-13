import { estabLabel, estabSide, leanLabel, leanSide, type BiasMap, type EstabSide, type LeanSide } from '@newsletterapp/shared';
import { useEffect, useState } from 'react';
import { api } from './api';

// The lean and establishment ratings of every rated source, loaded once and kept
// for a while, so inbox rows, story pages and the reader can show dots without
// asking the server per row.

const KEEP_MS = 10 * 60_000;
let cached: BiasMap | null = null;
let loadedAt = 0;
let loading: Promise<BiasMap> | null = null;
const listeners = new Set<(m: BiasMap) => void>();

function load(): Promise<BiasMap> {
  if (loading) return loading;
  loading = api
    .biasMap()
    .then((m) => {
      cached = m;
      loadedAt = Date.now();
      listeners.forEach((f) => f(m));
      return m;
    })
    .finally(() => {
      loading = null;
    });
  return loading;
}

/** Ask again soon (after a rating or a setting changed). */
export function refreshBias(): void {
  loadedAt = 0;
  void load().catch(() => undefined);
}

/** The ratings, or null until loaded. */
export function useBiasMap(): BiasMap | null {
  const [map, setMap] = useState<BiasMap | null>(cached);
  useEffect(() => {
    listeners.add(setMap);
    if (!cached || Date.now() - loadedAt > KEEP_MS) void load().catch(() => undefined);
    return () => {
      listeners.delete(setMap);
    };
  }, []);
  return map;
}

/** CSS colour variables for each side (violet left, orange right; magenta anti, steel blue pro). */
export const SIDE_COLOUR: Record<LeanSide | EstabSide, string> = {
  left: 'var(--bias-left)',
  centre: 'var(--bias-centre)',
  right: 'var(--bias-right)',
  anti: 'var(--bias-anti)',
  middle: 'var(--bias-centre)',
  pro: 'var(--bias-pro)',
};

export const leanColour = (v: number) => SIDE_COLOUR[leanSide(v)];
export const estabColour = (v: number) => SIDE_COLOUR[estabSide(v)];
export const biasTitle = (lean: number, estab: number) => `${leanLabel(lean)} (${lean.toFixed(1)}), ${estabLabel(estab).toLowerCase()} (${estab.toFixed(1)})`;
