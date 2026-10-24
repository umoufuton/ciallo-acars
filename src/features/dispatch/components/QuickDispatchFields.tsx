import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { MapPin, Pencil, Plane, Radio, Search, UserRound } from 'lucide-react';
import { cn } from '@/lib/utils';
import { normalizeFlightLevelText } from '@/features/dispatch/lib/routeRecords';
import { useI18n } from '@/i18n';

export function HomeMapDataPanel({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="pointer-events-auto rounded-[10px] bg-[rgba(16,16,16,0.78)] p-3 shadow-[0_14px_34px_rgba(0,0,0,0.46),inset_0_0_0_1px_rgba(255,255,255,0.13)] backdrop-blur-xl">
      <div className="flex items-center justify-between gap-2">
        <div className="text-[9px] uppercase tracking-[0.24em] text-[#6b7280]">{title}</div>
        {action}
      </div>
      <div className="mt-2.5">{children}</div>
    </section>
  );
}

export function HudInfoRow({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex min-w-0 items-center justify-between gap-3 text-[10px]">
      <span className="shrink-0 text-[#7a7a7a]">{label}</span>
      <span className="min-w-0 truncate text-right font-mono text-[10px] text-white">{value}</span>
    </div>
  );
}

export function EditableFieldLabel({ children }: { children: ReactNode }) {
  const { copy } = useI18n();

  return (
    <span className="flex items-center justify-between gap-2 text-[8px] uppercase tracking-[0.16em] text-[#8b95a4]">
      <span>{children}</span>
      <span className="rounded-full border border-[#FF6363]/20 bg-[#FF6363]/8 px-1.5 py-0.5 font-mono text-[7px] tracking-[0.08em] text-[#ffb0aa]">{copy.dispatch.editable}</span>
    </span>
  );
}

export function SelectableFieldLabel({ children }: { children: ReactNode }) {
  const { copy } = useI18n();

  return (
    <span className="flex items-center justify-between gap-2 text-[8px] uppercase tracking-[0.16em] text-[#8b95a4]">
      <span>{children}</span>
      <span className="rounded-full border border-sky-200/15 bg-sky-200/[0.06] px-1.5 py-0.5 font-mono text-[7px] tracking-[0.08em] text-[#a9c7df]">{copy.dispatch.selectable}</span>
    </span>
  );
}

export function HudInput({
  value,
  onChange,
  placeholder,
  type = 'text',
  icon = 'edit',
  disabled = false,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  type?: string;
  icon?: 'edit' | 'pax';
  disabled?: boolean;
}) {
  const { copy } = useI18n();
  const Icon = icon === 'pax' ? UserRound : Pencil;
  return (
    <div className="group relative min-w-0">
      <Icon className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-[#FF9C96]/70 transition-colors group-focus-within:text-[#ffd0ca]" />
      <input
        type={type}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder ?? copy.dispatch.fillLater}
        disabled={disabled}
        className="h-7 w-full min-w-0 rounded-[6px] border border-[#FF6363]/18 bg-[#FF6363]/[0.045] px-2 pl-7 font-mono text-[10px] text-white outline-none shadow-[inset_0_0_0_1px_rgba(255,255,255,0.025)] transition-colors placeholder:text-[#665f64] hover:border-[#FF6363]/30 hover:bg-[#FF6363]/[0.065] focus:border-[#FF8A84]/55 focus:bg-[#FF6363]/[0.08] disabled:cursor-not-allowed disabled:border-white/[0.08] disabled:bg-white/[0.025] disabled:text-[#8b95a4]"
      />
    </div>
  );
}

