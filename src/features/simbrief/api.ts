import { requestTextFromUrl } from '@/features/weather/api';
import type { SimbriefImportData } from '@/features/simbrief/types';
import { collectNestedRecords, pickNestedNumber, pickNestedString, toRecord } from '@/lib/nestedRecords';

function normalizeIcao(value: string | null | undefined) {
  return value?.trim().toUpperCase() || '';
}

function normalizeAircraftType(value: string | null | undefined) {
  return value?.trim().toUpperCase().replace(/[^A-Z0-9]/g, '') || '';
}

function normalizeOperatorCode(value: string | null | undefined) {
  return (
    value
      ?.trim()
      .toUpperCase()
      .split('')
      .filter((char) => char >= 'A' && char <= 'Z')
      .slice(0, 3)
      .join('') || ''
  );
}

function normalizeFlightNumberWithOperator(value: string | null | undefined, operator: string) {
  const raw = value?.trim().toUpperCase().replace(/\s+/g, '') || '';
  if (!raw) return '';
  if (/^[A-Z]{2,3}\d+[A-Z]?$/.test(raw)) return raw;
  const suffix = raw.replace(/^[A-Z]+/, '');
  const code = normalizeOperatorCode(operator);
  return code && suffix ? `${code}${suffix}` : raw;
}

function normalizeRunwayText(value: string | null | undefined) {
  const raw = value?.trim().toUpperCase() || '';
  if (!raw) return '';
  return raw.replace(/^RWY\s*/i, '').replace(/^RUNWAY\s*/i, '');
}

function normalizeFlightLevelText(value: string | null | undefined) {
  const raw = value?.trim().toUpperCase().replace(/\s+/g, '') || '';
  if (!raw) return '';
  const digits = raw.startsWith('FL') ? raw.slice(2).trim() : raw;
  const parsed = Number.parseInt(digits, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return raw;
  return parsed <= 600 ? `FL${parsed}` : `FL${Math.round(parsed / 100)}`;
}

function formatMinutesAsHHMM(totalMinutes: number | null | undefined) {
  if (typeof totalMinutes !== 'number' || !Number.isFinite(totalMinutes) || totalMinutes <= 0) return '';
  const hours = Math.floor(totalMinutes / 60);
  const minutes = Math.round(totalMinutes % 60);
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

function parseDurationToHHMM(value: string | number | null | undefined) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return formatMinutesAsHHMM(value > 24 * 60 ? Math.round(value / 60) : value);
  }
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!raw) return '';
  const colon = raw.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (colon) return `${colon[1].padStart(2, '0')}:${colon[2]}`;
  const numeric = Number(raw);
  if (Number.isFinite(numeric)) return formatMinutesAsHHMM(numeric > 24 * 60 ? Math.round(numeric / 60) : numeric);
  const text = raw.match(/(?:(\d+)\s*h)?\s*(?:(\d+)\s*m)?/i);
  if (text && (text[1] || text[2])) return formatMinutesAsHHMM(Number(text[1] ?? 0) * 60 + Number(text[2] ?? 0));
  return raw;
}

