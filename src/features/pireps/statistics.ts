export type StatisticsFlight = {
  id: string;
  status: string | null;
  aircraftTypeCode: string | null;
  departureAirportCode: string | null;
  arrivalAirportCode: string | null;
  flightDistanceNm: number | null;
  flightLengthSeconds: number | null;
  blockLengthSeconds: number | null;
  landingRateFpm: number | null;
  aiScoreStatus: string | null;
  aiScore: number | null;
  sourceCreatedAt: string | null;
  createdAt: string | null;
};

export type StatisticsRange = 'career' | 'year' | '90days' | 'custom';
export type StatisticsFilters = {
  range: StatisticsRange;
  from: string;
  to: string;
  aircraft: string;
  acceptedOnly: boolean;
};
export type StatisticsGroup = { key: string; flights: StatisticsFlight[]; seconds: number; distance: number; secondsCount: number; distanceCount: number };
export const validMetric = (value: number | null): value is number => value != null && Number.isFinite(value) && value >= 0;
export const aircraftKey = (flight: StatisticsFlight) => flight.aircraftTypeCode?.trim().toUpperCase() || 'UNKNOWN';
export const airportKey = (value: string | null) => value?.trim().toUpperCase() || '';
export const isAccepted = (flight: StatisticsFlight) => flight.status?.trim().toLowerCase() === 'accepted';

export function recordTime(flight: Pick<StatisticsFlight, 'sourceCreatedAt' | 'createdAt'>): number | null {
  for (const value of [flight.sourceCreatedAt, flight.createdAt]) {
    if (!value?.trim()) continue;
    // Server timestamps include an offset; legacy timestamps without one are treated as UTC.
    let input = value.trim().replace(' ', 'T');
    if (/T/.test(input) && !/(Z|[+-]\d{2}(?::?\d{2})?)$/i.test(input)) input += 'Z';
    if (/T/.test(input)) input = input.replace(/([+-]\d{2})$/, '$1:00').replace(/([+-]\d{2})(\d{2})$/, '$1:$2');
    const time = Date.parse(input);
    if (Number.isFinite(time)) return time;
  }
  return null;
}

export const utcDay = (time: number) => new Date(time).toISOString().slice(0, 10);
export function parseDay(value: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const time = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(time) && utcDay(time) === value ? time : null;
}

export function rangeBounds(filters: StatisticsFilters, now = Date.now()) {
  const today = parseDay(utcDay(now))!;
  if (filters.range === 'year') return { start: Date.UTC(new Date(now).getUTCFullYear(), 0, 1), end: today + 86400000 };
  if (filters.range === '90days') return { start: today - 89 * 86400000, end: today + 86400000 };
  if (filters.range === 'custom') {
    const start = parseDay(filters.from);
    const last = parseDay(filters.to);
    return start != null && last != null && start <= last ? { start, end: last + 86400000 } : null;
  }
  return { start: -Infinity, end: Infinity };
}

export function filterStatisticsFlights(flights: StatisticsFlight[], filters: StatisticsFilters, now = Date.now()) {
  const bounds = rangeBounds(filters, now);
  if (!bounds) return [];
  return flights.filter((flight) => {
    if (filters.acceptedOnly && !isAccepted(flight)) return false;
    if (filters.aircraft !== 'all' && aircraftKey(flight) !== filters.aircraft) return false;
    const time = recordTime(flight);
    return filters.range === 'career' || (time != null && time >= bounds.start && time < bounds.end);
  });
}

export function groupFlights(flights: StatisticsFlight[], keyFor: (flight: StatisticsFlight) => string | null): StatisticsGroup[] {
  const groups = new Map<string, StatisticsGroup>();
  for (const flight of flights) {
    const key = keyFor(flight);
    if (!key) continue;
    const group = groups.get(key) ?? { key, flights: [], seconds: 0, distance: 0, secondsCount: 0, distanceCount: 0 };
    group.flights.push(flight);
    if (validMetric(flight.flightLengthSeconds)) { group.seconds += flight.flightLengthSeconds; group.secondsCount++; }
    if (validMetric(flight.flightDistanceNm)) { group.distance += flight.flightDistanceNm; group.distanceCount++; }
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => b.flights.length - a.flights.length || a.key.localeCompare(b.key));
}

export const routeKey = (flight: StatisticsFlight) => {
  const departure = airportKey(flight.departureAirportCode);
  const arrival = airportKey(flight.arrivalAirportCode);
  return departure && arrival ? `${departure} → ${arrival}` : null;
};
export const durationKey = (flight: StatisticsFlight) => {
  if (!validMetric(flight.flightLengthSeconds)) return 'unknown';
  return flight.flightLengthSeconds < 7200 ? 'short' : flight.flightLengthSeconds < 21600 ? 'medium' : 'long';
};
export const validScore = (flight: StatisticsFlight) =>
  flight.aiScoreStatus?.trim().toLowerCase() === 'complete' && validMetric(flight.aiScore) && flight.aiScore <= 100;

function metric(flights: StatisticsFlight[], get: (flight: StatisticsFlight) => number | null) {
  const values = flights.map(get).filter(validMetric);
  return { count: values.length, total: values.length ? values.reduce((sum, value) => sum + value, 0) : null };
}