export function HudTextarea({
  value,
  onChange,
  onBlur,
  placeholder,
  disabled = false,
}: {
  value: string;
  onChange: (value: string) => void;
  onBlur?: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
}) {
  const { copy } = useI18n();
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const selectionRef = useRef<{ start: number; end: number } | null>(null);

  useLayoutEffect(() => {
    const selection = selectionRef.current;
    const node = textareaRef.current;
    if (!selection || !node || document.activeElement !== node) return;
    const max = node.value.length;
    node.setSelectionRange(Math.min(selection.start, max), Math.min(selection.end, max));
    selectionRef.current = null;
  }, [value]);

  return (
    <div className="group relative min-w-0">
      <Pencil className="pointer-events-none absolute left-2 top-2 h-3 w-3 text-[#FF9C96]/70 transition-colors group-focus-within:text-[#ffd0ca]" />
      <textarea
        ref={textareaRef}
        value={value}
        onChange={(event) => {
          selectionRef.current = {
            start: event.currentTarget.selectionStart,
            end: event.currentTarget.selectionEnd,
          };
          onChange(event.currentTarget.value);
        }}
        onBlur={(event) => onBlur?.(event.currentTarget.value)}
        placeholder={placeholder ?? copy.dispatch.fillLater}
        rows={3}
        disabled={disabled}
        className="min-h-[70px] w-full min-w-0 resize-y rounded-[6px] border border-[#FF6363]/18 bg-[#FF6363]/[0.045] px-2 py-2 pl-7 font-mono text-[10px] leading-4 text-white outline-none shadow-[inset_0_0_0_1px_rgba(255,255,255,0.025)] transition-colors placeholder:text-[#665f64] hover:border-[#FF6363]/30 hover:bg-[#FF6363]/[0.065] focus:border-[#FF8A84]/55 focus:bg-[#FF6363]/[0.08] disabled:cursor-not-allowed disabled:border-white/[0.08] disabled:bg-white/[0.025] disabled:text-[#8b95a4]"
      />
    </div>
  );
}

export function FlightLevelInput({
  value,
  onChange,
  onCommit,
  disabled = false,
}: {
  value: string;
  onChange: (value: string) => void;
  onCommit?: (value: string) => void;
  disabled?: boolean;
}) {
  const digits = normalizeFlightLevelText(value).replace(/^FL/, '').replace(/\D/g, '');
  return (
    <div className="group grid h-7 min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center rounded-[6px] border border-[#FF6363]/18 bg-[#FF6363]/[0.045] font-mono text-[10px] text-white shadow-[inset_0_0_0_1px_rgba(255,255,255,0.025)] transition-colors hover:border-[#FF6363]/30 hover:bg-[#FF6363]/[0.065] focus-within:border-[#FF8A84]/55 focus-within:bg-[#FF6363]/[0.08]">
      <span className="flex h-full items-center border-r border-white/[0.07] px-2 text-[#FFB0AA]">FL</span>
      <input
        inputMode="numeric"
        value={digits}
        disabled={disabled}
        onChange={(event) => {
          const nextDigits = event.target.value.replace(/\D/g, '').slice(0, 3);
          onChange(nextDigits ? normalizeFlightLevelText(`FL${nextDigits}`) : 'FL');
        }}
        onBlur={(event) => {
          const nextDigits = event.currentTarget.value.replace(/\D/g, '').slice(0, 3);
          onCommit?.(nextDigits ? normalizeFlightLevelText(`FL${nextDigits}`) : normalizeFlightLevelText(value));
        }}
        onKeyDown={(event) => {
          if (event.key !== 'Enter') return;
          event.currentTarget.blur();
        }}
        placeholder="350"
        className="h-full min-w-0 bg-transparent px-2 font-mono text-[10px] text-white outline-none placeholder:text-[#665f64] disabled:cursor-not-allowed disabled:text-[#8b95a4]"
      />
    </div>
  );
}

