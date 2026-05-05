export function parseDurationTextToSeconds(value: string | null | undefined): number | null {
  const raw = value?.trim();
  if (!raw) return null;
  const match = raw.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3] ?? 0);
  if (![hours, minutes, seconds].every(Number.isFinite)) return null;
  return hours * 3600 + minutes * 60 + seconds;
}

export function formatDurationCompact(seconds: number | null | undefined) {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return '--:--';
  const rounded = Math.round(seconds);
  const hours = Math.floor(rounded / 3600);
  const minutes = Math.floor((rounded % 3600) / 60);
  if (hours <= 0) return `${String(minutes).padStart(2, '0')}m`;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

export function formatFlightLevel(altitude?: number) {
  if (altitude == null || !Number.isFinite(altitude) || altitude <= 0) return 'FL---';
  return `FL${String(Math.round(altitude / 100)).padStart(3, '0')}`;
}

export function formatHeading(heading?: number) {
  if (heading == null || !Number.isFinite(heading)) return '---°';
  return `${String(Math.round(heading)).padStart(3, '0')}°`;
}

export function formatVerticalSpeed(verticalSpeed?: number) {
  if (verticalSpeed == null || !Number.isFinite(verticalSpeed)) return '--- fpm';
  const rounded = Math.round(verticalSpeed);
  return `${rounded > 0 ? '+' : ''}${rounded.toLocaleString('en-US')} fpm`;
}