function parseSimbriefTimestamp(value: string | number | null | undefined) {
  if (typeof value === 'number' && Number.isFinite(value)) return value > 1_000_000_000_000 ? value : value * 1000;
  if (typeof value === 'string' && value.trim().length > 0) {
    const numeric = Number(value);
    if (Number.isFinite(numeric)) return numeric > 1_000_000_000_000 ? numeric : numeric * 1000;
    const parsed = new Date(value).getTime();
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function formatTimeInputFromTimestamp(timestamp: number | null | undefined) {
  if (typeof timestamp !== 'number' || !Number.isFinite(timestamp)) return '';
  const date = new Date(timestamp);
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

function resolveSimbriefEstimatedTime(times: Record<string, unknown>, general: Record<string, unknown>, params: Record<string, unknown>, records: Array<Record<string, unknown>>) {
  const directDuration =
    parseDurationToHHMM(
      (times.est_time_enroute as string | number | undefined) ??
        (times.time_enroute as string | number | undefined) ??
        (times.sched_time as string | number | undefined) ??
        (times.block as string | number | undefined) ??
        (times.est_block as string | number | undefined) ??
        (general.est_time_enroute as string | number | undefined) ??
        (general.time_enroute as string | number | undefined) ??
        (general.sched_time as string | number | undefined) ??
        (params.steh as string | number | undefined) ??
        pickNestedString(records, ['est_time_enroute', 'time_enroute', 'sched_time', 'block', 'est_block', 'block_time', 'flight_time'])
    ) || '';
  if (directDuration) return directDuration;

  const scheduledOut =
    parseSimbriefTimestamp(
      (times.sched_out as string | number | undefined) ??
        (times.sched_off as string | number | undefined) ??
        (times.departure_time as string | number | undefined) ??
        pickNestedString(records, ['sched_out', 'sched_off', 'departure_time', 'sched_dep'])
    ) ?? null;
  const scheduledIn =
    parseSimbriefTimestamp(
      (times.sched_in as string | number | undefined) ??
        (times.sched_on as string | number | undefined) ??
        (times.arrival_time as string | number | undefined) ??
        pickNestedString(records, ['sched_in', 'sched_on', 'arrival_time', 'sched_arr'])
    ) ?? null;
  if (scheduledOut != null && scheduledIn != null && scheduledIn > scheduledOut) {
    return formatMinutesAsHHMM(Math.round((scheduledIn - scheduledOut) / 60000)) || '';
  }

  const steh = Number.parseInt(typeof params.steh === 'string' ? params.steh : String(params.steh ?? ''), 10);
  const stem = Number.parseInt(typeof params.stem === 'string' ? params.stem : String(params.stem ?? ''), 10);
  if (Number.isFinite(steh) || Number.isFinite(stem)) {
    return formatMinutesAsHHMM((Number.isFinite(steh) ? steh : 0) * 60 + (Number.isFinite(stem) ? stem : 0)) || '';
  }
  return '';
}

function maybePoundsToKg(value: number | null, explicitUnit: 'kg' | 'lb' | 'unknown' = 'unknown') {
  if (value == null || !Number.isFinite(value) || value <= 0) return 0;
  if (explicitUnit === 'lb') return Math.round(value * 0.453592);
  if (explicitUnit === 'kg') return Math.round(value);
  return Math.round(value > 250000 ? value * 0.453592 : value);
}

function pickSimbriefOfpHtml(root: Record<string, unknown>, records: Array<Record<string, unknown>>) {
  const text = toRecord(root.text);
  return (
    (typeof text.plan_html === 'string' && text.plan_html.trim()) ||
    (typeof root.plan_html === 'string' && root.plan_html.trim()) ||
    pickNestedString(records, ['plan_html', 'ofp_html', 'html']) ||
    ''
  );
}

function pickSimbriefOfpText(root: Record<string, unknown>, records: Array<Record<string, unknown>>) {
  const text = toRecord(root.text);
  return (
    (typeof text.plan_text === 'string' && text.plan_text.trim()) ||
    (typeof text.plan === 'string' && text.plan.trim()) ||
    (typeof root.plan_text === 'string' && root.plan_text.trim()) ||
    pickNestedString(records, ['plan_text', 'ofp_text', 'plan']) ||
    ''
  );
}

export function extractSimbriefImportData(payload: unknown): SimbriefImportData | null {
  const root = toRecord(payload);
  const params = toRecord(root.params);
  const general = toRecord(root.general);
  const times = toRecord(root.times);
  const origin = toRecord(root.origin);
  const destination = toRecord(root.destination);
  const aircraft = toRecord(root.aircraft);
  const records = collectNestedRecords(payload);

  const departureIcao = normalizeIcao((typeof origin.icao_code === 'string' ? origin.icao_code : null) || (typeof params.orig === 'string' ? params.orig : null) || pickNestedString(records, ['orig', 'origin_icao', 'departure_icao', 'icao_code']));
  const arrivalIcao = normalizeIcao((typeof destination.icao_code === 'string' ? destination.icao_code : null) || (typeof params.dest === 'string' ? params.dest : null) || pickNestedString(records, ['dest', 'destination_icao', 'arrival_icao', 'icao_code']));
  const departureRunway = normalizeRunwayText((typeof origin.plan_rwy === 'string' ? origin.plan_rwy : null) || (typeof origin.orig_rwy === 'string' ? origin.orig_rwy : null) || (typeof params.origrwy === 'string' ? params.origrwy : null) || pickNestedString(records, ['plan_rwy', 'orig_rwy', 'origrwy', 'departure_runway']));
  const arrivalRunway = normalizeRunwayText((typeof destination.plan_rwy === 'string' ? destination.plan_rwy : null) || (typeof destination.dest_rwy === 'string' ? destination.dest_rwy : null) || (typeof params.destrwy === 'string' ? params.destrwy : null) || pickNestedString(records, ['dest_rwy', 'destrwy', 'arrival_runway']));
  const aircraftType = normalizeAircraftType((typeof aircraft.icaocode === 'string' ? aircraft.icaocode : null) || (typeof params.type === 'string' ? params.type : null) || pickNestedString(records, ['icaocode', 'aircraft_icao', 'aircraft_type', 'type']));
  const registration = (typeof aircraft.reg === 'string' && aircraft.reg.trim()) || (typeof aircraft.registration === 'string' && aircraft.registration.trim()) || (typeof params.reg === 'string' && params.reg.trim()) || pickNestedString(records, ['reg', 'registration', 'aircraft_registration']) || '';
  const route = (typeof general.route === 'string' && general.route.trim()) || (typeof params.route === 'string' && params.route.trim()) || pickNestedString(records, ['route', 'atc_route']) || '';
  const flightLevel = normalizeFlightLevelText((typeof general.initial_altitude === 'string' ? general.initial_altitude : null) || (typeof params.altn === 'string' ? params.altn : null) || pickNestedString(records, ['initial_altitude', 'altitude', 'altn']));
  const costIndex = (typeof general.costindex === 'string' && general.costindex.trim()) || (typeof params.ci === 'string' && params.ci.trim()) || pickNestedString(records, ['costindex', 'ci']) || '';
  const rawFlightNumber = (typeof general.flight_number === 'string' && general.flight_number.trim()) || (typeof params.fltnum === 'string' && params.fltnum.trim()) || pickNestedString(records, ['flight_number', 'fltnum']) || '';
  const callsign = (typeof general.atc_callsign === 'string' && general.atc_callsign.trim()) || (typeof params.callsign === 'string' && params.callsign.trim()) || pickNestedString(records, ['atc_callsign', 'callsign']) || rawFlightNumber;
  const operator = pickNestedString([general, params], ['airline', 'icao_airline']) || normalizeOperatorCode(callsign) || normalizeOperatorCode(rawFlightNumber) || 'UNK';
  const estimatedTime = resolveSimbriefEstimatedTime(times, general, params, records);
  const scheduledOut = parseSimbriefTimestamp((times.sched_out as string | number | undefined) ?? (times.sched_off as string | number | undefined) ?? pickNestedString(records, ['sched_out', 'sched_off', 'departure_time', 'sched_dep']));
  const scheduledIn = parseSimbriefTimestamp((times.sched_in as string | number | undefined) ?? (times.sched_on as string | number | undefined) ?? pickNestedString(records, ['sched_in', 'sched_on', 'arrival_time', 'sched_arr']));
  const passengers = pickNestedNumber(records, ['pax_count', 'passengers', 'pax']) ?? 0;
  const cargoKgValue = pickNestedNumber(records, ['cargo', 'cargo_kg', 'cargo_weight', 'payload_cargo']);
  const cargoLbValue = pickNestedNumber(records, ['cargo_lb', 'cargo_lbs']);
  const fuelKgValue = pickNestedNumber(records, ['fuel_plan', 'fuel_total', 'plan_ramp', 'block_fuel', 'fuel_kg']);
  const fuelLbValue = pickNestedNumber(records, ['fuel_plan_lb', 'fuel_total_lb', 'plan_ramp_lb', 'block_fuel_lb']);
  const zfwKgValue = pickNestedNumber(records, ['est_zfw', 'zfw', 'zero_fuel_weight', 'zfw_kg']);
  const zfwLbValue = pickNestedNumber(records, ['est_zfw_lb', 'zfw_lb', 'zero_fuel_weight_lb']);
  const towKgValue = pickNestedNumber(records, ['est_tow', 'tow', 'takeoff_weight', 'tow_kg']);
  const towLbValue = pickNestedNumber(records, ['est_tow_lb', 'tow_lb', 'takeoff_weight_lb']);
  const generatedAtMs = parseSimbriefTimestamp((params.time_generated as string | number | undefined) ?? (general.time_generated as string | number | undefined) ?? pickNestedString(records, ['time_generated', 'generated', 'created_at', 'fetch_time'])) ?? 0;
  const ofpHtml = pickSimbriefOfpHtml(root, records);
  const ofpText = pickSimbriefOfpText(root, records);

  if (!departureIcao || !arrivalIcao || !aircraftType || !route || generatedAtMs <= 0) return null;

  return {
    generatedAtMs,
    ofpHtml,
    ofpText,
    departureIcao,
    arrivalIcao,
    departureRunway,
    arrivalRunway,
    aircraftType,
    registration: registration.trim().toUpperCase(),
    route,
    flightLevel: flightLevel || 'FL350',
    costIndex: costIndex || '28',
    flightNumber: normalizeFlightNumberWithOperator(rawFlightNumber, operator),
    callsign,
    operator,
    estimatedTime,
    plannedDepartureTime: formatTimeInputFromTimestamp(scheduledOut),
    plannedArrivalTime: formatTimeInputFromTimestamp(scheduledIn),
    passengers,
    cargoKg: cargoKgValue ?? maybePoundsToKg(cargoLbValue, 'lb'),
    fuelKg: fuelKgValue ?? maybePoundsToKg(fuelLbValue, 'lb'),
    zfwKg: zfwKgValue != null ? maybePoundsToKg(zfwKgValue) : maybePoundsToKg(zfwLbValue, 'lb'),
    towKg: towKgValue != null ? maybePoundsToKg(towKgValue) : maybePoundsToKg(towLbValue, 'lb'),
  };
}

export async function fetchLatestSimbriefOFP(username: string): Promise<SimbriefImportData | null> {
  const target = username.trim();
  if (!target) return null;
  const url = `https://www.simbrief.com/api/xml.fetcher.php?username=${encodeURIComponent(target)}&json=1`;
  const text = await requestTextFromUrl(url, 'application/json');
  return extractSimbriefImportData(JSON.parse(text) as unknown);
}
