import type { AirportMetarStatus } from '@/features/weather/types';
import { extractMetarHighlights } from '@/features/weather/lib/metarParser';
import { formatCopy, useI18n } from '@/i18n';

function formatMetarUpdatedAt(timestamp: number | null | undefined, locale: string, copy: ReturnType<typeof useI18n>['copy']) {
  if (!timestamp) return copy.weather.updatedUnknown;
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return copy.weather.updatedUnknown;
  return formatCopy(copy.weather.updatedAt, {
    time: date.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', hour12: false }),
  });
}

export function WeatherHudBlock({ label, icao, metar }: { label: string; icao: string; metar: AirportMetarStatus }) {
  const { copy, locale } = useI18n();
  const highlights = extractMetarHighlights(metar.raw);
  const updatedLabel = metar.loading && metar.updatedAt == null ? copy.weather.updating : formatMetarUpdatedAt(metar.updatedAt, locale, copy);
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
        {metar.loading && !metar.raw ? copy.weather.metarLoading : metar.raw ?? metar.error ?? copy.weather.metarPending}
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
