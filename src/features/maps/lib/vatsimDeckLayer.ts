import type { VatsimActiveSector, VatsimStation } from '@/features/vatsim/types';

type DeckColor = [number, number, number, number];

export type VatsimSectorFeature = {
  type: 'Feature';
  properties: VatsimActiveSector;
  geometry: VatsimActiveSector['geometry'];
};

export type VatsimSectorFeatureCollection = {
  type: 'FeatureCollection';
  features: VatsimSectorFeature[];
};

export type VatsimSectorLabelDatum = VatsimActiveSector & {
  labelOffset: [number, number];
};

export type VatsimStationBadgeDatum = {
  id: string;
  airportIcao: string | null;
  airportName: string | null;
  position: [number, number];
  facility: string;
  label: string;
  offset: [number, number];
  backgroundColor: DeckColor;
  borderColor: DeckColor;
  stations: VatsimStation[];
  groupStations: VatsimStation[];
  count: number;
};

export type VatsimStationBadgeAnchor = {
  icao: string;
  position: [number, number];
  iconSize: number;
  showAirportLabel: boolean;
  airportLabelOffsetY: number;
};

type VatsimStationGroup = {
  airportIcao: string | null;
  airportName: string | null;
  latitude: number;
  longitude: number;
  stations: VatsimStation[];
};

const STATION_BADGE_SIZE = 15;
const STATION_BADGE_GAP = 2;
const SECTOR_LABEL_STACK_GAP = 22;

