export type MetarHighlight = {
  label: string;
  value: string;
};

export function summarizeMetar(rawMetar: string | null): string | null {
  if (!rawMetar) return null;
  const tokens = tokenizeMetar(rawMetar);
  const wind = tokens.find((item) => /^(VRB|\d{3})\d{2,3}(G\d{2,3})?(KT|MPS)$/.test(item.toUpperCase()));
  const qnh = tokens.find((item) => /^Q\d{4}$/.test(item.toUpperCase())) ?? tokens.find((item) => /^A\d{4}$/.test(item.toUpperCase()));
  const visibility = tokens.find((item) => /^\d{4}$/.test(item) || /SM$/i.test(item));
  return [wind, visibility, qnh].filter(Boolean).join(' · ') || rawMetar.split(' ').slice(0, 4).join(' ');
}

export function extractMetarHighlights(rawMetar: string | null, runway?: string): MetarHighlight[] {
  if (!rawMetar) {
    return [
      { label: '风', value: '--' },
      { label: '修压', value: '--' },
      { label: '天气', value: '--' },
      { label: '跑道', value: runway?.trim() ? runway.trim().toUpperCase() : '--' },
    ];
  }

  const tokens = tokenizeMetar(rawMetar);
  const visibility = parseMetarVisibility(tokens.find((token) => /^\d{4}$/.test(token) || /SM$/i.test(token)));
  const wind = parseMetarWind(tokens);
  const weather = parseMetarWeather(tokens);
  const clouds = parseMetarClouds(tokens);
  const qnh = parseMetarQnh(tokens);
  return [
    { label: '风', value: wind ?? '--' },
    { label: '修压', value: qnh ?? '--' },
    { label: '天气', value: weather ?? '--' },
    { label: '云量', value: clouds ?? '--' },
    { label: '能见度', value: visibility ?? '--' },
    { label: '跑道', value: runway?.trim() ? runway.trim().toUpperCase() : '--' },
  ];
}

export function extractWeatherSummary(rawMetar: string | null, runway?: string): MetarHighlight[] {
  const base = extractMetarHighlights(rawMetar);
  const pick = (label: string, fallback: string) => base.find((item) => item.label === label)?.value || fallback;
  return [
    { label: '风', value: pick('风', '--') },
    { label: '修压', value: pick('修压', '--') },
    { label: '天气', value: pick('天气', '--') },
    { label: '跑道', value: runway?.trim() ? runway.trim().toUpperCase() : '--' },
  ];
}

function tokenizeMetar(rawMetar: string) {
  return rawMetar.replace(/=/g, ' ').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
}

function parseMetarClouds(tokens: string[]) {
  const labels: Record<string, string> = {
    FEW: '少云',
    SCT: '疏云',
    BKN: '多云',
    OVC: '阴天',
    VV: '垂直能见度',
  };
  const clouds = tokens.filter((token) => /^(FEW|SCT|BKN|OVC|VV)\d{3}/.test(token.toUpperCase()));
  if (clouds.length === 0) return null;
  return clouds
    .slice(0, 2)
    .map((token) => {
      const upper = token.toUpperCase();
      const prefix = upper.startsWith('VV') ? 'VV' : upper.slice(0, 3);
      const height = Number(upper.slice(prefix.length, prefix.length + 3)) * 100;
      return Number.isFinite(height) ? `${labels[prefix] ?? prefix} ${height.toLocaleString('zh-CN')} ft` : labels[prefix] ?? prefix;
    })
    .join(' / ');
}

function parseMetarWeather(tokens: string[]) {
  const weatherCodes: Array<[string, string]> = [
    ['TS', '雷暴'],
    ['RA', '雨'],
    ['DZ', '毛毛雨'],
    ['SN', '雪'],
    ['SH', '阵性降水'],
    ['FZ', '冻降水'],
    ['FG', '雾'],
    ['BR', '轻雾'],
    ['HZ', '霾'],
  ];
  const matched = weatherCodes
    .filter(([code]) => tokens.some((token) => token.toUpperCase().includes(code)))
    .map(([, label]) => label);
  return matched.length > 0 ? matched.slice(0, 3).join(' / ') : '无显著天气';
}

function parseMetarWind(tokens: string[]) {
  const token = tokens.find((item) => /^(VRB|\d{3})\d{2,3}(G\d{2,3})?(KT|MPS)$/.test(item.toUpperCase()));
  if (!token) return null;
  const match = token.toUpperCase().match(/^(VRB|\d{3})(\d{2,3})(G(\d{2,3}))?(KT|MPS)$/);
  if (!match) return token.toUpperCase();
  const direction = match[1] === 'VRB' ? 'VRB' : `${match[1]}°`;
  const unit = match[5] === 'MPS' ? 'm/s' : 'kt';
  const gust = match[4] ? ` G${Number(match[4])}` : '';
  return `${direction} ${Number(match[2])}${gust} ${unit}`;
}

function parseMetarQnh(tokens: string[]) {
  const qnh = tokens.find((token) => /^Q\d{4}$/.test(token.toUpperCase()));
  if (qnh) return `${qnh.slice(1)} hPa`;
  const altimeter = tokens.find((token) => /^A\d{4}$/.test(token.toUpperCase()));
  if (altimeter) return `${altimeter.slice(1)} inHg`;
  return null;
}

function parseMetarVisibility(token: string | undefined) {
  if (!token) return null;
  if (/^\d{4}$/.test(token)) return `${Number(token).toLocaleString('zh-CN')} m`;
  return token.toUpperCase();
}
