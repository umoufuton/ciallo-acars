import type { DispatchProcedureSelection } from '@/stores/dispatch';

export type NavdataRoutePoint = {
  ident: string;
  kind: string;
  lat: number;
  lon: number;
};

export type NavdataRouteSegment = {
  kind: string;
  name?: string | null;
  from: string;
  to: string;
  points: NavdataRoutePoint[];
};

export type NavdataResolvedRoute = {
  ok: boolean;
  source: 'navigraph' | 'msfs_stock' | 'third_party' | 'none';
  cycle?: string | null;
  points: NavdataRoutePoint[];
  segments: NavdataRouteSegment[];
  warnings: Array<{
    code: string;
    token?: string | null;
    message: string;
  }>;
};

export type NavdataStructuredRoutePayload = {
  departure: string;
  arrival: string;
  route?: string | null;
  sid?: DispatchProcedureSelection | null;
  star?: DispatchProcedureSelection | null;
  approach?: DispatchProcedureSelection | null;
};

export type NavdataProcedureVariant = {
  variantKey: string;
  transitionName?: string | null;
  runwayIdent?: string | null;
  routeKind: string;
  pointCount: number;
  firstFix?: string | null;
  lastFix?: string | null;
  minDistanceNm?: number | null;
};

export type NavdataProcedureSummary = {
  name: string;
  procedureType: 'SID' | 'STAR' | 'APPROACH' | string;
  variants: NavdataProcedureVariant[];
};

export type NavdataProcedureListResult = {
  airportIcao: string;
  procedureType: string;
  procedures: NavdataProcedureSummary[];
  debug?: {
    databasePath: string;
    schemaVersion?: string | null;
    airportFound: boolean;
    airportLat?: number | null;
    airportLon?: number | null;
    totalPoints: number;
    totalVariants: number;
    typePoints: number;
    typeVariants: number;
    typeUnownedPoints: number;
    strictPointsBeforeBackfill: number;
    strictVariantsBeforeBackfill: number;
    strictPointsAfterBackfill: number;
    strictVariantsAfterBackfill: number;
    strictProcedureNamesAfterBackfill: number;
    returnedProcedures: number;
    returnedVariants: number;
    ownershipTop: Array<{
      airportIcao?: string | null;
      variants: number;
      points: number;
    }>;
    nearestVariants: Array<{
      procedureName: string;
      variantKey: string;
      currentAirportIcao?: string | null;
      transitionName?: string | null;
      runwayIdent?: string | null;
      firstFix?: string | null;
      lastFix?: string | null;
      pointCount: number;
      minDistanceNm: number;
    }>;
  };
};

export type NavdataProcedureType = 'SID' | 'STAR' | 'APPROACH';

export type NavdataRunwaySummary = {
  ident: string;
  lat?: number | null;
  lon?: number | null;
  heading?: number | null;
  lengthFt?: number | null;
  source?: string | null;
  operationStatus?: 'departure' | 'arrival' | 'both' | 'not_used' | null;
  operationSource?: 'vatsim_atis' | null;
  operationUpdatedAt?: string | null;
};

export type NavdataRunwayListResult = {
  airportIcao: string;
  runways: NavdataRunwaySummary[];
  warnings: string[];
};

export type ProcedureCatalogState = {
  airportIcao: string | null;
  loading: boolean;
  runways: NavdataRunwaySummary[];
  sids: NavdataProcedureSummary[];
  stars: NavdataProcedureSummary[];
  approaches: NavdataProcedureSummary[];
  warnings: string[];
  error: string | null;
};

export type NavdataRouteOverlayState = {
  status: 'idle' | 'resolving' | 'resolved' | 'error';
  key: string | null;
  resolved: NavdataResolvedRoute | null;
  error: string | null;
};
