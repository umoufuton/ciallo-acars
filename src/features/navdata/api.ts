import { invoke } from '@tauri-apps/api/core';

import type {
  NavdataProcedureListResult,
  NavdataProcedureType,
  NavdataResolvedRoute,
  NavdataRunwayListResult,
  NavdataStructuredRoutePayload,
} from '@/features/navdata/types';

export function listNavdataRunways(airportIcao: string) {
  return invoke<NavdataRunwayListResult>('navdata_list_runways', { airportIcao });
}

export function listNavdataProcedures(airportIcao: string, procedureType: NavdataProcedureType) {
  return invoke<NavdataProcedureListResult>('navdata_list_procedures', { airportIcao, procedureType });
}

export function resolveNavdataStructuredRoute(payload: NavdataStructuredRoutePayload) {
  return invoke<NavdataResolvedRoute>('navdata_resolve_structured_route', { payload });
}
