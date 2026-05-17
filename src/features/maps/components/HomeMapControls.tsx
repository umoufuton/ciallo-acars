import { CircleDot, CloudRain, MapPin, Plane, Radio, Wind } from 'lucide-react';
import { cn } from '@/lib/utils';

export function HomeMapControls({
  liveFlightCount = 0,
  weatherEnabled,
  windRequested,
  windOpacity,
  airportLayerEnabled,
  routePointInfoEnabled,
  labelsEnabled,
  simconnectStatus,
  onToggleWeather,
  onToggleWind,
  onWindOpacityChange,
  onToggleAirportLayer,
  onToggleRoutePointInfo,
  onToggleLabels,
}: {
  liveFlightCount?: number;
  weatherEnabled: boolean;
  windRequested: boolean;
  windOpacity: number;
  airportLayerEnabled: boolean;
  routePointInfoEnabled: boolean;
  labelsEnabled: boolean;
  simconnectStatus: string;
  onToggleWeather: () => void;
  onToggleWind: () => void;
  onWindOpacityChange: (value: number) => void;
  onToggleAirportLayer: () => void;
  onToggleRoutePointInfo: () => void;
  onToggleLabels: () => void;
}) {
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
            {weatherEnabled ? '降水 ON' : '降水 OFF'}
          </button>
          <span className="h-3.5 w-px bg-white/[0.14]" />
          <button
            type="button"
            onClick={onToggleWind}
            className={cn(
              'inline-flex items-center gap-1 rounded-[6px] border px-1.5 py-0.5 transition-colors',
              windRequested ? 'border-teal-300/25 bg-teal-300/12 text-teal-100' : 'border-white/[0.14] bg-white/[0.04] text-[#b5bfce]'
            )}
          >
            <Wind className="h-3 w-3" />
            {windRequested ? '高空风 ON' : '高空风 OFF'}
          </button>
          {windRequested ? (
            <>
              <input
                type="range"
                min={20}
                max={85}
                value={windOpacity}
                onChange={(event) => onWindOpacityChange(Number(event.target.value))}
                className="h-3 w-18 accent-teal-300"
                title="高空风图层透明度"
              />
              <span className="font-mono text-[9px] text-[#9eb3cb]">{Math.round(windOpacity)}%</span>
            </>
          ) : null}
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
            {airportLayerEnabled ? '机场 ON' : '机场 OFF'}
          </button>
          <span className="h-3.5 w-px bg-white/[0.14]" />
          <button
            type="button"
            onClick={onToggleRoutePointInfo}
            className={cn(
              'inline-flex items-center gap-1 rounded-[6px] border px-1.5 py-0.5 transition-colors',
              routePointInfoEnabled ? 'border-rose-200/25 bg-rose-200/10 text-rose-100' : 'border-white/[0.14] bg-white/[0.04] text-[#b5bfce]'
            )}
            title="航迹航点信息"
          >
            <CircleDot className="h-3 w-3" />
            {routePointInfoEnabled ? '航点 ON' : '航点 OFF'}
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
            {labelsEnabled ? '地图标注 ON' : '地图标注 OFF'}
          </button>
        </div>
        <div className="pointer-events-none flex items-center gap-2 rounded-[8px] border border-white/[0.12] bg-black/50 px-2 py-1 text-[10px] text-[#cbd5e1] backdrop-blur-sm">
          <div className="inline-flex items-center gap-1.5">
            <Plane className="h-3 w-3 text-cyan-100/85" />
            <span className="font-mono text-[10px] text-cyan-100">{Math.max(0, liveFlightCount)}</span>
            <span className="uppercase tracking-[0.08em] text-[#9ba7b7]">Live Flights</span>
          </div>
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
            <span className="uppercase tracking-[0.08em] text-[#9ba7b7]">SimConnect</span>
            <span className="font-mono text-[9px] text-[#d9e2ef]">
              {simconnectStatus === 'connected' ? 'ONLINE' : simconnectStatus === 'connecting' ? 'CONNECTING' : 'OFFLINE'}
            </span>
          </div>
        </div>
      </div>
    </>
  );
}