export function AircraftSelectButton({
  value,
  onClick,
  disabled = false,
  requiredMissing = false,
  placeholder,
  variant = 'compact',
}: {
  value: string;
  onClick: () => void;
  disabled?: boolean;
  requiredMissing?: boolean;
  placeholder?: string;
  variant?: 'compact' | 'identity';
}) {
  const { copy } = useI18n();
  const fallbackPlaceholder = placeholder ?? copy.dispatch.selectAircraft;
  if (variant === 'identity') {
    return (
      <button
        type="button"
        onClick={onClick}
        disabled={disabled}
        className={cn(
          'group grid min-h-[44px] w-full min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2.5 rounded-[9px] border border-white/[0.08] bg-white/[0.035] px-2.5 py-2 text-left shadow-[inset_0_1px_0_rgba(255,255,255,0.03)] transition-[border-color,background-color,box-shadow]',
          'hover:border-[#FF6363]/24 hover:bg-[#FF6363]/[0.045] focus-visible:border-[#FF8A84]/38 focus-visible:bg-[#FF6363]/[0.055] focus-visible:outline-none',
          'disabled:cursor-not-allowed disabled:border-white/[0.06] disabled:bg-white/[0.02]',
          requiredMissing && !disabled && 'animate-pulse border-[#FF8A84]/42 bg-[#FF6363]/[0.07] shadow-[0_0_18px_rgba(255,99,99,0.16),inset_0_1px_0_rgba(255,255,255,0.04)]'
        )}
      >
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] border border-[#FF6363]/18 bg-[#FF6363]/[0.07] text-[#ffb0aa] transition-colors group-hover:border-[#FF6363]/30 group-hover:bg-[#FF6363]/[0.1]">
          <Plane className="h-4 w-4" />
        </span>
        <span className="min-w-0">
          <span className="block font-mono text-[8px] uppercase tracking-[0.16em] text-[#8b95a4]">{copy.common.fields.aircraft}</span>
          <span className={cn('mt-0.5 block truncate font-mono text-[13px] leading-none', value ? 'text-[#f7fbff]' : 'text-[#78686b]')}>
            {value || fallbackPlaceholder}
          </span>
        </span>
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[7px] border border-white/[0.07] bg-black/20 text-[#8b95a4] transition-colors group-hover:border-[#FF6363]/20 group-hover:bg-[#FF6363]/[0.08] group-hover:text-[#ffd0ca]">
          <Search className="h-3.5 w-3.5" />
        </span>
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cn(
        'group grid h-7 w-full min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 rounded-[6px] border border-[#FF6363]/18 bg-[#FF6363]/[0.045] px-2 font-mono text-[10px] text-white shadow-[inset_0_0_0_1px_rgba(255,255,255,0.025)] transition-colors hover:border-[#FF6363]/34 hover:bg-[#FF6363]/[0.07] disabled:cursor-not-allowed disabled:border-white/[0.08] disabled:bg-white/[0.025]',
        requiredMissing && !disabled && 'animate-pulse border-[#FF8A84]/55 bg-[#FF6363]/[0.085] shadow-[0_0_18px_rgba(255,99,99,0.22),inset_0_0_0_1px_rgba(255,255,255,0.04)]'
      )}
    >
      <Plane className="h-3 w-3 text-[#FF9C96]/75 transition-colors group-hover:text-[#ffd0ca]" />
      <span className={cn('truncate text-left', value ? 'text-white' : 'text-[#665f64]')}>{value || fallbackPlaceholder}</span>
      <Search className="h-3 w-3 text-[#7f8794]" />
    </button>
  );
}

export function VccaFlightSelectButton({
  value,
  onClick,
  disabled = false,
  requiredMissing = false,
}: {
  value: string;
  onClick: () => void;
  disabled?: boolean;
  requiredMissing?: boolean;
}) {
  const { copy } = useI18n();

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cn(
        'group grid h-7 w-full min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 rounded-[6px] border border-[#FF6363]/18 bg-[#FF6363]/[0.045] px-2 font-mono text-[10px] text-white shadow-[inset_0_0_0_1px_rgba(255,255,255,0.025)] transition-colors hover:border-[#FF6363]/34 hover:bg-[#FF6363]/[0.07] disabled:cursor-not-allowed disabled:border-white/[0.08] disabled:bg-white/[0.025]',
        requiredMissing && !disabled && 'animate-pulse border-[#FF8A84]/55 bg-[#FF6363]/[0.085] shadow-[0_0_18px_rgba(255,99,99,0.22),inset_0_0_0_1px_rgba(255,255,255,0.04)]'
      )}
    >
      <Radio className="h-3 w-3 text-[#FF9C96]/75 transition-colors group-hover:text-[#ffd0ca]" />
      <span className={cn('truncate text-left', value ? 'text-white' : 'text-[#665f64]')}>{value || copy.dispatch.selectFlightNumber}</span>
      <Search className="h-3 w-3 text-[#7f8794]" />
    </button>
  );
}

export function ProcedureSelectButton({
  label,
  value,
  onClick,
  disabled = false,
}: {
  label: string;
  value: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  const { copy } = useI18n();

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="group grid h-9 w-full min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 rounded-[7px] border border-[#FF6363]/18 bg-[#FF6363]/[0.045] px-2.5 font-mono text-white shadow-[inset_0_0_0_1px_rgba(255,255,255,0.025)] transition-colors hover:border-[#FF6363]/34 hover:bg-[#FF6363]/[0.07] disabled:cursor-not-allowed disabled:border-white/[0.08] disabled:bg-white/[0.025]"
    >
      <MapPin className="h-3 w-3 text-[#FF9C96]/75 transition-colors group-hover:text-[#ffd0ca]" />
      <span className="min-w-0 text-left">
        <span className="block text-[8px] uppercase tracking-[0.13em] text-[#8b95a4]">{label}</span>
        <span className={cn('mt-0.5 block truncate text-[10px]', value ? 'text-white' : 'text-[#665f64]')}>{value || copy.dispatch.selectProcedure}</span>
      </span>
      <Search className="h-3 w-3 text-[#7f8794]" />
    </button>
  );
}
