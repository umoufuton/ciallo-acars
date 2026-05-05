import type { AirportMetarStatus } from '@/features/weather/types';
import { extractMetarHighlights } from '@/features/weather/lib/metarParser';

function formatMetarUpdatedAt(timestamp: number | null | undefined) {
  if (!timestamp) return 'Updated --:--';
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return 'Updated --:--';
  return `Updated ${date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })}`;
}

export function WeatherHudBlock({ label, icao, metar }: { label: string; icao: string; metar: AirportMetarStatus }) {
  const highlights = extractMetarHighlights(metar.raw);
  const updatedLabel = metar.loading && metar.updatedAt == null ? 'Updating...' : formatMetarUpdatedAt(metar.updatedAt);
  return (
    <div className="rounded-[9px] border border-white/[0.09] bg-black/35 px-2.5 py-2">
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <span className="text-[9px] uppercase tracking-[0.18em] text-[#6b7280]">{label}</span>
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate font-mono text-[8px] uppercase tracking-[0.12em] text-[#697383]">{updatedLabel}</span>
          <span className="font-mono text-[10px] text-[#e5e7eb]">{icao}</span>
        </span>
      </div>
      <div className="mb-2 rounded-[7px] bg-white/[0.03] px-2 py-1.5 font-mono text-[9px] leading-4 text-[#b9c4d3]">
        {metar.loading && !metar.raw ? 'METAR LOADING' : metar.raw ?? metar.error ?? 'METAR PENDING'}
      </div>
      <div className="grid grid-cols-2 gap-1.5">
        {highlights.map((item) => (
          <div key={`${label}-${item.label}`} className="rounded-[7px] bg-white/[0.035] px-2 py-1 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.04)]">
            <div className="text-[8px] uppercase tracking-[0.14em] text-[#6f7784]">{item.label}</div>
            <div className="mt-0.5 truncate text-[9px] text-[#d9e2ef]" title={item.value}>
              {item.value}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
