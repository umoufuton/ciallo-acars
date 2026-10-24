import type { RainViewerPayload } from '@/features/maps/types';

export function leafletZoomToMapTilerZoom(leafletZoom: number) {
  return leafletZoom - 1;
}

export function resolveRainViewerLatestTile(payload: unknown): { url: string | null; frameTime: number | null } {
  const root = (payload && typeof payload === 'object' ? (payload as RainViewerPayload) : {}) as RainViewerPayload;
  const host = (typeof root.host === 'string' && root.host.trim().length > 0
    ? root.host.trim()
    : 'https://tilecache.rainviewer.com'
  ).replace(/\/+$/, '');

  const frames = [...(root.radar?.past ?? []), ...(root.radar?.nowcast ?? [])]
    .filter((frame) => typeof frame?.path === 'string' && frame.path.length > 0)
    .sort((a, b) => (a.time ?? 0) - (b.time ?? 0));

  const latest = frames[frames.length - 1];
  if (!latest?.path) return { url: null, frameTime: null };
  const framePath = latest.path.startsWith('/') ? latest.path : `/${latest.path}`;

  return {
    url: `${host}${framePath}/256/{z}/{x}/{y}/2/1_1.png`,
    frameTime: typeof latest.time === 'number' ? latest.time * 1000 : null,
  };
}
