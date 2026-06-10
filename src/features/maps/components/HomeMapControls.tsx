import { CircleDot, CloudRain, Map, MapPin, Plane, Radio, RadioTower } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useI18n } from '@/i18n';

export function HomeMapControls({
  liveFlightCount = 0,
  weatherEnabled,
  airportLayerEnabled,
  airportGroundLayerEnabled,
  vatsimLayerEnabled,
  vatsimControllerCount = 0,
  routePointInfoEnabled,
  labelsEnabled,
  simconnectStatus,
  onToggleWeather,
  onToggleAirportLayer,
  onToggleAirportGroundLayer,
  onToggleVatsimLayer,
  onToggleRoutePointInfo,
  onToggleLabels,
}: {
  liveFlightCount?: number;
  weatherEnabled: boolean;
  windRequested: boolean;
  windOpacity: number;
  airportLayerEnabled: boolean;
  airportGroundLayerEnabled: boolean;
  vatsimLayerEnabled: boolean;
  vatsimControllerCount?: number;
  routePointInfoEnabled: boolean;
  labelsEnabled: boolean;
  simconnectStatus: string;
  onToggleWeather: () => void;
  onToggleWind: () => void;
  onWindOpacityChange: (value: number) => void;
  onToggleAirportLayer: () => void;
  onToggleAirportGroundLayer: () => void;
  onToggleVatsimLayer: () => void;
  onToggleRoutePointInfo: () => void;
  onToggleLabels: () => void;
}) {
  const { copy } = useI18n();

  return (
    <>
      <div className="absolute right-3 top-3 z-[1200] flex max-w-[min(720px,calc(100%-6rem))] flex-col items-end gap-1.5">
        <div className="flex flex-wrap items-center justify-end gap-1.5 rounded-[8px] border border-white/[0.12] bg-black/50 px-2 py-1.5 text-[10px] text-[#d4dbe8] backdrop-blur-sm">
          <button
            type="button"
            onClick={onToggleWeather}
            className={cn(
              'inline-flex items-center gap-1 rounded-[6px] border px-1.5 py-0.5 transition-colors',
              weatherEnabled ? 'border-sky-300/25 bg-sky-300/12 text-sky-100' : 'border-white/[0.14] bg-white/[0.04] text-[#b5bfce]'
            )}
          >
            <CloudRain className="h-3 w-3" />
            {weatherEnabled ? copy.map.precipitationOn : copy.map.precipitationOff}
          </button>
          <span className="h-3.5 w-px bg-white/[0.14]" />
          <button
            type="button"
            onClick={onToggleAirportGroundLayer}
            className={cn(
              'inline-flex items-center gap-1 rounded-[6px] border px-1.5 py-0.5 transition-colors',
              airportGroundLayerEnabled ? 'border-yellow-200/30 bg-yellow-200/12 text-yellow-100' : 'border-white/[0.14] bg-white/[0.04] text-[#b5bfce]'
            )}
          >
            <Map className="h-3 w-3" />
            {airportGroundLayerEnabled ? copy.map.airportGroundOn : copy.map.airportGroundOff}
          </button>
          <span className="h-3.5 w-px bg-white/[0.14]" />
          <button
            type="button"
            onClick={onToggleVatsimLayer}
            className={cn(
              'inline-flex items-center gap-1 rounded-[6px] border px-1.5 py-0.5 transition-colors',
              vatsimLayerEnabled ? 'border-emerald-200/30 bg-emerald-200/12 text-emerald-100' : 'border-white/[0.14] bg-white/[0.04] text-[#b5bfce]'
            )}
          >
            <RadioTower className="h-3 w-3" />
            {vatsimLayerEnabled ? copy.map.vatsimOn : copy.map.vatsimOff}
          </button>
          <span className="h-3.5 w-px bg-white/[0.14]" />
          <button
            type="button"
            onClick={onToggleAirportLayer}
            className={cn(
              'inline-flex items-center gap-1 rounded-[6px] border px-1.5 py-0.5 transition-colors',
              airportLayerEnabled ? 'border-amber-200/25 bg-amber-200/10 text-amber-100' : 'border-white/[0.14] bg-white/[0.04] text-[#b5bfce]'
            )}
          >
            <Radio className="h-3 w-3" />
            {airportLayerEnabled ? copy.map.airportOn : copy.map.airportOff}
          </button>
          <span className="h-3.5 w-px bg-white/[0.14]" />
          <button
            type="button"
            onClick={onToggleRoutePointInfo}
            className={cn(
              'inline-flex items-center gap-1 rounded-[6px] border px-1.5 py-0.5 transition-colors',
              routePointInfoEnabled ? 'border-rose-200/25 bg-rose-200/10 text-rose-100' : 'border-white/[0.14] bg-white/[0.04] text-[#b5bfce]'
            )}
            title={copy.map.trackWaypointInfo}
          >
            <CircleDot className="h-3 w-3" />
            {routePointInfoEnabled ? copy.map.waypointOn : copy.map.waypointOff}
          </button>
          <span className="h-3.5 w-px bg-white/[0.14]" />
          <button
            type="button"
            onClick={onToggleLabels}
            className={cn(
              'inline-flex items-center gap-1 rounded-[6px] border px-1.5 py-0.5 transition-colors',
              labelsEnabled ? 'border-cyan-300/25 bg-cyan-300/12 text-cyan-100' : 'border-white/[0.14] bg-white/[0.04] text-[#b5bfce]'
            )}
          >
            <MapPin className="h-3 w-3" />
            {labelsEnabled ? copy.map.labelsOn : copy.map.labelsOff}
          </button>
        </div>
        <div className="pointer-events-none flex items-center gap-2 rounded-[8px] border border-white/[0.12] bg-black/50 px-2 py-1 text-[10px] text-[#cbd5e1] backdrop-blur-sm">
          <div className="inline-flex items-center gap-1.5">
            <Plane className="h-3 w-3 text-cyan-100/85" />
            <span className="font-mono text-[10px] text-cyan-100">{Math.max(0, liveFlightCount)}</span>
            <span className="uppercase tracking-[0.08em] text-[#9ba7b7]">{copy.map.liveFlights}</span>
          </div>
          {vatsimLayerEnabled ? (
            <>
              <span className="h-3.5 w-px bg-white/[0.14]" />
              <div className="inline-flex items-center gap-1.5">
                <RadioTower className="h-3 w-3 text-emerald-100/85" />
                <span className="font-mono text-[10px] text-emerald-100">{Math.max(0, vatsimControllerCount)}</span>
                <span className="uppercase tracking-[0.08em] text-[#9ba7b7]">{copy.map.vatsimControllers}</span>
              </div>
            </>
          ) : null}
          <span className="h-3.5 w-px bg-white/[0.14]" />
          <div className="inline-flex items-center gap-1.5">
            <span
              className={cn(
                'h-1.5 w-1.5 rounded-full',
                simconnectStatus === 'connected'
                  ? 'bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.55)]'
                  : simconnectStatus === 'connecting'
                    ? 'bg-amber-300 shadow-[0_0_10px_rgba(252,211,77,0.45)]'
                    : 'bg-white/30'
              )}
            />
            <span className="uppercase tracking-[0.08em] text-[#9ba7b7]">{copy.map.simconnect}</span>
            <span className="font-mono text-[9px] text-[#d9e2ef]">
              {simconnectStatus === 'connected' ? 'ONLINE' : simconnectStatus === 'connecting' ? 'CONNECTING' : 'OFFLINE'}
            </span>
          </div>
        </div>
      </div>
    </>
  );
}