export function buildStatistics(flights: StatisticsFlight[]) {
  const dated = flights.filter((flight) => recordTime(flight) != null)
    .sort((a, b) => recordTime(a)! - recordTime(b)! || a.id.localeCompare(b.id));
  const days = groupFlights(dated, (flight) => utcDay(recordTime(flight)!));
  const scores = dated.filter(validScore);
  const allScores = flights.filter(validScore);
  const landings = flights.filter((flight) => flight.landingRateFpm != null && Number.isFinite(flight.landingRateFpm));
  const landingValues = landings.map((flight) => Math.abs(flight.landingRateFpm!)).sort((a, b) => a - b);
  const middle = Math.floor(landingValues.length / 2);
  const medianLanding = !landingValues.length ? null : landingValues.length % 2
    ? landingValues[middle] : (landingValues[middle - 1] + landingValues[middle]) / 2;
  const airports = new Set(flights.flatMap((flight) => [airportKey(flight.departureAirportCode), airportKey(flight.arrivalAirportCode)]).filter(Boolean));
  const aircraft = groupFlights(flights, aircraftKey);
  const routes = groupFlights(flights, routeKey);
  const scorePoints = scores.map((flight, index) => ({
    id: flight.id,
    date: utcDay(recordTime(flight)!),
    index: index + 1,
    score: flight.aiScore!,
    average: scores.slice(Math.max(0, index - 9), index + 1).reduce((sum, item) => sum + item.aiScore!, 0) / Math.min(index + 1, 10),
  }));
  const longest = [...flights].filter((flight) => validMetric(flight.flightDistanceNm))
    .sort((a, b) => b.flightDistanceNm! - a.flightDistanceNm!)[0] ?? null;
  const endurance = [...flights].filter((flight) => validMetric(flight.flightLengthSeconds))
    .sort((a, b) => b.flightLengthSeconds! - a.flightLengthSeconds!)[0] ?? null;
  return {
    flights, dated, days, airports, aircraft, routes, scores, scorePoints, landings, medianLanding,
    flightTime: metric(flights, (flight) => flight.flightLengthSeconds),
    blockTime: metric(flights, (flight) => flight.blockLengthSeconds),
    distance: metric(flights, (flight) => flight.flightDistanceNm),
    scoreAverage: allScores.length ? allScores.reduce((sum, flight) => sum + flight.aiScore!, 0) / allScores.length : null,
    scoreCount: allScores.length,
    undatedCount: flights.length - dated.length,
    first: dated[0] ?? null,
    last: dated[dated.length - 1] ?? null,
    longest, endurance,
    busiestDay: days[0] ?? null,
    durations: groupFlights(flights, durationKey),
    weekdays: Array.from({ length: 7 }, (_, index) => dated.filter((flight) => (new Date(recordTime(flight)!).getUTCDay() + 6) % 7 === index)),
  };
}

export function buildCalendar(year: number, flights: StatisticsFlight[]) {
  const days = new Map(groupFlights(flights, (flight) => {
    const time = recordTime(flight);
    return time == null ? null : utcDay(time);
  }).map((group) => [group.key, group]));
  const first = Date.UTC(year, 0, 1);
  const offset = (new Date(first).getUTCDay() + 6) % 7;
  const count = (Date.UTC(year + 1, 0, 1) - first) / 86400000;
  return Array.from({ length: Math.ceil((offset + count) / 7) * 7 }, (_, index) => {
    const time = first + (index - offset) * 86400000;
    const key = utcDay(time);
    return { key, inYear: new Date(time).getUTCFullYear() === year, group: days.get(key) ?? null };
  });
}

export function buildTrend(flights: StatisticsFlight[], filters: StatisticsFilters, now = Date.now()) {
  const times = flights.map(recordTime).filter((time): time is number => time != null);
  const bounds = rangeBounds(filters, now);
  const min = times.length ? times.reduce((a, b) => Math.min(a, b)) : now;
  const max = times.length ? times.reduce((a, b) => Math.max(a, b)) : now;
  const start = Number.isFinite(bounds?.start) ? bounds!.start : min;
  const end = Number.isFinite(bounds?.end) ? bounds!.end - 1 : max;
  const startDate = new Date(start);
  const endDate = new Date(end);
  const yearly = (endDate.getUTCFullYear() - startDate.getUTCFullYear()) * 12 + endDate.getUTCMonth() - startDate.getUTCMonth() > 35;
  const keyFor = (time: number) => utcDay(time).slice(0, yearly ? 4 : 7);
  const groups = new Map(groupFlights(flights, (flight) => recordTime(flight) == null ? null : keyFor(recordTime(flight)!)).map((group) => [group.key, group]));
  const points: Array<{ key: string; flights: StatisticsFlight[]; hours: number | null; count: number; distance: number | null }> = [];
  let cursor = Date.UTC(startDate.getUTCFullYear(), yearly ? 0 : startDate.getUTCMonth(), 1);
  // Bound malformed historical dates without truncating normal career histories.
  while (cursor <= end && points.length < 200) {
    const key = keyFor(cursor);
    const group = groups.get(key);
    points.push({ key, flights: group?.flights ?? [], hours: group ? group.secondsCount ? group.seconds / 3600 : null : 0, count: group?.flights.length ?? 0, distance: group ? group.distanceCount ? group.distance : null : 0 });
    const date = new Date(cursor);
    cursor = Date.UTC(date.getUTCFullYear() + (yearly ? 1 : 0), yearly ? 0 : date.getUTCMonth() + 1, 1);
  }
  return { yearly, points };
}
