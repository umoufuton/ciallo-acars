import type { LiveAcarsFlight } from '@/features/acars/types/live';

export type DeckColor = [number, number, number, number];

export type LiveTrafficAircraftDatum = {
  id: string;
  flight: LiveAcarsFlight;
  position: [number, number];
  heading: number;
  size: number;
  color: DeckColor;
};

export type OwnshipAircraftDatum = {
  id: 'ownship';
  flight: LiveAcarsFlight;
  position: [number, number];
  heading: number;
  size: number;
  color: DeckColor;
};

const AIRCRAFT_ICON_SVG = `
<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">
  <path fill="white" d="M16 2.5c1.1 0 2 .9 2 2v8.2l9.4 5.6c.7.4 1.1 1.1 1.1 1.9v2.4L18 19.6v5.8l3.8 2.4v1.8L16 28.4l-5.8 1.2v-1.8l3.8-2.4v-5.8L3.5 22.6v-2.4c0-.8.4-1.5 1.1-1.9l9.4-5.6V4.5c0-1.1.9-2 2-2Z"/>
</svg>
`.trim();

export const AIRCRAFT_DECK_ICON_ATLAS = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(AIRCRAFT_ICON_SVG)}`;

export const AIRCRAFT_DECK_ICON_MAPPING = {
  aircraft: {
    x: 0,
    y: 0,
    width: 32,
    height: 32,
    anchorX: 16,
    anchorY: 16,
    mask: true,
  },
} as const;

function toNumber(value: unknown, fallback = 0) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function isFiniteCoordinate(latitude: unknown, longitude: unknown) {
  return typeof latitude === 'number'
    && Number.isFinite(latitude)
    && latitude >= -90
    && latitude <= 90
    && typeof longitude === 'number'
    && Number.isFinite(longitude)
    && longitude >= -540
    && longitude <= 540;
}

function deckPosition(lat: number, lon: number): [number, number] {
  return [lon, lat];
}

function normalizeHeading(heading: unknown) {
  return ((toNumber(heading, 0) % 360) + 360) % 360;
}

function compassHeadingToDeckAngle(heading: unknown) {
  return (360 - normalizeHeading(heading)) % 360;
}

export function buildLiveTrafficAircraftData(
  liveTraffic: LiveAcarsFlight[],
  selectedPublicId?: string | null,
): LiveTrafficAircraftDatum[] {
  return liveTraffic
    .filter((flight) => isFiniteCoordinate(flight.latitude, flight.longitude))
    .map((flight) => {
      const selected = selectedPublicId === flight.public_id;
      return {
        id: flight.public_id,
        flight,
        position: deckPosition(flight.latitude, flight.longitude),
        heading: compassHeadingToDeckAngle(flight.heading_deg),
        size: selected ? 28 : 22,
        color: selected ? [94, 234, 212, 245] : [56, 189, 248, 225],
      };
    });
}

export function buildOwnshipAircraftData(
  flight: LiveAcarsFlight | null | undefined,
  displayHeading?: number | null,
): OwnshipAircraftDatum[] {
  if (!flight || !isFiniteCoordinate(flight.latitude, flight.longitude)) return [];
  return [
    {
      id: 'ownship',
      flight,
      position: deckPosition(flight.latitude, flight.longitude),
      heading: compassHeadingToDeckAngle(displayHeading ?? flight.heading_deg),
      size: 32,
      color: [236, 254, 255, 255],
    },
  ];
}
