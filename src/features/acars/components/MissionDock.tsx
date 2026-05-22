import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ArrowRight, Camera, ChevronDown, ChevronUp, Minus, Plus, Trash2, Upload, X } from 'lucide-react';
import type { DispatchedFlight } from '@/stores/dispatch';
import type { FlightEvent } from '@/stores/flight';
import { formatDurationCompact } from '@/features/acars/lib/duration';
import { eventKey, eventTone } from '@/features/acars/lib/events';
import { PHASE_LABELS } from '@/features/acars/lib/phase';
import type { RouteAvailability, SelectedAirport } from '@/features/dispatch/uiTypes';
import type { AirportMetarStatus } from '@/features/weather/types';
import { cn } from '@/lib/utils';

type AirportPickerRole = 'departure' | 'arrival';
type MissionDockMode = 'explore' | 'route-draft' | 'preflight' | 'active-flight';

const AVATAR_FILE_LIMIT_BYTES = 5 * 1024 * 1024;
const AVATAR_VIEW_SIZE = 260;
const AVATAR_CROP_SIZE = 220;
const AVATAR_OUTPUT_SIZE = 512;

export type AvatarImageState = {
  url: string;
  width: number;
  height: number;
};

function formatEventTime(iso: string) {
  try {
    return new Date(iso).toLocaleTimeString('zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
  } catch {
    return iso;
  }
}

function getPilotGreeting() {
  const hour = new Date().getHours();
  if (hour < 5) return '夜航辛苦';
  if (hour < 11) return '早上好';
  if (hour < 14) return '中午好';
  if (hour < 18) return '下午好';
  return '晚上好';
}

function MissionDockMetric({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <div className="font-mono text-[8px] uppercase tracking-[0.16em] text-[#6f7784]">{label}</div>
      <div className="mt-0.5 truncate font-mono text-[10px] text-[#dfe7f2]">{value}</div>
    </div>
  );
}

function AcarsDockLog({
  events,
  phase,
  onCancelFlight,
  debugCruisingAvailable,
  onDebugCruising,
  expanded,
  onToggleExpanded,
}: {
  events: FlightEvent[];
  phase: string;
  onCancelFlight: () => void;
  debugCruisingAvailable?: boolean;
  onDebugCruising?: () => void;
  expanded: boolean;
  onToggleExpanded: () => void;
}) {
  const latestEvents = useMemo(() => [...events].slice(-3).reverse(), [events]);
  const displayEvents = useMemo(() => (expanded ? [...events].reverse() : latestEvents), [events, expanded, latestEvents]);
  const phaseLabel = PHASE_LABELS[phase] ?? phase;

  return (
    <div
      className={cn(
        'grid h-full min-w-0 items-stretch gap-3 transition-[grid-template-columns] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]',
        expanded ? 'grid-cols-[0px_minmax(0,1fr)] gap-0' : 'grid-cols-[168px_minmax(0,1fr)]'
      )}
    >
      <div
        className={cn(
          'flex min-w-0 flex-col overflow-hidden border-r border-white/[0.07] pr-3 transition-[opacity,transform,filter,border-color,padding] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]',
          expanded ? 'pointer-events-none -translate-x-2 border-transparent pr-0 opacity-0 blur-[1px]' : 'translate-x-0 opacity-100 blur-0'
        )}
      >
        <div className="font-mono text-[8px] uppercase tracking-[0.18em] text-[#6f7784]">ACARS Phase</div>
        <div className="mt-1.5 truncate font-mono text-[18px] leading-none text-[#FEFEFE]">{phaseLabel}</div>
        <div className="mt-2 font-mono text-[9px] uppercase tracking-[0.12em] text-[#8A8A8A]">{events.length} log entries</div>
        <div className="mt-auto grid gap-1.5">
          <button
            type="button"
            onClick={onCancelFlight}
            className="inline-flex h-7 items-center justify-center rounded-[5px] border border-rose-300/24 bg-rose-300/[0.075] font-mono text-[8px] uppercase tracking-[0.12em] text-rose-100/90 transition-colors hover:border-rose-300/40 hover:bg-rose-300/12"
          >
            Cancel Flight
          </button>
        </div>
      </div>
      <div className="group/log relative min-w-0 overflow-hidden py-0.5">
        {debugCruisingAvailable ? (
          <button
            type="button"
            onClick={onDebugCruising}
            className={cn(
              'absolute right-[96px] top-0 z-10 inline-flex h-7 items-center justify-center rounded-[5px] border border-emerald-300/22 bg-black/55 px-2 font-mono text-[8px] uppercase tracking-[0.12em] text-emerald-100 shadow-[0_8px_18px_rgba(0,0,0,0.28)] backdrop-blur-md transition-[opacity,transform,background-color,border-color] duration-200 hover:border-emerald-300/38 hover:bg-emerald-300/[0.08]',
              expanded ? 'opacity-100' : 'translate-y-1 opacity-0 group-hover/log:translate-y-0 group-hover/log:opacity-100 focus-visible:translate-y-0 focus-visible:opacity-100'
            )}
          >
            Debug Cruise
          </button>
        ) : null}
        <button
          type="button"
          onClick={onToggleExpanded}
          className={cn(
            'absolute right-1 top-0 z-10 inline-flex h-7 items-center justify-center gap-1.5 rounded-[5px] border border-white/[0.09] bg-black/55 px-2 font-mono text-[8px] uppercase tracking-[0.12em] text-[#d8dee8] shadow-[0_8px_18px_rgba(0,0,0,0.28)] backdrop-blur-md transition-[opacity,transform,background-color,border-color,color] duration-200 hover:border-cyan-200/22 hover:bg-cyan-200/[0.08] hover:text-cyan-100',
            expanded ? 'opacity-100' : 'translate-y-1 opacity-0 group-hover/log:translate-y-0 group-hover/log:opacity-100 focus-visible:translate-y-0 focus-visible:opacity-100'
          )}
        >
          {expanded ? <ChevronDown className="h-3 w-3" /> : <ChevronUp className="h-3 w-3" />}
          {expanded ? 'Collapse' : 'Expand'}
        </button>
        {displayEvents.length === 0 ? (
          <div className="flex h-full items-center rounded-[7px] border border-white/[0.06] bg-white/[0.025] px-3 font-mono text-[10px] text-[#858585]">
            Waiting for ACARS event stream...
          </div>
        ) : (
          <div
            className={cn(
              'h-full min-w-0 transition-[padding] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]',
              expanded ? 'overflow-y-auto pr-1 pt-8 [scrollbar-width:thin] [scrollbar-color:rgba(255,255,255,0.16)_transparent]' : 'grid content-center gap-1'
            )}
          >
            <div className={cn(expanded ? 'relative space-y-1.5 pl-4' : 'grid gap-1')}>
              {expanded ? <div className="absolute bottom-1 left-[4px] top-1 w-px bg-gradient-to-b from-white/0 via-white/[0.12] to-white/0" /> : null}
              {displayEvents.map((event) => {
                const tone = eventTone(event.kind);
                return (
                  <div
                    key={eventKey(event)}
                    className={cn(
                      'relative grid min-w-0 items-center gap-2 rounded-[6px] border border-white/[0.045] bg-white/[0.022] px-2 py-1 transition-[background-color,border-color,padding] duration-300',
                      expanded ? 'grid-cols-[76px_116px_minmax(0,1fr)] items-start bg-black/24 px-3 py-2' : 'grid-cols-[68px_92px_minmax(0,1fr)]'
                    )}
                  >
                    {expanded ? <span className={cn('absolute -left-[17px] top-3 h-2 w-2 rounded-full ring-4 ring-[#101010]', tone.dot)} /> : null}
                    <span className="font-mono text-[9px] text-[#7f8794]">{formatEventTime(event.timestamp)}</span>
                    <span className="inline-flex min-w-0 items-center gap-1.5 font-mono text-[8px] uppercase tracking-[0.08em] text-[#b8c0cc]">
                      <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', tone.dot)} />
                      <span className="truncate">{tone.label}</span>
                    </span>
                    <span className={cn('font-mono text-[10px] text-[#d8dee8]', expanded ? 'min-w-0 whitespace-pre-wrap break-words leading-4' : 'truncate')}>
                      {event.description}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export function HomeJourneyProgress({
  visible,
  departureIcao,
  arrivalIcao,
  progress,
  remainingDistanceNm,
  remainingSeconds,
  telemetry,
  dockShifted,
  dockOffsetPx,
  compactLayout = false,
}: {
  visible: boolean;
  departureIcao: string;
  arrivalIcao: string;
  progress: number;
  remainingDistanceNm: number | null;
  remainingSeconds: number | null;
  telemetry: {
    flightLevel: string;
    groundSpeed: string;
    heading: string;
    verticalSpeed: string;
  };
  dockShifted: boolean;
  dockOffsetPx?: number;
  compactLayout?: boolean;
}) {
  const safeProgress = Math.min(1, Math.max(0, progress));
  const markerLeft = `${safeProgress * 100}%`;
  const progressLabel = `${Math.round(safeProgress * 100)}%`;

  return (
    <section
      className={cn(
        'pointer-events-none absolute right-5 z-[500] px-1.5 py-1 transition-[left,bottom,opacity,transform] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]',
        compactLayout ? 'bottom-[146px]' : 'bottom-[154px]',
        dockShifted ? '' : 'left-5',
        visible ? 'translate-y-0 opacity-100' : 'pointer-events-none translate-y-2 opacity-0'
      )}
      style={dockShifted ? { left: dockOffsetPx ?? 350 } : undefined}
    >
      <div className={cn('flex items-center justify-between gap-3', compactLayout ? 'flex-wrap gap-y-1' : '')}>
        <div className="min-w-0">
          <div className="text-[9px] uppercase tracking-[0.2em] text-[#8b95a5] [text-shadow:0_1px_3px_rgba(0,0,0,0.65)]">Journey Progress</div>
          <div className="mt-0.5 flex items-center gap-2 font-mono text-[11px] text-[#e5e7eb] [text-shadow:0_1px_3px_rgba(0,0,0,0.65)]">
            <span>{departureIcao || '----'}</span>
            <span className="text-[#6f7784]">→</span>
            <span>{arrivalIcao || '----'}</span>
            <span className="rounded-full border border-cyan-300/16 bg-cyan-300/10 px-1.5 py-0.5 text-[9px] text-cyan-100/90">{progressLabel}</span>
          </div>
        </div>
        <div className={cn('grid shrink-0 grid-cols-2 gap-2 [text-shadow:0_1px_3px_rgba(0,0,0,0.65)]', compactLayout ? 'text-left' : 'text-right')}>
          <div>
            <div className="text-[9px] uppercase tracking-[0.16em] text-[#6f7784]">Remaining</div>
            <div className="mt-0.5 font-mono text-[12px] text-[#e5e7eb]">{remainingDistanceNm == null ? '--' : Math.max(0, Math.round(remainingDistanceNm)).toLocaleString('zh-CN')} nm</div>
          </div>
          <div>
            <div className="text-[9px] uppercase tracking-[0.16em] text-[#6f7784]">ETE</div>
            <div className="mt-0.5 font-mono text-[12px] text-[#e5e7eb]">{formatDurationCompact(remainingSeconds)}</div>
          </div>
        </div>
      </div>

      <div className="relative mt-1.5 h-6">
        <div className="absolute left-0 right-0 top-1/2 h-px -translate-y-1/2 bg-white/[0.12]" />
        <div className="absolute left-0 top-1/2 h-px -translate-y-1/2 bg-gradient-to-r from-cyan-300/55 via-teal-200/90 to-emerald-200/80 transition-[width] duration-500 ease-out" style={{ width: markerLeft }} />
        <div className="absolute left-0 top-1/2 h-1.5 w-1.5 -translate-y-1/2 rounded-full border border-cyan-200/45 bg-[#0f1418]" />
        <div className="absolute right-0 top-1/2 h-1.5 w-1.5 -translate-y-1/2 rounded-full border border-emerald-200/45 bg-[#0f1418]" />
        <div className="absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border border-cyan-100/40 bg-cyan-200/20 shadow-[0_0_18px_rgba(103,232,249,0.42)] transition-[left] duration-500 ease-out" style={{ left: markerLeft }}>
          <span className="absolute inset-1 rounded-full bg-cyan-100/90 shadow-[0_0_14px_rgba(207,250,254,0.75)]" />
          <span className="absolute inset-[-7px] animate-ping rounded-full border border-cyan-200/20" />
        </div>
        <div className="pointer-events-none absolute top-[0px] h-[22px] w-16 -translate-x-1/2 rounded-full bg-[radial-gradient(circle,rgba(103,232,249,0.14),rgba(103,232,249,0)_66%)] blur-sm transition-[left] duration-500 ease-out" style={{ left: markerLeft }} />
      </div>

      <div className={cn('mt-1.5 grid gap-2 [text-shadow:0_1px_3px_rgba(0,0,0,0.7)]', compactLayout ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-4')}>
        {[
          ['Level', telemetry.flightLevel],
          ['GS', telemetry.groundSpeed],
          ['HDG', telemetry.heading],
          ['VS', telemetry.verticalSpeed],
        ].map(([label, value]) => (
          <div key={label} className="min-w-0">
            <div className="text-[8px] uppercase tracking-[0.18em] text-[#707b8b]">{label}</div>
            <div className="mt-0.5 truncate font-mono text-[10px] text-[#dfe7f2]">{value}</div>
          </div>
        ))}
      </div>
    </section>
  );
}

export function clampAvatarPan(image: AvatarImageState | null, zoom: number, pan: { x: number; y: number }) {
  if (!image) return pan;
  const baseScale = Math.max(AVATAR_VIEW_SIZE / image.width, AVATAR_VIEW_SIZE / image.height);
  const displayWidth = image.width * baseScale * zoom;
  const displayHeight = image.height * baseScale * zoom;
  const maxX = Math.max(0, (displayWidth - AVATAR_CROP_SIZE) / 2);
  const maxY = Math.max(0, (displayHeight - AVATAR_CROP_SIZE) / 2);

  return {
    x: Math.min(maxX, Math.max(-maxX, pan.x)),
    y: Math.min(maxY, Math.max(-maxY, pan.y)),
  };
}

export function loadAvatarImage(file: File) {
  return new Promise<AvatarImageState>((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      resolve({
        url,
        width: image.naturalWidth,
        height: image.naturalHeight,
      });
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('无法读取头像图片'));
    };
    image.src = url;
  });
}

export async function cropAvatarImage(imageState: AvatarImageState, zoom: number, pan: { x: number; y: number }) {
  const image = new Image();
  image.src = imageState.url;
  await image.decode();

  const canvas = document.createElement('canvas');
  canvas.width = AVATAR_OUTPUT_SIZE;
  canvas.height = AVATAR_OUTPUT_SIZE;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('当前环境不支持头像裁剪');

  const safePan = clampAvatarPan(imageState, zoom, pan);
  const baseScale = Math.max(AVATAR_VIEW_SIZE / imageState.width, AVATAR_VIEW_SIZE / imageState.height);
  const scale = baseScale * zoom;
  const displayWidth = imageState.width * scale;
  const displayHeight = imageState.height * scale;
  const imageLeft = AVATAR_VIEW_SIZE / 2 + safePan.x - displayWidth / 2;
  const imageTop = AVATAR_VIEW_SIZE / 2 + safePan.y - displayHeight / 2;
  const cropLeft = (AVATAR_VIEW_SIZE - AVATAR_CROP_SIZE) / 2;
  const cropTop = (AVATAR_VIEW_SIZE - AVATAR_CROP_SIZE) / 2;
  const sourceX = (cropLeft - imageLeft) / scale;
  const sourceY = (cropTop - imageTop) / scale;
  const sourceSize = AVATAR_CROP_SIZE / scale;

  context.fillStyle = '#0a0a0a';
  context.fillRect(0, 0, AVATAR_OUTPUT_SIZE, AVATAR_OUTPUT_SIZE);
  context.drawImage(
    image,
    sourceX,
    sourceY,
    sourceSize,
    sourceSize,
    0,
    0,
    AVATAR_OUTPUT_SIZE,
    AVATAR_OUTPUT_SIZE
  );

  return canvas.toDataURL('image/jpeg', 0.9);
}

export function AvatarEditorDialog({
  open,
  image,
  uploading,
  error,
  zoom,
  pan,
  onClose,
  onFileChange,
  onZoomChange,
  onPanChange,
  onSave,
}: {
  open: boolean;
  image: AvatarImageState | null;
  uploading: boolean;
  error: string | null;
  zoom: number;
  pan: { x: number; y: number };
  onClose: () => void;
  onFileChange: (file: File | null) => void;
  onZoomChange: (zoom: number) => void;
  onPanChange: (pan: { x: number; y: number }) => void;
  onSave: () => void;
}) {
  const dragRef = useRef<{ pointerId: number; startX: number; startY: number; originX: number; originY: number } | null>(null);

  if (!open) return null;
  if (typeof document === 'undefined') return null;

  const displayStyle = image
    ? {
        width: image.width,
        height: image.height,
        transform: `translate(calc(-50% + ${pan.x}px), calc(-50% + ${pan.y}px)) scale(${Math.max(
          AVATAR_VIEW_SIZE / image.width,
          AVATAR_VIEW_SIZE / image.height
        ) * zoom})`,
      }
    : undefined;

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (!image || uploading) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: pan.x,
      originY: pan.y,
    };
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId || !image || uploading) return;
    onPanChange(clampAvatarPan(image, zoom, {
      x: drag.originX + event.clientX - drag.startX,
      y: drag.originY + event.clientY - drag.startY,
    }));
  };

  const handlePointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId === event.pointerId) {
      dragRef.current = null;
    }
  };

  return createPortal(
    <div className="pointer-events-auto fixed inset-0 z-[900] flex items-center justify-center bg-black/70 px-5 backdrop-blur-sm">
      <div className="w-[min(440px,calc(100vw-40px))] rounded-[8px] border border-white/[0.09] bg-[#101010]/96 p-4 shadow-[0_28px_90px_rgba(0,0,0,0.62)]">
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="font-mono text-[9px] uppercase tracking-[0.2em] text-[#7f8794]">Pilot Avatar</div>
            <div className="mt-1 text-[16px] font-semibold text-[#FEFEFE]">上传并裁剪头像</div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={uploading}
            className="flex h-8 w-8 items-center justify-center rounded-[6px] border border-white/[0.08] bg-white/[0.025] text-[#9aa3b2] transition-colors hover:border-white/[0.16] hover:text-white disabled:opacity-50"
            title="关闭"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <label className="mt-4 flex cursor-pointer items-center justify-center gap-2 rounded-[6px] border border-dashed border-white/[0.12] bg-white/[0.025] px-3 py-2.5 font-mono text-[9px] uppercase tracking-[0.12em] text-[#cbd5e1] transition-colors hover:border-cyan-200/25 hover:bg-cyan-200/[0.05]">
          <Upload className="h-4 w-4" />
          选择不大于 5MB 的图片
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="hidden"
            disabled={uploading}
            onChange={(event) => {
              onFileChange(event.currentTarget.files?.[0] ?? null);
              event.currentTarget.value = '';
            }}
          />
        </label>

        <div className="mt-4 flex justify-center">
          <div
            className="relative h-[260px] w-[260px] touch-none overflow-hidden rounded-[8px] border border-white/[0.08] bg-[#070707]"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
          >
            {image ? (
              <img
                src={image.url}
                alt=""
                draggable={false}
                className="absolute left-1/2 top-1/2 max-w-none origin-center select-none"
                style={displayStyle}
              />
            ) : (
              <div className="flex h-full items-center justify-center px-8 text-center text-[11px] leading-5 text-[#747d8c]">
                选择图片后，可拖动头像位置并用滑块缩放。
              </div>
            )}
            <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle,transparent_61%,rgba(0,0,0,0.58)_62%)]" />
            <div className="pointer-events-none absolute left-1/2 top-1/2 h-[220px] w-[220px] -translate-x-1/2 -translate-y-1/2 rounded-[7px] border border-cyan-100/55 shadow-[0_0_0_999px_rgba(0,0,0,0.30),inset_0_0_0_1px_rgba(0,0,0,0.28)]" />
          </div>
        </div>

        <div className="mt-4 grid gap-2">
          <div className="flex items-center justify-between font-mono text-[9px] uppercase tracking-[0.16em] text-[#7f8794]">
            <span>Scale</span>
            <span>{Math.round(zoom * 100)}%</span>
          </div>
          <div className="flex items-center gap-3">
            <Minus className="h-3.5 w-3.5 text-[#747d8c]" />
            <input
              type="range"
              min="1"
              max="3"
              step="0.01"
              value={zoom}
              disabled={!image || uploading}
              onChange={(event) => onZoomChange(Number(event.currentTarget.value))}
              className="h-1 flex-1 accent-[#9ee7f2]"
            />
            <Plus className="h-3.5 w-3.5 text-[#747d8c]" />
          </div>
        </div>

        {error ? <div className="mt-3 rounded-[6px] border border-rose-300/18 bg-rose-300/[0.07] px-3 py-2 text-[11px] text-rose-100/90">{error}</div> : null}

        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={uploading}
            className="h-9 rounded-[6px] border border-white/[0.08] bg-white/[0.025] px-4 font-mono text-[9px] uppercase tracking-[0.12em] text-[#a7b0bf] transition-colors hover:bg-white/[0.05] disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onSave}
            disabled={!image || uploading}
            className="h-9 rounded-[6px] border border-cyan-200/30 bg-cyan-200/[0.12] px-4 font-mono text-[9px] uppercase tracking-[0.12em] text-cyan-50 transition-colors hover:bg-cyan-200/[0.18] disabled:cursor-not-allowed disabled:opacity-45"
          >
            {uploading ? 'Saving...' : 'Save Avatar'}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

function MissionDockButton({
  children,
  onClick,
  variant = 'secondary',
  disabled = false,
}: {
  children: ReactNode;
  onClick: () => void;
  variant?: 'primary' | 'secondary';
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cn(
        'inline-flex h-8 min-w-0 shrink-0 items-center justify-center gap-1.5 rounded-[5px] border px-2.5 text-center font-mono text-[8px] uppercase tracking-[0.1em] transition-colors active:scale-[0.98] disabled:cursor-not-allowed disabled:active:scale-100',
        disabled
          ? 'border-white/[0.05] bg-white/[0.015] text-[#555] opacity-70'
          : variant === 'primary'
            ? 'border-[#FF6363]/40 bg-[#FF6363]/12 text-[#FEFEFE] hover:border-[#FF6363]/60 hover:bg-[#FF6363]/18'
            : 'border-white/[0.08] bg-white/[0.025] text-[#DADADA] hover:border-white/[0.14] hover:bg-white/[0.05]'
      )}
    >
      {children}
    </button>
  );
}

function AirportPickerField({
  label,
  airport,
  metar,
  placeholder,
  compact = false,
  onOpen,
  onClear,
}: {
  label: string;
  airport: SelectedAirport | null;
  metar: AirportMetarStatus;
  placeholder: string;
  compact?: boolean;
  onOpen: () => void;
  onClear: () => void;
}) {
  const selected = airport != null;
  const code = airport?.iata ? `${airport.icao} / ${airport.iata}` : airport?.icao;
  const metarText = metar.loading ? 'METAR loading' : metar.summary ?? metar.error ?? null;

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onOpen();
        }
      }}
      className={cn(
        'group flex min-w-0 cursor-pointer items-center rounded-[6px] border bg-[#0A0A0A]/62 text-left transition-colors',
        compact ? 'h-[66px] gap-2 px-2.5 py-2' : 'h-[74px] gap-3 px-3 py-2',
        selected
          ? 'border-[#FF6363]/24 shadow-[inset_0_1px_0_rgba(255,255,255,0.035)]'
          : 'border-[#2A2B2B] hover:border-white/[0.13]'
      )}
    >
      <span className={cn('shrink-0', compact ? 'min-w-[68px]' : 'min-w-[92px]')}>
        <span className="flex items-center gap-1.5">
          <span className="font-mono text-[8px] uppercase tracking-[0.14em] text-[#6f7784]">{label}</span>
          {airport?.isBase ? <span className="rounded-full border border-amber-200/20 bg-amber-200/10 px-1.5 py-0.5 font-mono text-[7px] uppercase tracking-[0.08em] text-amber-100">Base</span> : null}
        </span>
        {selected ? (
          <span className={cn('mt-2 block whitespace-nowrap font-mono leading-none text-[#FEFEFE]', compact ? 'text-[13px]' : 'text-[15px]')}>{code}</span>
        ) : null}
      </span>

      <span className={cn('w-px shrink-0 bg-white/[0.08]', compact ? 'h-8' : 'h-9')} />

      <span className="min-w-0 flex-1">
        {selected ? (
          <>
            <span className="block truncate text-[12px] font-medium text-[#dfe7f2]">{airport.name}</span>
            {metarText ? (
              <span className={cn('mt-1 block truncate font-mono text-[8px] uppercase tracking-[0.1em]', metar.error ? 'text-rose-200/80' : 'text-[#798292]')}>
                {metarText}
              </span>
            ) : null}
          </>
        ) : (
          <span className="block truncate text-[12px] font-medium text-[#dfe7f2]">{placeholder}</span>
        )}
      </span>
      {selected ? (
        <button
          type="button"
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            onClear();
          }}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[5px] border border-white/[0.07] bg-white/[0.025] text-[#7f8794] transition-colors hover:border-rose-300/25 hover:bg-rose-300/10 hover:text-rose-100"
          aria-label={`Clear ${label} airport`}
          title={`Clear ${label} airport`}
        >
          <X className="h-3.5 w-3.5" />
        </button>
      ) : null}
    </div>
  );
}

