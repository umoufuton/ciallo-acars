import { useEffect, useState } from 'react';
import { listNavdataProcedures, listNavdataRunways } from '@/features/navdata/api';
import { applyVatsimArrivalRunwayStatus, applyVatsimDepartureRunwayStatus } from '@/features/navdata/runwayOperations';
import type { ProcedureCatalogState } from '@/features/navdata/types';
import type { DispatchedFlight } from '@/stores/dispatch';
import { fetchVatsimSnapshot } from '@/features/vatsim/api';
import type { VatsimSnapshot } from '@/features/vatsim/types';

const EMPTY_PROCEDURE_CATALOG: ProcedureCatalogState = {
  airportIcao: null,
  loading: false,
  runways: [],
  sids: [],
  stars: [],
  approaches: [],
  warnings: [],
  error: null,
};

function normalizeIcao(value: string | null | undefined) {
  return value?.trim().toUpperCase() || '';
}

export function useProcedureCatalogs(dispatch: DispatchedFlight | null) {
  const [departureProcedures, setDepartureProcedures] = useState<ProcedureCatalogState>(EMPTY_PROCEDURE_CATALOG);
  const [arrivalProcedures, setArrivalProcedures] = useState<ProcedureCatalogState>(EMPTY_PROCEDURE_CATALOG);
  const [atisSnapshot, setAtisSnapshot] = useState<VatsimSnapshot | null>(null);

  useEffect(() => {
    const departureIcao = normalizeIcao(dispatch?.departureIcao);
    const arrivalIcao = normalizeIcao(dispatch?.arrivalIcao);
    if (departureIcao.length !== 4 || arrivalIcao.length !== 4) {
      setAtisSnapshot(null);
      return undefined;
    }
    let cancelled = false;
    void fetchVatsimSnapshot()
      .then((snapshot) => { if (!cancelled) setAtisSnapshot(snapshot); })
      .catch(() => { if (!cancelled) setAtisSnapshot(null); });
    return () => { cancelled = true; };
  }, [dispatch?.departureIcao, dispatch?.arrivalIcao]);

  useEffect(() => {
    const icao = normalizeIcao(dispatch?.departureIcao);
    if (icao.length !== 4) {
      setDepartureProcedures(EMPTY_PROCEDURE_CATALOG);
      return undefined;
    }

    let cancelled = false;
    setDepartureProcedures((current) => ({
      ...current,
      airportIcao: icao,
      loading: true,
      error: null,
    }));

    void Promise.allSettled([
      listNavdataRunways(icao),
      listNavdataProcedures(icao, 'SID'),
    ])
      .then(([runwaysResult, sidsResult]) => {
        if (cancelled) return;
        const runways = runwaysResult.status === 'fulfilled' ? runwaysResult.value : null;
        const sids = sidsResult.status === 'fulfilled' ? sidsResult.value : null;
        console.info('[navdata] departure procedures debug', sids?.debug ?? sidsResult);
        setDepartureProcedures({
          airportIcao: icao,
          loading: false,
          runways: applyVatsimDepartureRunwayStatus(runways?.runways ?? [], icao, atisSnapshot),
          sids: sids?.procedures ?? [],
          stars: [],
          approaches: [],
          warnings: runways?.warnings ?? [],
          error: sidsResult.status === 'rejected' ? String(sidsResult.reason) : null,
        });
      })
      .catch((error) => {
        if (cancelled) return;
        setDepartureProcedures({
          ...EMPTY_PROCEDURE_CATALOG,
          airportIcao: icao,
          error: error instanceof Error ? error.message : String(error),
        });
      });

    return () => {
      cancelled = true;
    };
  }, [dispatch?.departureIcao, atisSnapshot]);

  useEffect(() => {
    const icao = normalizeIcao(dispatch?.arrivalIcao);
    if (icao.length !== 4) {
      setArrivalProcedures(EMPTY_PROCEDURE_CATALOG);
      return undefined;
    }

    let cancelled = false;
    setArrivalProcedures((current) => ({
      ...current,
      airportIcao: icao,
      loading: true,
      error: null,
    }));

    void Promise.allSettled([
      listNavdataRunways(icao),
      listNavdataProcedures(icao, 'STAR'),
      listNavdataProcedures(icao, 'APPROACH'),
    ])
      .then(([runwaysResult, starsResult, approachesResult]) => {
        if (cancelled) return;
        const runways = runwaysResult.status === 'fulfilled' ? runwaysResult.value : null;
        const stars = starsResult.status === 'fulfilled' ? starsResult.value : null;
        const approaches = approachesResult.status === 'fulfilled' ? approachesResult.value : null;
        console.info('[navdata] arrival STAR debug', stars?.debug ?? starsResult);
        console.info('[navdata] arrival APPROACH debug', approaches?.debug ?? approachesResult);
        setArrivalProcedures({
          airportIcao: icao,
          loading: false,
          runways: applyVatsimArrivalRunwayStatus(runways?.runways ?? [], icao, atisSnapshot),
          sids: [],
          stars: stars?.procedures ?? [],
          approaches: approaches?.procedures ?? [],
          warnings: runways?.warnings ?? [],
          error: starsResult.status === 'rejected' ? String(starsResult.reason) : null,
        });
      })
      .catch((error) => {
        if (cancelled) return;
        setArrivalProcedures({
          ...EMPTY_PROCEDURE_CATALOG,
          airportIcao: icao,
          error: error instanceof Error ? error.message : String(error),
        });
      });

    return () => {
      cancelled = true;
    };
  }, [dispatch?.arrivalIcao, atisSnapshot]);

  return {
    departureProcedures,
    arrivalProcedures,
  };
}
