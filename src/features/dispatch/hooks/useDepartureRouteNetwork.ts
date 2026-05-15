import { useEffect, useState } from 'react';
import { fetchDepartureRouteNetwork } from '@/features/dispatch/api';
import type { DepartureRouteNetwork, SelectedAirport } from '@/features/dispatch/uiTypes';

function normalizeIcao(value: string | null | undefined) {
  return value?.trim().toUpperCase() || '';
}

export function useDepartureRouteNetwork(departureAirport: SelectedAirport | null, enabled: boolean) {
  const [network, setNetwork] = useState<DepartureRouteNetwork>({
    status: 'idle',
    departureIcao: null,
    routeCount: 0,
    routes: [],
  });

  useEffect(() => {
    const dep = normalizeIcao(departureAirport?.icao);
    if (!enabled || dep.length !== 4) {
      setNetwork({
        status: 'idle',
        departureIcao: dep || null,
        routeCount: 0,
        routes: [],
      });
      return undefined;
    }

    const controller = new AbortController();
    setNetwork({
      status: 'checking',
      departureIcao: dep,
      routeCount: 0,
      routes: [],
    });

    fetchDepartureRouteNetwork(dep, controller.signal)
      .then((routes) => {
        if (controller.signal.aborted) return;
        setNetwork({
          status: routes.length > 0 ? 'available' : 'empty',
          departureIcao: dep,
          routeCount: routes.length,
          routes,
        });
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setNetwork({
          status: 'error',
          departureIcao: dep,
          routeCount: 0,
          routes: [],
        });
      });

    return () => controller.abort();
  }, [departureAirport?.icao, enabled]);

  return network;
}
