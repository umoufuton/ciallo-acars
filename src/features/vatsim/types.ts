export type VatsimGeoJsonGeometry = {
  type: string;
  coordinates?: unknown;
  geometries?: VatsimGeoJsonGeometry[];
};

export type VatsimSnapshotStatus = {
  staticRefreshedAt?: string | null;
  liveUpdatedAt?: string | null;
  liveCacheRefreshedAt?: string | null;
  connectedClients?: number | null;
  uniqueUsers?: number | null;
  sectorFacilityCounts?: Record<string, number>;
  stationFacilityCounts?: Record<string, number>;
  unmatchedTerminalCallsigns?: string[];
  estimatedTerminalCallsigns?: string[];
  warnings?: string[];
};

export type VatsimControllerSummary = {
  callsign: string;
  controllerName?: string | null;
  facility: string;
  frequency?: string | null;
  cid?: number | null;
  rating?: number | null;
  server?: string | null;
  visualRangeNm?: number | null;
  logonTime?: string | null;
  lastUpdated?: string | null;
};

export type VatsimActiveSector = {
  id: string;
  name?: string | null;
  callsign: string;
  controllerName?: string | null;
  facility: string;
  frequency?: string | null;
  visualRangeNm?: number | null;
  labelLatitude?: number | null;
  labelLongitude?: number | null;
  bbox: [number, number, number, number];
  geometry: VatsimGeoJsonGeometry;
  oceanic: boolean;
  coverageSource?: 'vatspy_boundary' | 'visual_range_circle' | null;
  logonTime?: string | null;
  lastUpdated?: string | null;
};

export type VatsimStation = {
  callsign: string;
  controllerName?: string | null;
  facility: string;
  frequency?: string | null;
  airportIcao?: string | null;
  airportName?: string | null;
  latitude: number;
  longitude: number;
  radiusNm: number;
  visualRangeNm?: number | null;
  textAtis?: string[];
  logonTime?: string | null;
  lastUpdated?: string | null;
};

export type VatsimSnapshot = {
  status: VatsimSnapshotStatus;
  controllers: VatsimControllerSummary[];
  sectors: VatsimActiveSector[];
  stations: VatsimStation[];
};
