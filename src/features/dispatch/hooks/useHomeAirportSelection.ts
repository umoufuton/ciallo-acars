import { useCallback, useEffect, useRef, useState } from 'react';
import { searchAirports as searchAirportRecords } from '@/features/dispatch/api';
import type { AirportSearchApiRecord } from '@/features/dispatch/types';
import type { SelectedAirport } from '@/features/dispatch/uiTypes';
import type { AirportMapPoint } from '@/features/maps/types';
import { fetchMetarByIcao } from '@/features/weather/api';
import { summarizeMetar } from '@/features/weather/lib/metarParser';
import type { AirportMetarStatus } from '@/features/weather/types';
import type { DispatchedFlight } from '@/stores/dispatch';

const EMPTY_AIRPORT_METAR: AirportMetarStatus = {
  loading: false,
  raw: null,
  summary: null,
  error: null,
  updatedAt: null,
};

const METAR_REFRESH_INTERVAL_MS = 5 * 60 * 1000;

export type AirportPickerRole = 'departure' | 'arrival';

function normalizeIcao(value: string | null | undefined) {
  return value?.trim().toUpperCase() || '';
}

function toNumber(value: unknown, fallback = 0) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function toNullableNumber(value: unknown): number | null {
  const parsed = toNumber(value, Number.NaN);
  return Number.isFinite(parsed) ? parsed : null;
}

function toSelectedAirport(record: AirportSearchApiRecord): SelectedAirport | null {
  const icao = normalizeIcao(record.icao_code);
  if (icao.length !== 4) return null;
  const iata = typeof record.iata_code === 'string' && record.iata_code.trim() ? record.iata_code.trim().toUpperCase() : null;
  const name = typeof record.name === 'string' && record.name.trim() ? record.name.trim() : icao;
  return {
    icao,
    iata,
    name,
    latitude: toNullableNumber(record.latitude),
    longitude: toNullableNumber(record.longitude),
    category: typeof record.category === 'string' && record.category.trim() ? record.category.trim() : null,
    countryName: typeof record.country_name === 'string' && record.country_name.trim() ? record.country_name.trim() : null,
    isBase: record.is_base === true,
  };
}

function selectedAirportFromMapPoint(airport: AirportMapPoint): SelectedAirport {
  return {
    icao: airport.icao,
    iata: airport.iata,
    name: airport.name ?? airport.icao,
    latitude: airport.latitude,
    longitude: airport.longitude,
    category: airport.category,
    countryName: null,
    isBase: airport.isBase,
  };
}

async function searchAirports(query: string, signal?: AbortSignal): Promise<SelectedAirport[]> {
  const response = await searchAirportRecords(query, signal);
  return (response.data ?? [])
    .map(toSelectedAirport)
    .filter((airport): airport is SelectedAirport => airport != null);
}

type UseHomeAirportSelectionParams = {
  dispatch: DispatchedFlight | null;
  localQuickDispatchActive: boolean;
  onLocalDispatchRestored: () => void;
  onClearRouteDraft: () => void;
};