export function MissionDock({
  pilotName,
  pilotCode,
  pilotAvatarUrl,
  currentAirport,
  lastFlightSince,
  departure,
  arrival,
  departureAirport,
  arrivalAirport,
  departureMetar,
  arrivalMetar,
  dispatch,
  quickDispatchPreflight,
  isTracking,
  activeDistance,
  acarsEvents,
  acarsPhase,
  statusText,
  shouldUseWaitingText,
  confirmingDelete,
  routeAvailability,
  quickDispatchHudOpen,
  quickDispatchHudCollapsed,
  dockOffsetPx,
  compactLeftSection,
  compactLayout = false,
  denseLayout = false,
  acarsLogExpanded,
  onOpenAirportSearch,
  onClearAirport,
  onPrimaryAction,
  onSecondaryAction,
  onVccaDispatch,
  onCancelFlight,
  debugCruisingAvailable,
  onDebugCruising,
  onToggleAcarsLog,
  onDeleteDispatch,
  onStartDelete,
  onCancelDelete,
  onAvatarChange,
}: {
  pilotName: string;
  pilotCode: string;
  pilotAvatarUrl?: string | null;
  currentAirport: string;
  lastFlightSince: string;
  departure: string;
  arrival: string;
  departureAirport: SelectedAirport | null;
  arrivalAirport: SelectedAirport | null;
  departureMetar: AirportMetarStatus;
  arrivalMetar: AirportMetarStatus;
  dispatch: DispatchedFlight | null;
  quickDispatchPreflight: boolean;
  isTracking: boolean;
  activeDistance: string;
  acarsEvents: FlightEvent[];
  acarsPhase: string;
  statusText: string;
  shouldUseWaitingText: boolean;
  confirmingDelete: boolean;
  routeAvailability: RouteAvailability;
  quickDispatchHudOpen: boolean;
  quickDispatchHudCollapsed: boolean;
  dockOffsetPx?: number;
  compactLeftSection?: boolean;
  compactLayout?: boolean;
  denseLayout?: boolean;
  acarsLogExpanded: boolean;
  onOpenAirportSearch: (role: AirportPickerRole) => void;
  onClearAirport: (role: AirportPickerRole) => void;
  onPrimaryAction: () => void;
  onSecondaryAction: () => void;
  onVccaDispatch: () => void;
  onCancelFlight: () => void;
  debugCruisingAvailable?: boolean;
  onDebugCruising?: () => void;
  onToggleAcarsLog: () => void;
  onDeleteDispatch: () => void;
  onStartDelete: () => void;
  onCancelDelete: () => void;
  onAvatarChange?: (imageDataUrl: string) => Promise<void>;
}) {
  const [avatarDialogOpen, setAvatarDialogOpen] = useState(false);
  const [avatarImage, setAvatarImage] = useState<AvatarImageState | null>(null);
  const [avatarZoom, setAvatarZoom] = useState(1);
  const [avatarPan, setAvatarPan] = useState({ x: 0, y: 0 });
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const [avatarSaving, setAvatarSaving] = useState(false);
  const hasRouteDraft = departure.length > 0 || arrival.length > 0;
  const hasPreflight = Boolean(dispatch) || quickDispatchPreflight;
  const mode: MissionDockMode = isTracking ? 'active-flight' : hasPreflight ? 'preflight' : hasRouteDraft ? 'route-draft' : 'explore';
  const modeLabel =
    mode === 'active-flight'
      ? 'ACARS Recording'
      : mode === 'preflight'
        ? 'Dispatch Ready'
        : mode === 'route-draft'
          ? 'Route Draft'
          : 'Flight Standby';
  const primaryLabel = mode === 'preflight' ? 'Review Dispatch' : mode === 'route-draft' ? 'Continue Dispatch' : 'Create Dispatch';
  const secondaryLabel = mode === 'preflight' ? 'Full Edit' : 'Full Dispatch';
  const isLocalQuickPreflight = quickDispatchPreflight && !isTracking;
  const title =
    mode === 'explore'
      ? '准备下一段航班'
      : mode === 'route-draft'
        ? `${departure || '----'} → ${arrival || '----'}`
        : isLocalQuickPreflight
          ? `${(dispatch?.departureIcao ?? departure) || '----'} → ${(dispatch?.arrivalIcao ?? arrival) || '----'}`
        : dispatch?.selectedFlight.callsign || dispatch?.selectedFlight.flightNumber || `${departure || '----'} → ${arrival || '----'}`;
  const statusTone =
    mode === 'active-flight'
      ? 'bg-[#FF6363] text-[#FF6363]'
      : mode === 'preflight'
        ? 'bg-[#FEFEFE] text-[#FEFEFE]'
        : mode === 'route-draft'
          ? 'bg-[#FFB86B] text-[#FFB86B]'
          : 'bg-[#777] text-[#777]';
  const greeting = getPilotGreeting();
  const initials = (pilotCode !== '----' ? pilotCode : pilotName).slice(0, 2).toUpperCase();
  const hasVccaRoute = routeAvailability.status === 'available' && routeAvailability.routeCount > 0;
  const canQuickDispatch = departureAirport != null && arrivalAirport != null;
  const hideLeftSection = compactLeftSection || compactLayout || (mode === 'active-flight' && acarsLogExpanded);
  const fieldCompact = compactLayout || denseLayout;

  useEffect(() => {
    return () => {
      if (avatarImage?.url) URL.revokeObjectURL(avatarImage.url);
    };
  }, [avatarImage]);

  const handleAvatarFileChange = useCallback(async (file: File | null) => {
    if (!file) return;
    setAvatarError(null);

    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setAvatarError('请选择 JPEG、PNG 或 WebP 格式的图片。');
      return;
    }

    if (file.size > AVATAR_FILE_LIMIT_BYTES) {
      setAvatarError('头像文件不能超过 5MB。');
      return;
    }

    try {
      const nextImage = await loadAvatarImage(file);
      setAvatarImage(nextImage);
      setAvatarZoom(1);
      setAvatarPan({ x: 0, y: 0 });
    } catch (error) {
      setAvatarError(error instanceof Error ? error.message : '无法读取头像图片。');
    }
  }, []);

  const handleAvatarZoomChange = useCallback((nextZoom: number) => {
    const safeZoom = Math.min(3, Math.max(1, nextZoom));
    setAvatarZoom(safeZoom);
    setAvatarPan((current) => clampAvatarPan(avatarImage, safeZoom, current));
  }, [avatarImage]);

  const handleAvatarSave = useCallback(async () => {
    if (!avatarImage || !onAvatarChange) return;

    setAvatarSaving(true);
    setAvatarError(null);
    try {
      const dataUrl = await cropAvatarImage(avatarImage, avatarZoom, avatarPan);
      await onAvatarChange(dataUrl);
      setAvatarDialogOpen(false);
      setAvatarImage(null);
      setAvatarZoom(1);
      setAvatarPan({ x: 0, y: 0 });
    } catch (error) {
      setAvatarError(error instanceof Error ? error.message : '头像保存失败。');
    } finally {
      setAvatarSaving(false);
    }
  }, [avatarImage, avatarPan, avatarZoom, onAvatarChange]);

  return (
    <section
      className={cn(
        'absolute bottom-5 right-5 z-[500] overflow-hidden rounded-[8px] border border-[#2A2B2B]/90 shadow-[0_18px_54px_rgba(0,0,0,0.38)] backdrop-blur-md transition-[left,height,background-color,border-color,padding] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]',
        denseLayout ? 'px-3 py-3' : 'px-4 py-3.5',
        quickDispatchHudOpen && !quickDispatchHudCollapsed ? '' : 'left-5',
        mode === 'active-flight' && acarsLogExpanded ? 'h-[min(560px,calc(100vh-128px))]' : 'h-[120px]',
        mode === 'active-flight'
          ? 'bg-[radial-gradient(circle_at_72%_18%,rgba(255,99,99,0.13),transparent_30%),linear-gradient(135deg,rgba(17,17,17,0.82),rgba(10,10,10,0.72))]'
          : mode === 'preflight'
            ? 'bg-[linear-gradient(135deg,rgba(255,99,99,0.08),rgba(10,10,10,0.72))]'
          : 'bg-[linear-gradient(135deg,rgba(18,18,18,0.8),rgba(10,10,10,0.68))]'
      )}
      style={quickDispatchHudOpen && !quickDispatchHudCollapsed ? { left: dockOffsetPx ?? 350 } : undefined}
    >
      <div
        className={cn(
          'grid h-full min-w-0 items-stretch gap-4 transition-[grid-template-columns,column-gap] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]',
          hideLeftSection
            ? mode === 'active-flight'
              ? 'grid-cols-[0px_minmax(0,1fr)] gap-0'
              : denseLayout
                ? 'grid-cols-[0px_minmax(0,1fr)_minmax(126px,auto)] gap-3'
                : 'grid-cols-[0px_minmax(0,1fr)_minmax(148px,auto)]'
            : mode === 'active-flight'
              ? 'grid-cols-[248px_minmax(0,1fr)]'
              : compactLayout
                ? 'grid-cols-[0px_minmax(0,1fr)_minmax(148px,auto)]'
                : 'grid-cols-[minmax(248px,0.48fr)_minmax(420px,1.5fr)_auto]'
        )}
      >
        <div
          className={cn(
            'grid min-w-0 grid-rows-[auto_auto] content-center gap-2.5 overflow-hidden border-r border-white/[0.07] pr-4 transition-[opacity,transform,filter,border-color,padding] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]',
            hideLeftSection
              ? 'pointer-events-none -translate-x-2 border-transparent pr-0 opacity-0 blur-[1px]'
              : 'translate-x-0 opacity-100 blur-0'
          )}
        >
          <div className="flex min-w-0 items-center gap-3">
            <div className="group/avatar relative h-10 w-10 shrink-0">
              <button
                type="button"
                onClick={() => {
                  if (!onAvatarChange) return;
                  setAvatarDialogOpen(true);
                  setAvatarError(null);
                }}
                className={cn(
                  'flex h-10 w-10 items-center justify-center overflow-hidden rounded-[6px] border border-[#FF6363]/22 bg-[#FF6363]/8 font-mono text-[12px] text-[#FEFEFE] transition-colors',
                  onAvatarChange ? 'hover:border-cyan-200/35 hover:bg-cyan-200/[0.08]' : 'cursor-default'
                )}
                title={onAvatarChange ? '修改头像' : undefined}
              >
                {pilotAvatarUrl ? (
                  <img src={pilotAvatarUrl} alt="" className="h-full w-full object-cover" />
                ) : (
                  initials
                )}
              </button>
              {onAvatarChange ? (
                <span className="pointer-events-none absolute -right-1 -top-1 flex h-5 w-5 scale-90 items-center justify-center rounded-full border border-cyan-100/35 bg-[#0b1418] text-cyan-100 opacity-0 shadow-[0_8px_18px_rgba(0,0,0,0.36)] transition-[opacity,transform] duration-150 group-hover/avatar:scale-100 group-hover/avatar:opacity-100">
                  <Camera className="h-3 w-3" />
                </span>
              ) : null}
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex min-w-0 items-center gap-2">
                <div className="truncate text-[13px] font-medium leading-none text-[#FEFEFE]">
                  {greeting}，{pilotName}
                </div>
                <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full shadow-[0_0_12px_currentColor]', statusTone)} />
              </div>
              <div className="mt-1.5 flex min-w-0 items-center gap-2 font-mono text-[9px] uppercase tracking-[0.14em] text-[#858585]">
                <span className="truncate">{pilotCode}</span>
                <span className="h-1 w-1 shrink-0 rounded-full bg-[#444]" />
                <span className={cn('truncate', mode === 'active-flight' ? 'text-[#FF8A84]' : 'text-[#8A8A8A]')}>{modeLabel}</span>
              </div>
            </div>
          </div>

          <div className="relative h-[32px] min-w-0 overflow-hidden">
            <div
              className={cn(
                'absolute inset-x-0 top-1/2 -translate-y-1/2 transition-[opacity,transform,filter] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]',
                isLocalQuickPreflight
                  ? 'opacity-100 blur-0'
                  : 'pointer-events-none translate-y-[calc(-50%+5px)] opacity-0 blur-[1px]'
              )}
            >
              <div className="codex-preflight-wait min-w-0 truncate font-mono text-[11px] tracking-[0.06em]">
                等待您泊入机位...
              </div>
            </div>

            <div
              className={cn(
                'absolute inset-0 grid min-w-0 grid-cols-[minmax(0,72px)_minmax(0,1fr)] items-center gap-3 transition-[opacity,transform,filter] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]',
                isLocalQuickPreflight
                  ? 'pointer-events-none -translate-y-1.5 opacity-0 blur-[1px]'
                  : 'translate-y-0 opacity-100 blur-0'
              )}
            >
              <div className="min-w-0">
                <div className="font-mono text-[8px] uppercase tracking-[0.14em] text-[#6f7784]">Current</div>
                <div className="mt-0.5 truncate font-mono text-[11px] text-[#FEFEFE]">{currentAirport}</div>
              </div>

              <div className="min-w-0">
                <div className="font-mono text-[8px] uppercase tracking-[0.14em] text-[#6f7784]">Last</div>
                <div className="mt-0.5 truncate text-[11px] text-[#dfe7f2]">{lastFlightSince}</div>
              </div>
            </div>
          </div>
        </div>

        <div className="relative min-w-0 overflow-hidden">
          {mode === 'active-flight' ? (
            <AcarsDockLog
              events={acarsEvents}
              phase={acarsPhase}
              onCancelFlight={onCancelFlight}
              debugCruisingAvailable={debugCruisingAvailable}
              onDebugCruising={onDebugCruising}
              expanded={acarsLogExpanded}
              onToggleExpanded={onToggleAcarsLog}
            />
          ) : (
            <>
              <div
                className={cn(
                  'absolute inset-0 grid h-full min-w-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center transition-[opacity,transform,filter] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]',
                  fieldCompact ? 'gap-1.5' : 'gap-2.5',
                  isLocalQuickPreflight
                    ? 'pointer-events-none translate-y-2 scale-[0.985] opacity-0 blur-[1px]'
                    : 'translate-y-0 scale-100 opacity-100 blur-0'
                )}
              >
                <AirportPickerField
                  label="Departure"
                  airport={departureAirport}
                  metar={departureMetar}
                  placeholder="搜索机场，或从地图选择"
                  compact={fieldCompact}
                  onOpen={() => onOpenAirportSearch('departure')}
                  onClear={() => onClearAirport('departure')}
                />
                <ArrowRight className="h-3.5 w-3.5 text-[#FF6363]/90" />
                <AirportPickerField
                  label="Arrival"
                  airport={arrivalAirport}
                  metar={arrivalMetar}
                  placeholder="搜索机场，或从地图选择"
                  compact={fieldCompact}
                  onOpen={() => onOpenAirportSearch('arrival')}
                  onClear={() => onClearAirport('arrival')}
                />
              </div>

              <div
                className={cn(
                  'absolute inset-0 grid h-full min-w-0 items-center transition-[opacity,transform,filter] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]',
                  fieldCompact ? 'grid-cols-[minmax(0,1fr)_minmax(126px,0.36fr)] gap-3' : 'grid-cols-[minmax(0,1fr)_minmax(176px,0.42fr)] gap-5',
                  isLocalQuickPreflight
                    ? 'translate-y-0 scale-100 opacity-100 blur-0'
                    : 'pointer-events-none -translate-y-2 scale-[0.985] opacity-0 blur-[1px]'
                )}
              >
                <div className="min-w-0">
                  <div className="font-mono text-[8px] uppercase tracking-[0.18em] text-[#6f7784]">Preflight Route</div>
                  <div className={cn('mt-1.5 truncate font-mono leading-none text-[#FEFEFE]', fieldCompact ? 'text-[16px]' : 'text-[18px]')}>{title}</div>
                  <div className={cn('mt-1.5 truncate text-[11px] leading-none', shouldUseWaitingText ? 'codex-waiting-text' : 'text-[#E8E8E8]')}>{statusText}</div>
                </div>

                <div className="grid min-w-0 grid-cols-2 gap-3 [text-shadow:0_1px_3px_rgba(0,0,0,0.7)]">
                  <MissionDockMetric label="Distance" value={activeDistance} />
                  <MissionDockMetric label="ETE" value={dispatch?.estimatedTime || '--:--'} />
                </div>
              </div>
            </>
          )}
        </div>

        {mode !== 'active-flight' ? (
          <div
            className={cn(
              'flex shrink-0 flex-col items-stretch justify-center border-l border-white/[0.07] transition-[width,opacity,padding] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]',
              denseLayout ? 'w-[126px] gap-1.5 pl-3' : compactLayout ? 'w-[148px] gap-1.5 pl-3' : 'w-[178px] gap-2 pl-4'
            )}
          >
            {mode === 'explore' || mode === 'route-draft' ? (
              <>
                {hasVccaRoute ? (
                  <MissionDockButton onClick={onVccaDispatch} variant="primary">
                    Dispatch with vCCA
                    <ArrowRight className="h-3 w-3" />
                  </MissionDockButton>
                ) : null}
                <MissionDockButton onClick={onSecondaryAction} disabled={!canQuickDispatch}>Quick Dispatch</MissionDockButton>
              </>
            ) : mode === 'preflight' && !isTracking ? (
              confirmingDelete ? (
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={onDeleteDispatch}
                    className="rounded-[5px] border border-rose-300/30 bg-rose-300/10 px-2 py-1 font-mono text-[8px] uppercase tracking-[0.08em] text-rose-100 hover:bg-rose-300/18"
                  >
                    Confirm
                  </button>
                  <button
                    type="button"
                    onClick={onCancelDelete}
                    className="rounded-[5px] border border-white/[0.08] bg-white/[0.025] px-2 py-1 font-mono text-[8px] uppercase tracking-[0.08em] text-[#8A8A8A] hover:bg-white/[0.05]"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={onStartDelete}
                  className="inline-flex h-8 items-center justify-center gap-1.5 rounded-[5px] border border-white/[0.08] bg-white/[0.025] font-mono text-[8px] uppercase tracking-[0.12em] text-[#8A8A8A] transition-colors hover:border-rose-300/25 hover:bg-rose-300/10 hover:text-rose-100"
                  title="取消当前签派"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Cancel
                </button>
              )
            ) : (
              <>
                <MissionDockButton onClick={onPrimaryAction} variant="primary">
                  {primaryLabel}
                  <ArrowRight className="h-3 w-3" />
                </MissionDockButton>
                <MissionDockButton onClick={onSecondaryAction}>{secondaryLabel}</MissionDockButton>
              </>
            )}
            {dispatch && !isTracking && mode !== 'preflight' ? (
              confirmingDelete ? (
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={onDeleteDispatch}
                    className="rounded-[5px] border border-rose-300/30 bg-rose-300/10 px-2 py-1 font-mono text-[8px] uppercase tracking-[0.08em] text-rose-100 hover:bg-rose-300/18"
                  >
                    Confirm
                  </button>
                  <button
                    type="button"
                    onClick={onCancelDelete}
                    className="rounded-[5px] border border-white/[0.08] bg-white/[0.025] px-2 py-1 font-mono text-[8px] uppercase tracking-[0.08em] text-[#8A8A8A] hover:bg-white/[0.05]"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={onStartDelete}
                  className="inline-flex h-7 items-center justify-center rounded-[5px] border border-white/[0.08] bg-white/[0.025] text-[#8A8A8A] transition-colors hover:border-rose-300/25 hover:bg-rose-300/10 hover:text-rose-100"
                  title="删除当前签派"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )
            ) : null}
          </div>
        ) : null}
      </div>
      <AvatarEditorDialog
        open={avatarDialogOpen}
        image={avatarImage}
        uploading={avatarSaving}
        error={avatarError}
        zoom={avatarZoom}
        pan={avatarPan}
        onClose={() => {
          if (avatarSaving) return;
          setAvatarDialogOpen(false);
          setAvatarError(null);
        }}
        onFileChange={handleAvatarFileChange}
        onZoomChange={handleAvatarZoomChange}
        onPanChange={setAvatarPan}
        onSave={() => void handleAvatarSave()}
      />
    </section>
  );
}
