import { useEffect, useState } from 'react';
import { fetchRouteCandidates } from '@/features/dispatch/api';
import type { RouteAvailability, SelectedAirport } from '@/features/dispatch/uiTypes';

function normalizeIcao(value: string | null | undefined) {
  return value?.trim().toUpperCase() || '';
}

export function useRouteAvailability(departureAirport: SelectedAirport | null, arrivalAirport: SelectedAirport | null) {
  const [routeAvailability, setRouteAvailability] = useState<RouteAvailability>({
    status: 'idle',
    departureIcao: null,
    arrivalIcao: null,
    routeCount: 0,
    routes: [],
  });

  useEffect(() => {
    const dep = normalizeIcao(departureAirport?.icao);
    const arr = normalizeIcao(arrivalAirport?.icao);
    if (dep.length !== 4 || arr.length !== 4 || dep === arr) {
      setRouteAvailability({
        status: 'idle',
        departureIcao: dep || null,
        arrivalIcao: arr || null,
        routeCount: 0,
        routes: [],
      });
      return undefined;
    }

    const controller = new AbortController();
    setRouteAvailability({
      status: 'checking',
      departureIcao: dep,
      arrivalIcao: arr,
      routeCount: 0,
      routes: [],
    });

    fetchRouteCandidates(dep, arr, controller.signal)
      .then((routes) => {
        if (controller.signal.aborted) return;
        setRouteAvailability({
          status: routes.length > 0 ? 'available' : 'empty',
          departureIcao: dep,
          arrivalIcao: arr,
          routeCount: routes.length,
          routes,
        });
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setRouteAvailability({
          status: 'error',
          departureIcao: dep,
          arrivalIcao: arr,
          routeCount: 0,
          routes: [],
        });
      });

    return () => controller.abort();
  }, [arrivalAirport?.icao, departureAirport?.icao]);

  return routeAvailability;
}
