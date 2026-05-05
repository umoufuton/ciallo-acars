import { cn } from '@/lib/utils';
import { HomeMapDataPanel } from '@/features/dispatch/components/QuickDispatchFields';
import type { RouteAvailability } from '@/features/dispatch/uiTypes';
import { WeatherHudBlock } from '@/features/weather/components/WeatherHudBlock';
import type { AirportMetarStatus } from '@/features/weather/types';

export function WeatherRouteCard({
  dep,
  arr,
  departureMetar,
  arrivalMetar,
  routeAvailability,
}: {
  dep: string;
  arr: string;
  departureMetar: AirportMetarStatus;
  arrivalMetar: AirportMetarStatus;
  routeAvailability: RouteAvailability;
}) {
  const routeLabel =
    routeAvailability.status === 'checking'
      ? 'CHECKING'
      : routeAvailability.status === 'available'
        ? `${routeAvailability.routeCount} vCCA ROUTE${routeAvailability.routeCount > 1 ? 'S' : ''}`
        : routeAvailability.status === 'empty'
          ? 'NO vCCA ROUTE'
          : routeAvailability.status === 'error'
            ? 'ROUTE SERVICE ERROR'
            : 'SELECT AIRPORTS';
  const routeTone =
    routeAvailability.status === 'available'
      ? 'border-[#FF6363]/30 bg-[#FF6363]/12 text-rose-100'
      : routeAvailability.status === 'checking'
        ? 'border-amber-200/25 bg-amber-200/10 text-amber-100'
        : 'border-white/[0.08] bg-white/[0.025] text-[#8A94A3]';

  return (
    <HomeMapDataPanel title="Weather">
      <div className="space-y-2">
        <WeatherHudBlock label="Departure" icao={dep} metar={departureMetar} />
        <WeatherHudBlock label="Arrival" icao={arr} metar={arrivalMetar} />
        <div className="flex items-center justify-between rounded-[8px] border border-white/[0.09] bg-black/35 px-2.5 py-1.5 text-[10px]">
          <span className="text-[#7a7a7a]">Route Source</span>
          <span className={cn('rounded-full border px-1.5 py-0.5 font-mono text-[8px] uppercase', routeTone)}>
            {routeLabel}
          </span>
        </div>
      </div>
    </HomeMapDataPanel>
  );
}