export function useHomeAirportSelection({
  dispatch,
  localQuickDispatchActive,
  onLocalDispatchRestored,
  onClearRouteDraft,
}: UseHomeAirportSelectionParams) {
  const [departure, setDeparture] = useState('');
  const [arrival, setArrival] = useState('');
  const [departureAirport, setDepartureAirport] = useState<SelectedAirport | null>(null);
  const [arrivalAirport, setArrivalAirport] = useState<SelectedAirport | null>(null);
  const [departureMetar, setDepartureMetar] = useState<AirportMetarStatus>(EMPTY_AIRPORT_METAR);
  const [arrivalMetar, setArrivalMetar] = useState<AirportMetarStatus>(EMPTY_AIRPORT_METAR);
  const metarRequestSeqRef = useRef<Record<AirportPickerRole, number>>({ departure: 0, arrival: 0 });
  const [airportSearchRole, setAirportSearchRole] = useState<AirportPickerRole | null>(null);
  const [airportSearchQuery, setAirportSearchQuery] = useState('');
  const [airportSearchResults, setAirportSearchResults] = useState<SelectedAirport[]>([]);
  const [airportSearchLoading, setAirportSearchLoading] = useState(false);
  const [airportSearchError, setAirportSearchError] = useState<string | null>(null);

  const loadMetarForAirport = useCallback((role: AirportPickerRole, airport: SelectedAirport) => {
    const setMetar = role === 'departure' ? setDepartureMetar : setArrivalMetar;
    const requestId = metarRequestSeqRef.current[role] + 1;
    metarRequestSeqRef.current[role] = requestId;
    setMetar((current) => ({ ...current, loading: true, error: null }));
    void fetchMetarByIcao(airport.icao)
      .then((raw) => {
        if (metarRequestSeqRef.current[role] !== requestId) return;
        setMetar({
          loading: false,
          raw,
          summary: summarizeMetar(raw),
          error: raw ? null : 'METAR unavailable',
          updatedAt: Date.now(),
        });
      })
      .catch((error) => {
        if (metarRequestSeqRef.current[role] !== requestId) return;
        setMetar((current) => ({
          loading: false,
          raw: current.raw,
          summary: current.summary,
          error: error instanceof Error ? error.message : 'METAR 查询失败',
          updatedAt: current.updatedAt,
        }));
      });
  }, []);

  useEffect(() => {
    if (!dispatch?.localOnly) return;
    onLocalDispatchRestored();
    if (dispatch.localDepartureAirport) {
      setDepartureAirport(dispatch.localDepartureAirport);
      setDeparture(dispatch.localDepartureAirport.icao);
    } else if (normalizeIcao(dispatch.departureIcao)) {
      setDeparture(dispatch.departureIcao);
    }
    if (dispatch.localArrivalAirport) {
      setArrivalAirport(dispatch.localArrivalAirport);
      setArrival(dispatch.localArrivalAirport.icao);
    } else if (normalizeIcao(dispatch.arrivalIcao)) {
      setArrival(dispatch.arrivalIcao);
    }
  }, [dispatch, onLocalDispatchRestored]);

  useEffect(() => {
    if (!airportSearchRole) return undefined;
    const query = airportSearchQuery.trim();
    if (query.length < 2) {
      setAirportSearchResults([]);
      setAirportSearchLoading(false);
      setAirportSearchError(null);
      return undefined;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setAirportSearchLoading(true);
      setAirportSearchError(null);
      searchAirports(query, controller.signal)
        .then((airports) => {
          setAirportSearchResults(airports);
          setAirportSearchError(null);
        })
        .catch((error) => {
          if (controller.signal.aborted) return;
          setAirportSearchResults([]);
          setAirportSearchError(error instanceof Error ? error.message : '机场搜索失败');
        })
        .finally(() => {
          if (!controller.signal.aborted) setAirportSearchLoading(false);
        });
    }, 220);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [airportSearchQuery, airportSearchRole]);

  useEffect(() => {
    if (!departureAirport) {
      metarRequestSeqRef.current.departure += 1;
      setDepartureMetar(EMPTY_AIRPORT_METAR);
      return;
    }
    loadMetarForAirport('departure', departureAirport);
    const timer = window.setInterval(() => {
      loadMetarForAirport('departure', departureAirport);
    }, METAR_REFRESH_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [departureAirport, loadMetarForAirport]);

  useEffect(() => {
    if (!arrivalAirport) {
      metarRequestSeqRef.current.arrival += 1;
      setArrivalMetar(EMPTY_AIRPORT_METAR);
      return;
    }
    loadMetarForAirport('arrival', arrivalAirport);
    const timer = window.setInterval(() => {
      loadMetarForAirport('arrival', arrivalAirport);
    }, METAR_REFRESH_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [arrivalAirport, loadMetarForAirport]);

  const openAirportSearch = useCallback((role: AirportPickerRole) => {
    if (localQuickDispatchActive || dispatch) return;
    const airport = role === 'departure' ? departureAirport : arrivalAirport;
    const draft = role === 'departure' ? departure : arrival;
    setAirportSearchRole(role);
    setAirportSearchQuery(airport?.icao ?? draft ?? '');
    setAirportSearchResults([]);
    setAirportSearchError(null);
  }, [arrival, arrivalAirport, departure, departureAirport, dispatch, localQuickDispatchActive]);

  const applyAirportSelection = useCallback((role: AirportPickerRole, airport: SelectedAirport) => {
    if (localQuickDispatchActive || dispatch) return;
    if (role === 'departure') {
      setDepartureAirport(airport);
      setDeparture(airport.icao);
    } else {
      setArrivalAirport(airport);
      setArrival(airport.icao);
    }
    loadMetarForAirport(role, airport);
  }, [dispatch, loadMetarForAirport, localQuickDispatchActive]);

  const handleSelectAirport = useCallback((airport: SelectedAirport) => {
    if (!airportSearchRole) return;
    applyAirportSelection(airportSearchRole, airport);
    setAirportSearchRole(null);
  }, [airportSearchRole, applyAirportSelection]);

  const handleMapAirportPick = useCallback((role: AirportPickerRole, airport: AirportMapPoint) => {
    if (localQuickDispatchActive || dispatch) return;
    applyAirportSelection(role, selectedAirportFromMapPoint(airport));
  }, [applyAirportSelection, dispatch, localQuickDispatchActive]);

  const handleClearAirport = useCallback((role: AirportPickerRole) => {
    if (role === 'departure') {
      setDepartureAirport(null);
      setDeparture('');
      setDepartureMetar(EMPTY_AIRPORT_METAR);
    } else {
      setArrivalAirport(null);
      setArrival('');
      setArrivalMetar(EMPTY_AIRPORT_METAR);
    }
    if (airportSearchRole === role) {
      setAirportSearchRole(null);
      setAirportSearchQuery('');
      setAirportSearchResults([]);
      setAirportSearchError(null);
      setAirportSearchLoading(false);
    }
    onClearRouteDraft();
  }, [airportSearchRole, onClearRouteDraft]);

  return {
    departure,
    arrival,
    departureAirport,
    arrivalAirport,
    departureMetar,
    arrivalMetar,
    airportSearchRole,
    airportSearchQuery,
    airportSearchResults,
    airportSearchLoading,
    airportSearchError,
    openAirportSearch,
    setDeparture,
    setArrival,
    setAirportSearchQuery,
    setAirportSearchRole,
    handleSelectAirport,
    handleMapAirportPick,
    handleClearAirport,
  };
}