function deckColor(hex: string, alpha = 255): DeckColor {
  const value = hex.replace('#', '');
  return [
    Number.parseInt(value.slice(0, 2), 16),
    Number.parseInt(value.slice(2, 4), 16),
    Number.parseInt(value.slice(4, 6), 16),
    alpha,
  ];
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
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

export function vatsimFacilityColor(facility: string) {
  switch (facility) {
    case 'CTR':
    case 'FSS':
      return { stroke: deckColor('#63f0d4', 120), fill: deckColor('#0f766e', 18) };
    case 'APP':
    case 'DEP':
      return { stroke: deckColor('#8bd6ff', 126), fill: deckColor('#0369a1', 20) };
    case 'TWR':
      return { stroke: deckColor('#f87171', 150), fill: deckColor('#9b1d2d', 24) };
    case 'GND':
      return { stroke: deckColor('#5eead4', 142), fill: deckColor('#0c745b', 22) };
    case 'DEL':
      return { stroke: deckColor('#7dd3fc', 136), fill: deckColor('#035f8c', 20) };
    default:
      return { stroke: deckColor('#d1d5db', 115), fill: deckColor('#475569', 16) };
  }
}

function vatsimStationFacilityRank(facility: string) {
  switch (facility) {
    case 'TWR':
      return 0;
    case 'GND':
      return 1;
    case 'DEL':
      return 2;
    case 'APP':
      return 3;
    case 'DEP':
      return 4;
    default:
      return 9;
  }
}

function vatsimStationBadgeLabel(facility: string) {
  switch (facility) {
    case 'TWR':
      return 'T';
    case 'GND':
      return 'G';
    case 'DEL':
      return 'D';
    default:
      return facility.slice(0, 1) || '?';
  }
}

function vatsimStationBadgeStyle(facility: string) {
  switch (facility) {
    case 'TWR':
      return {
        backgroundColor: deckColor('#9b1d2d', 224),
        borderColor: deckColor('#f87171', 88),
      };
    case 'GND':
      return {
        backgroundColor: deckColor('#0c745b', 222),
        borderColor: deckColor('#5eead4', 88),
      };
    case 'DEL':
      return {
        backgroundColor: deckColor('#035f8c', 218),
        borderColor: deckColor('#7dd3fc', 88),
      };
    default:
      return {
        backgroundColor: deckColor('#334155', 216),
        borderColor: deckColor('#cbd5e1', 66),
      };
  }
}

function isAirportBadgeFacility(facility: string) {
  return facility === 'TWR' || facility === 'GND' || facility === 'DEL';
}

function sortedVatsimStations(stations: VatsimStation[]) {
  return [...stations].sort((left, right) => {
    const rankDelta = vatsimStationFacilityRank(left.facility) - vatsimStationFacilityRank(right.facility);
    return rankDelta || left.callsign.localeCompare(right.callsign);
  });
}

function collectVatsimStationGroups(stations: VatsimStation[]) {
  const groups = new Map<string, VatsimStationGroup>();
  for (const station of stations) {
    if (!isFiniteCoordinate(station.latitude, station.longitude)) continue;
    const key = station.airportIcao ?? station.callsign;
    const existing = groups.get(key);
    if (existing) {
      existing.stations.push(station);
      continue;
    }
    groups.set(key, {
      airportIcao: station.airportIcao ?? null,
      airportName: station.airportName ?? null,
      latitude: station.latitude,
      longitude: station.longitude,
      stations: [station],
    });
  }

  return [...groups.values()].sort((left, right) => {
    const leftKey = left.airportIcao ?? left.stations[0]?.callsign ?? '';
    const rightKey = right.airportIcao ?? right.stations[0]?.callsign ?? '';
    return leftKey.localeCompare(rightKey) || left.longitude - right.longitude;
  });
}

function stationBadgeEntries(stations: VatsimStation[]) {
  const entries = new Map<string, VatsimStation[]>();
  for (const station of sortedVatsimStations(stations)) {
    if (!isAirportBadgeFacility(station.facility)) continue;
    const existing = entries.get(station.facility);
    if (existing) {
      existing.push(station);
    } else {
      entries.set(station.facility, [station]);
    }
  }
  return [...entries.entries()].map(([facility, facilityStations]) => ({ facility, stations: facilityStations }));
}

function stationBadgeYOffset(anchor: VatsimStationBadgeAnchor) {
  if (anchor.showAirportLabel) return Math.round(anchor.airportLabelOffsetY + 13);
  return Math.round(anchor.iconSize / 2 + 8);
}

function stationBadgeData(group: VatsimStationGroup, anchor: VatsimStationBadgeAnchor): VatsimStationBadgeDatum[] {
  const entries = stationBadgeEntries(group.stations);
  if (entries.length === 0) return [];

  const sortedGroupStations = sortedVatsimStations(group.stations);
  const totalWidth = entries.length * STATION_BADGE_SIZE + Math.max(0, entries.length - 1) * STATION_BADGE_GAP;
  const left = -totalWidth / 2 + STATION_BADGE_SIZE / 2;
  const airportKey = group.airportIcao ?? sortedGroupStations[0]?.callsign ?? 'VATSIM';
  const yOffset = stationBadgeYOffset(anchor);

  return entries.map((entry, index) => {
    const style = vatsimStationBadgeStyle(entry.facility);
    return {
      id: `${airportKey}:${anchor.position[0].toFixed(4)}:${entry.facility}`,
      airportIcao: group.airportIcao,
      airportName: group.airportName,
      position: anchor.position,
      facility: entry.facility,
      label: vatsimStationBadgeLabel(entry.facility),
      offset: [left + index * (STATION_BADGE_SIZE + STATION_BADGE_GAP), yOffset],
      backgroundColor: style.backgroundColor,
      borderColor: style.borderColor,
      stations: entry.stations,
      groupStations: sortedGroupStations,
      count: sortedGroupStations.length,
    };
  });
}

function airportBadgeAnchorsByIcao(anchors: VatsimStationBadgeAnchor[]) {
  const anchorsByIcao = new Map<string, VatsimStationBadgeAnchor[]>();
  for (const anchor of anchors) {
    const icao = anchor.icao.trim().toUpperCase();
    if (!icao) continue;
    const existing = anchorsByIcao.get(icao);
    if (existing) {
      existing.push(anchor);
    } else {
      anchorsByIcao.set(icao, [anchor]);
    }
  }
  return anchorsByIcao;
}

export function buildVatsimStationBadgeData(stations: VatsimStation[], airportAnchors: VatsimStationBadgeAnchor[]) {
  const anchorsByIcao = airportBadgeAnchorsByIcao(airportAnchors);
  return collectVatsimStationGroups(stations).flatMap((group) => {
    const icao = group.airportIcao?.trim().toUpperCase();
    if (!icao) return [];
    const anchors = anchorsByIcao.get(icao) ?? [];
    return anchors.flatMap((anchor) => stationBadgeData(group, anchor));
  });
}

export function buildVatsimSectorFeatureCollection(sectors: VatsimActiveSector[]): VatsimSectorFeatureCollection {
  return {
    type: 'FeatureCollection',
    features: sectors.map((sector) => ({
      type: 'Feature',
      properties: sector,
      geometry: sector.geometry,
    })),
  };
}

export function buildVatsimSectorLabelData(sectors: VatsimActiveSector[]) {
  const groups = new Map<string, VatsimActiveSector[]>();

  for (const sector of sectors) {
    if (!isFiniteCoordinate(sector.labelLatitude, sector.labelLongitude)) continue;
    const key = [
      (sector.labelLatitude as number).toFixed(4),
      (sector.labelLongitude as number).toFixed(4),
    ].join(':');
    const group = groups.get(key);
    if (group) {
      group.push(sector);
    } else {
      groups.set(key, [sector]);
    }
  }

  return [...groups.values()].flatMap((group) => {
    const sortedGroup = [...group].sort((left, right) => (
      left.facility.localeCompare(right.facility) || left.callsign.localeCompare(right.callsign)
    ));
    const centerIndex = (sortedGroup.length - 1) / 2;

    return sortedGroup.map((sector, index): VatsimSectorLabelDatum => ({
      ...sector,
      labelOffset: [0, Math.round((index - centerIndex) * SECTOR_LABEL_STACK_GAP)],
    }));
  });
}

function formatVatsimRange(value: number | null | undefined) {
  return typeof value === 'number' && Number.isFinite(value) ? `${Math.round(value)} nm` : '--';
}

function vatsimControllerLine(name: string | null | undefined) {
  return name?.trim() ? escapeHtml(name.trim()) : 'VATSIM';
}

export function vatsimSectorTooltip(sector: VatsimActiveSector) {
  const title = sector.name?.trim() ? sector.name.trim() : sector.id;
  return `
    <div class="vatsim-tooltip">
      <div class="vatsim-tooltip__head">
        <b>${escapeHtml(sector.callsign)}</b>
        <span>${escapeHtml(sector.facility)}</span>
      </div>
      <div class="vatsim-tooltip__title">${escapeHtml(title)}</div>
      <div class="vatsim-tooltip__row"><span>频率</span><b>${escapeHtml(sector.frequency ?? '--')}</b></div>
      <div class="vatsim-tooltip__row"><span>范围</span><b>${escapeHtml(formatVatsimRange(sector.visualRangeNm))}</b></div>
      <div class="vatsim-tooltip__row"><span>管制员</span><b>${vatsimControllerLine(sector.controllerName)}</b></div>
    </div>
  `;
}

export function vatsimStationBadgeTooltip(badge: VatsimStationBadgeDatum) {
  const airport = badge.airportIcao
    ? `${badge.airportIcao}${badge.airportName ? ` · ${badge.airportName}` : ''}`
    : badge.airportName ?? 'Airport';
  return `
    <div class="vatsim-tooltip">
      <div class="vatsim-tooltip__head">
        <b>${escapeHtml(airport)}</b>
        <span>${badge.count}</span>
      </div>
      ${badge.groupStations
        .map((station) => `
          <div class="vatsim-tooltip__station">
            <span>${escapeHtml(station.facility)}</span>
            <b>${escapeHtml(station.callsign)}</b>
            <em>${escapeHtml(station.frequency ?? '--')}</em>
          </div>
        `)
        .join('')}
    </div>
  `;
}
