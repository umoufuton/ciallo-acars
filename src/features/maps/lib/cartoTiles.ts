const CARTO_API_KEY = (import.meta.env.VITE_CARTO_API_KEY as string | undefined)?.trim() ?? '';

function withCartoApiKey(url: string) {
  if (!CARTO_API_KEY) return url;
  return `${url}?key=${encodeURIComponent(CARTO_API_KEY)}`;
}

function darkMatterTileUrl(style: 'dark_nolabels' | 'dark_only_labels', subdomain: string, retina = false) {
  const retinaSuffix = retina ? '{r}' : '';
  return withCartoApiKey(
    `https://${subdomain}.basemaps.cartocdn.com/${style}/{z}/{x}/{y}${retinaSuffix}.png`,
  );
}

export const CARTO_DARK_BASE_TILE_URL = darkMatterTileUrl('dark_nolabels', '{s}');
export const CARTO_DARK_BASE_RETINA_TILE_URL = darkMatterTileUrl('dark_nolabels', '{s}', true);
export const CARTO_DARK_LABELS_TILE_URL = darkMatterTileUrl('dark_only_labels', '{s}');
export const CARTO_DARK_BASE_TILE_URLS = ['a', 'b', 'c'].map((subdomain) =>
  darkMatterTileUrl('dark_nolabels', subdomain),
);
export const CARTO_DARK_LABELS_TILE_URLS = ['a', 'b', 'c'].map((subdomain) =>
  darkMatterTileUrl('dark_only_labels', subdomain),
);
