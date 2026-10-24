import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react';
import {
  Award,
  CalendarDays,
  Camera,
  Clock3,
  Compass,
  Fuel,
  Gauge,
  MapPinned,
  PlaneLanding,
  PlaneTakeoff,
  Radar,
  Route,
  ShieldCheck,
  Sparkles,
  Trophy,
  type LucideIcon,
} from 'lucide-react';
import {
  AvatarEditorDialog,
  clampAvatarPan,
  cropAvatarImage,
  loadAvatarImage,
  type AvatarImageState,
} from '@/features/acars/components/MissionDock';
import { fetchPirepStats } from '@/features/pireps/api';
import type { PirepStatsPayload } from '@/features/pireps/types';
import { useAuthStore } from '@/stores/auth';
import { formatCopy, useI18n } from '@/i18n';

type MedalTone = 'aurum' | 'platinum' | 'aero' | 'obsidian';

type Medal = {
  title: string;
  code: string;
  note: string;
  tone: MedalTone;
  icon: LucideIcon;
  progress: number;
  featured?: boolean;
  locked?: boolean;
};

type PassportStamp = {
  countryCode: string;
  countryName: string;
  flag: string;
  firstArrival: string | null;
  totalVisits: number;
  airportsVisited: number;
  airportsTotal: number;
  yearly: Partial<Record<string, { visits: number; airportsVisited: number; firstArrival: string }>>;
};

const FALLBACK_STATS: PirepStatsPayload = {
  total_flights: 58,
  accepted_flights: 56,
  rejected_flights: 2,
  total_flight_seconds: 126.4 * 3600,
  total_block_seconds: 139.7 * 3600,
  total_credited_seconds: 121.2 * 3600,
  total_distance_nm: 43820,
  total_fuel_used: 68420,
  average_landing_rate: -176,
  average_landing_g: 1.22,
  average_distance_nm: 756,
  average_flight_seconds: 2.18 * 3600,
  total_points: 8420,
  total_bonus_points: 1180,
  last_flight_time: '2026-05-16T13:45:00Z',
};

const MEDALS: Medal[] = [
  {
    title: '光荣之路',
    code: '100H',
    note: '累计飞行航时达到一百小时',
    tone: 'aurum',
    icon: Trophy,
    progress: 100,
    featured: true,
  },
  {
    title: '稳定进近',
    code: 'APP',
    note: '平均落地率保持优秀区间',
    tone: 'aurum',
    icon: PlaneLanding,
    progress: 88,
  },
  {
    title: '远程航线',
    code: 'LR',
    note: '完成多条长航程任务',
    tone: 'platinum',
    icon: Route,
    progress: 74,
  },
  {
    title: '程序纪律',
    code: 'SOP',
    note: '签派与放行记录稳定',
    tone: 'aurum',
    icon: ShieldCheck,
    progress: 96,
  },
  {
    title: '夜航许可',
    code: 'NIT',
    note: '低能见与夜间运行资质',
    tone: 'aero',
    icon: Radar,
    progress: 66,
  },
  {
    title: '枢纽建设',
    code: 'HUB',
    note: '基地运行贡献记录',
    tone: 'obsidian',
    icon: MapPinned,
    progress: 52,
  },
  {
    title: '航路开拓',
    code: 'NAV',
    note: '航线网络探索进度',
    tone: 'aurum',
    icon: Compass,
    progress: 87,
  },
  {
    title: '准点调度',
    code: 'OTP',
    note: '运行效率表现',
    tone: 'platinum',
    icon: Clock3,
    progress: 81,
  },
  {
    title: '精密操控',
    code: 'G',
    note: '载荷控制与操纵稳定性',
    tone: 'aero',
    icon: Gauge,
    progress: 70,
  },
  {
    title: '传奇航线',
    code: '???',
    note: '继续飞行以解锁',
    tone: 'obsidian',
    icon: Sparkles,
    progress: 18,
    locked: true,
  },
];

const PASSPORT_STAMPS: PassportStamp[] = [
  {
    countryCode: 'CN',
    countryName: '中国',
    flag: '🇨🇳',
    firstArrival: '2025/11/18',
    totalVisits: 18,
    airportsVisited: 9,
    airportsTotal: 151,
    yearly: {
      '2026': { visits: 7, airportsVisited: 4, firstArrival: '2026/01/25' },
      '2025': { visits: 11, airportsVisited: 7, firstArrival: '2025/11/18' },
    },
  },
  {
    countryCode: 'JP',
    countryName: '日本',
    flag: '🇯🇵',
    firstArrival: '2025/12/09',
    totalVisits: 9,
    airportsVisited: 7,
    airportsTotal: 52,
    yearly: {
      '2026': { visits: 4, airportsVisited: 3, firstArrival: '2026/02/03' },
      '2025': { visits: 5, airportsVisited: 4, firstArrival: '2025/12/09' },
    },
  },
  {
    countryCode: 'SG',
    countryName: '新加坡',
    flag: '🇸🇬',
    firstArrival: '2026/03/01',
    totalVisits: 6,
    airportsVisited: 1,
    airportsTotal: 1,
    yearly: {
      '2026': { visits: 6, airportsVisited: 1, firstArrival: '2026/03/01' },
    },
  },
  {
    countryCode: 'TH',
    countryName: '泰国',
    flag: '🇹🇭',
    firstArrival: '2026/03/19',
    totalVisits: 4,
    airportsVisited: 2,
    airportsTotal: 11,
    yearly: {
      '2026': { visits: 4, airportsVisited: 2, firstArrival: '2026/03/19' },
    },
  },
  {
    countryCode: 'KR',
    countryName: '韩国',
    flag: '🇰🇷',
    firstArrival: '2025/10/12',
    totalVisits: 5,
    airportsVisited: 2,
    airportsTotal: 8,
    yearly: {
      '2026': { visits: 2, airportsVisited: 1, firstArrival: '2026/02/14' },
      '2025': { visits: 3, airportsVisited: 2, firstArrival: '2025/10/12' },
    },
  },
  {
    countryCode: 'AE',
    countryName: '阿联酋',
    flag: '🇦🇪',
    firstArrival: '2026/04/06',
    totalVisits: 2,
    airportsVisited: 1,
    airportsTotal: 3,
    yearly: {
      '2026': { visits: 2, airportsVisited: 1, firstArrival: '2026/04/06' },
    },
  },
  {
    countryCode: 'MY',
    countryName: '马来西亚',
    flag: '🇲🇾',
    firstArrival: '2025/09/23',
    totalVisits: 3,
    airportsVisited: 2,
    airportsTotal: 12,
    yearly: {
      '2025': { visits: 3, airportsVisited: 2, firstArrival: '2025/09/23' },
    },
  },
  {
    countryCode: 'VN',
    countryName: '越南',
    flag: '🇻🇳',
    firstArrival: '2024/08/17',
    totalVisits: 2,
    airportsVisited: 1,
    airportsTotal: 5,
    yearly: {
      '2024': { visits: 2, airportsVisited: 1, firstArrival: '2024/08/17' },
    },
  },
  {
    countryCode: 'TR',
    countryName: '土耳其',
    flag: '🇹🇷',
    firstArrival: '2024/12/21',
    totalVisits: 1,
    airportsVisited: 1,
    airportsTotal: 1,
    yearly: {
      '2024': { visits: 1, airportsVisited: 1, firstArrival: '2024/12/21' },
    },
  },
  {
    countryCode: 'AU',
    countryName: '澳大利亚',
    flag: '🇦🇺',
    firstArrival: null,
    totalVisits: 0,
    airportsVisited: 0,
    airportsTotal: 14,
    yearly: {},
  },
  {
    countryCode: 'GB',
    countryName: '英国',
    flag: '🇬🇧',
    firstArrival: null,
    totalVisits: 0,
    airportsVisited: 0,
    airportsTotal: 23,
    yearly: {},
  },
  {
    countryCode: 'DE',
    countryName: '德国',
    flag: '🇩🇪',
    firstArrival: null,
    totalVisits: 0,
    airportsVisited: 0,
    airportsTotal: 18,
    yearly: {},
  },
  {
    countryCode: 'US',
    countryName: '美国',
    flag: '🇺🇸',
    firstArrival: null,
    totalVisits: 0,
    airportsVisited: 0,
    airportsTotal: 76,
    yearly: {},
  },
  {
    countryCode: 'FR',
    countryName: '法国',
    flag: '🇫🇷',
    firstArrival: null,
    totalVisits: 0,
    airportsVisited: 0,
    airportsTotal: 17,
    yearly: {},
  },
  {
    countryCode: 'IT',
    countryName: '意大利',
    flag: '🇮🇹',
    firstArrival: null,
    totalVisits: 0,
    airportsVisited: 0,
    airportsTotal: 16,
    yearly: {},
  },
  {
    countryCode: 'ES',
    countryName: '西班牙',
    flag: '🇪🇸',
    firstArrival: null,
    totalVisits: 0,
    airportsVisited: 0,
    airportsTotal: 15,
    yearly: {},
  },
  {
    countryCode: 'CA',
    countryName: '加拿大',
    flag: '🇨🇦',
    firstArrival: null,
    totalVisits: 0,
    airportsVisited: 0,
    airportsTotal: 29,
    yearly: {},
  },
  {
    countryCode: 'BR',
    countryName: '巴西',
    flag: '🇧🇷',
    firstArrival: null,
    totalVisits: 0,
    airportsVisited: 0,
    airportsTotal: 21,
    yearly: {},
  },
];

const medalToneStyles: Record<MedalTone, { shell: string; light: string; text: string }> = {
  aurum: {
    shell: 'from-[#fff1aa] via-[#b9862f] to-[#39220c]',
    light: 'rgba(251, 191, 36, 0.32)',
    text: '#fff8db',
  },
  platinum: {
    shell: 'from-[#f4ffff] via-[#8aa5af] to-[#263a44]',
    light: 'rgba(213, 251, 255, 0.24)',
    text: '#f7feff',
  },
  aero: {
    shell: 'from-[#b7fbff] via-[#237b8c] to-[#082b35]',
    light: 'rgba(103, 232, 249, 0.26)',
    text: '#edfdff',
  },
  obsidian: {
    shell: 'from-[#717b8b] via-[#1d232d] to-[#050608]',
    light: 'rgba(148, 163, 184, 0.18)',
    text: '#e5e7eb',
  },
};

function clampPercent(value: number) {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}

function formatDate(value: string | null | undefined) {
  if (!value) return '2026/01/22';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value.slice(0, 10).replace(/-/g, '/');

  return parsed.toLocaleDateString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
}

function formatNumber(value: number | null | undefined, maximumFractionDigits = 0) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '--';
  return new Intl.NumberFormat('zh-CN', { maximumFractionDigits }).format(value);
}

function formatHours(seconds: number | null | undefined, maximumFractionDigits = 1) {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds)) return '--';
  return formatNumber(seconds / 3600, maximumFractionDigits);
}

function formatSigned(value: number | null | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '--';
  return `${value > 0 ? '+' : ''}${formatNumber(value)}`;
}

function initialsFromName(name: string) {
  const trimmed = name.trim();
  return trimmed ? trimmed.slice(0, 2).toUpperCase() : 'CA';
}

function SegmentMarker({ className = '' }: { className?: string }) {
  const { copy } = useI18n();
  return (
    <div className={`flex items-center gap-2 font-mono text-[10px] uppercase text-white/46 ${className}`}>
      <span className="h-1.5 w-1.5 bg-[#65e8ea]" />
      <span className="h-px w-10 bg-white/18" />
      <span>{copy.profile.anchor}</span>
    </div>
  );
}

function Portrait({
  name,
  avatarUrl,
  onEdit,
}: {
  name: string;
  avatarUrl: string | null | undefined;
  onEdit: () => void;
}) {
  const { copy } = useI18n();
  return (
    <div className="relative h-[132px] w-[132px] shrink-0">
      <div className="absolute -left-5 top-6 h-0.5 w-5 bg-[#65e8ea]" />
      <div className="absolute -right-3 -top-3 h-7 w-7 rotate-45 border border-[#ff6f67]/80 bg-black/20" />
      <div className="absolute -inset-1 border-l border-t border-[#d8fbff]/40" />
      <div className="absolute inset-0 translate-x-2 translate-y-2 border-r border-b border-white/18" />
      <button
        type="button"
        onClick={onEdit}
        title={copy.profile.editAvatar}
        className="group relative h-full w-full overflow-hidden bg-black/24 text-left shadow-[0_24px_54px_rgba(0,0,0,0.42)] backdrop-blur-[3px] outline-none transition-[box-shadow,transform] hover:shadow-[0_24px_54px_rgba(0,0,0,0.42),0_0_0_1px_rgba(101,232,234,0.42)] focus-visible:shadow-[0_24px_54px_rgba(0,0,0,0.42),0_0_0_2px_rgba(101,232,234,0.72)]"
      >
        {avatarUrl ? (
          <img src={avatarUrl} alt="" className="h-full w-full object-cover" />
        ) : (
          <div className="grid h-full w-full place-items-center bg-[radial-gradient(circle_at_32%_20%,rgba(255,255,255,0.22),transparent_30%),linear-gradient(145deg,rgba(101,232,234,0.26),rgba(255,111,103,0.18)_50%,rgba(5,7,10,0.86))] font-mono text-[33px] font-semibold text-[#f8fafc]">
            {initialsFromName(name)}
          </div>
        )}
        <div className="absolute inset-0 bg-[linear-gradient(135deg,rgba(255,255,255,0.08),transparent_36%,rgba(101,232,234,0.16))]" />
        <div className="absolute inset-0 grid place-items-center bg-black/48 opacity-0 backdrop-blur-[2px] transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100">
          <span className="flex h-10 w-10 items-center justify-center border border-[#b8fbff]/38 bg-[#0b1418]/76 text-[#eaffff] shadow-[0_10px_26px_rgba(0,0,0,0.38)]">
            <Camera className="h-5 w-5" />
          </span>
          <span className="absolute bottom-3 left-1/2 -translate-x-1/2 whitespace-nowrap font-mono text-[9px] uppercase text-[#d8fbff]/88">
            {copy.profile.editAvatar}
          </span>
        </div>
        <div className="absolute bottom-0 left-0 h-1 w-16 bg-[#65e8ea]" />
      </button>
    </div>
  );
}

function IdentityDatum({ icon: Icon, label, value }: { icon: LucideIcon; label: string; value: string }) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <Icon className="h-3.5 w-3.5 shrink-0 text-[#a8f6fb]/78" />
      <span className="text-[11px] text-[#aeb8c5]/72">{label}</span>
      <span className="ml-auto truncate font-mono text-[11px] text-[#f8fafc]/86">{value}</span>
    </div>
  );
}

function DataSpine({
  icon: Icon,
  label,
  value,
  unit,
  progress,
  accent,
  emphasis = false,
}: {
  icon: LucideIcon;
  label: string;
  value: string;
  unit: string;
  progress: number;
  accent: string;
  emphasis?: boolean;
}) {
  const percent = clampPercent(progress);
  const style = { '--profile-accent': accent } as CSSProperties;

  return (
    <div className="relative min-h-[86px] py-2 pl-5" style={style}>
      <div className="absolute left-0 top-3 h-[calc(100%-1.25rem)] w-px bg-white/12" />
      <div className="absolute left-0 top-3 h-8 w-px bg-[var(--profile-accent)]" />
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-[11px] text-[#acb7c4]/70">
            <Icon className="h-3.5 w-3.5 text-[var(--profile-accent)]" />
            <span>{label}</span>
          </div>
          <div
            className={`mt-2 flex items-end gap-1 font-mono font-semibold leading-none text-[#f8fafc] ${
              emphasis ? 'text-[38px]' : 'text-[27px]'
            }`}
          >
            {value}
            <span className="pb-0.5 text-[11px] font-medium text-[#c4ccd8]/72">{unit}</span>
          </div>
        </div>
        <span className="font-mono text-[10px] text-white/42">{percent}%</span>
      </div>
      <div className="mt-5 h-px overflow-hidden bg-white/10">
        <div
          className="h-full bg-[linear-gradient(90deg,var(--profile-accent),rgba(255,255,255,0.72))]"
          style={{ width: `${percent}%` }}
        />
      </div>
    </div>
  );
}

function ThinGauge({ label, value, progress, accent }: { label: string; value: string; progress: number; accent: string }) {
  const percent = clampPercent(progress);
  return (
    <div className="grid gap-2">
      <div className="flex items-baseline justify-between gap-4">
        <span className="text-[11px] text-[#abb4c1]/70">{label}</span>
        <span className="font-mono text-[12px] text-[#f8fafc]/84">{value}</span>
      </div>
      <div className="h-px overflow-hidden bg-white/12">
        <div className="h-full" style={{ width: `${percent}%`, backgroundColor: accent }} />
      </div>
    </div>
  );
}

function DossierValue({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <div className="font-mono text-[16px] font-semibold text-[#f8fafc]/90">{value}</div>
      <div className="mt-1 text-[10px] text-[#a4adba]/62">{label}</div>
    </div>
  );
}

function FlagIcon({ stamp, muted = false, className = '' }: { stamp: PassportStamp; muted?: boolean; className?: string }) {
  const code = stamp.countryCode.toLowerCase();

  return (
    <div className={`relative overflow-hidden border border-white/10 bg-white/[0.06] shadow-[0_6px_14px_rgba(0,0,0,0.2)] ${className}`}>
      <img
        src={`https://flagcdn.com/w80/${code}.png`}
        alt={`${stamp.countryName} flag`}
        className={`h-full w-full object-cover ${muted ? 'grayscale opacity-50' : ''}`}
        onError={(event) => {
          event.currentTarget.style.display = 'none';
          const fallback = event.currentTarget.nextElementSibling;
          if (fallback instanceof HTMLElement) {
            fallback.style.display = 'grid';
          }
        }}
      />
      <span className="absolute inset-0 hidden place-items-center font-['Segoe_UI_Emoji','Apple_Color_Emoji','Noto_Color_Emoji',sans-serif] text-[22px] leading-none">
        {stamp.flag}
      </span>
    </div>
  );
}

function MedalTile({ medal }: { medal: Medal }) {
  const Icon = medal.icon;
  const tone = medalToneStyles[medal.tone];
  const percent = clampPercent(medal.progress);

  return (
    <div className={`relative h-[92px] w-[84px] ${medal.locked ? 'opacity-[0.38]' : ''}`}>
      <div className="absolute inset-x-3 top-7 h-10 blur-xl" style={{ backgroundColor: tone.light }} />
      <div
        className={`relative mx-auto h-[72px] w-[80px] bg-gradient-to-br ${tone.shell} p-[1px] shadow-[0_12px_24px_rgba(0,0,0,0.24)]`}
        style={{ clipPath: 'polygon(50% 0%, 95% 26%, 95% 74%, 50% 100%, 5% 74%, 5% 26%)' }}
      >
        <div
          className="relative grid h-full place-items-center overflow-hidden bg-black/22 px-2 text-center backdrop-blur-[1px]"
          style={{ clipPath: 'polygon(50% 1%, 94% 26%, 94% 74%, 50% 99%, 6% 74%, 6% 26%)' }}
        >
          <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_16%,rgba(255,255,255,0.28),transparent_34%)]" />
          <div className="absolute inset-0 opacity-[0.17] [background-image:linear-gradient(45deg,rgba(255,255,255,0.34)_1px,transparent_1px)] [background-size:10px_10px]" />
          <div className="relative grid place-items-center" style={{ color: tone.text }}>
            <Icon className="h-4 w-4 drop-shadow-[0_2px_8px_rgba(0,0,0,0.48)]" />
            <div className="mt-1 font-mono text-[10px] font-semibold leading-none text-white">{medal.code}</div>
          </div>
          <div className="absolute bottom-2 left-1/2 h-px w-10 -translate-x-1/2 bg-black/30">
            <div className="h-full bg-white/72" style={{ width: `${percent}%` }} />
          </div>
        </div>
      </div>
      <div className="mt-1 truncate text-center text-[10px] text-white/64">{medal.title}</div>
    </div>
  );
}

function PassportCountryCard({ stamp, activeYear }: { stamp: PassportStamp; activeYear: string }) {
  const { copy } = useI18n();
  const yearStats = activeYear === 'TOTAL'
    ? {
        visits: stamp.totalVisits,
        airportsVisited: stamp.airportsVisited,
        firstArrival: stamp.firstArrival,
      }
    : stamp.yearly[activeYear];
  if (!yearStats) return null;

  const airportProgress = stamp.airportsTotal > 0 ? (yearStats.airportsVisited / stamp.airportsTotal) * 100 : 0;

  return (
    <div className="relative grid min-h-[78px] w-[220px] grid-cols-[62px_minmax(0,1fr)] items-center gap-3 overflow-hidden border border-white/[0.09] bg-[#101820]/72 px-3 py-2.5 shadow-[0_8px_18px_rgba(0,0,0,0.22)] backdrop-blur-[8px]">
      <FlagIcon stamp={stamp} className="h-[40px] w-[58px]" />
      <div className="min-w-0 pr-12">
        <div className="flex items-center justify-between gap-2">
          <span className="truncate text-[13px] font-medium leading-none text-[#f8fafc]">{stamp.countryName}</span>
          <span className="shrink-0 font-mono text-[10px] text-[#93a4b8]/76">{stamp.countryCode}</span>
        </div>
        <div className="mt-2 font-mono text-[11px] leading-none text-[#aeb8c7]/82">{yearStats.firstArrival ?? '--/--/--'}</div>
        <div className="mt-2 flex items-center gap-2">
          <div className="h-1 flex-1 overflow-hidden bg-white/14">
            <div className="h-full bg-[#65e8ea]" style={{ width: `${clampPercent(airportProgress)}%` }} />
          </div>
          <span className="shrink-0 font-mono text-[10px] leading-none text-[#c4cedb]/76">
            {yearStats.airportsVisited}/{stamp.airportsTotal}
          </span>
        </div>
      </div>
      <div className="absolute right-3 top-1/2 -translate-y-1/2 text-right font-mono">
        <div className="text-[18px] font-semibold leading-none text-[#65e8ea]">{formatNumber(yearStats.visits)}</div>
        <div className="mt-1 text-[10px] leading-none text-[#65e8ea]/78">{copy.profile.visitUnit}</div>
      </div>
    </div>
  );
}

function PassportPendingFlag({ stamp }: { stamp: PassportStamp }) {
  return (
    <div className="grid justify-items-center gap-1 text-center text-[#b6c0cc]/58">
      <FlagIcon stamp={stamp} muted className="h-[24px] w-[36px]" />
      <div className="max-w-[56px] truncate text-[9px] leading-none">{stamp.countryName}</div>
    </div>
  );
}

function PassportProgress({ label, value, progress, accent }: { label: string; value: string; progress: number; accent: string }) {
  return (
    <div>
      <div className="flex items-baseline justify-between gap-4">
        <span className="text-[11px] text-[#b9c2ce]/66">{label}</span>
        <span className="font-mono text-[10px] text-[#dfe8f5]/60">{value}</span>
      </div>
      <div className="mt-2 h-1.5 overflow-hidden bg-white/10">
        <div className="h-full" style={{ width: `${clampPercent(progress)}%`, backgroundColor: accent }} />
      </div>
    </div>
  );
}

function PassportBook({ stamps }: { stamps: PassportStamp[] }) {
  const { copy } = useI18n();
  const [activeYear, setActiveYear] = useState('TOTAL');
  const [countryPage, setCountryPage] = useState(0);
  const reachedCountries = stamps.filter((stamp) => stamp.totalVisits > 0);
  const pendingCountries = stamps.filter((stamp) => stamp.totalVisits === 0);
  const yearTabs = useMemo(() => {
    const years = new Set<string>();
    stamps.forEach((stamp) => {
      Object.keys(stamp.yearly).forEach((year) => years.add(year));
    });
    return ['TOTAL', ...Array.from(years).sort((a, b) => Number(b) - Number(a))];
  }, [stamps]);
  const visibleCountries = activeYear === 'TOTAL'
    ? reachedCountries
    : reachedCountries.filter((stamp) => Boolean(stamp.yearly[activeYear]));
  const countryPageSize = 6;
  const countryPageCount = Math.max(1, Math.ceil(visibleCountries.length / countryPageSize));
  const safeCountryPage = Math.min(countryPage, countryPageCount - 1);
  const pagedCountries = visibleCountries.slice(
    safeCountryPage * countryPageSize,
    safeCountryPage * countryPageSize + countryPageSize
  );
  const visitedAirports = reachedCountries.reduce((sum, stamp) => sum + stamp.airportsVisited, 0);
  const totalAirports = stamps.reduce((sum, stamp) => sum + stamp.airportsTotal, 0);
  const countryProgress = stamps.length > 0 ? (reachedCountries.length / stamps.length) * 100 : 0;
  const airportProgress = totalAirports > 0 ? (visitedAirports / totalAirports) * 100 : 0;
  const activeVisits = visibleCountries.reduce((sum, stamp) => {
    const stats = activeYear === 'TOTAL' ? { visits: stamp.totalVisits } : stamp.yearly[activeYear];
    return sum + (stats?.visits ?? 0);
  }, 0);

  useEffect(() => {
    setCountryPage(0);
  }, [activeYear]);

  return (
    <section className="relative mt-7">
      <div className="flex items-end justify-between gap-5">
        <div>
          <div className="font-mono text-[10px] uppercase text-[#65e8ea]/72">{copy.profile.pilotPassport}</div>
          <h3 className="mt-2 text-[20px] font-medium text-[#f8fafc]">{copy.profile.pilotPassport}</h3>
        </div>
        <div className="text-right font-mono text-[10px] text-white/46">
          {activeYear} / {formatNumber(activeVisits)} {copy.profile.arrivals}
        </div>
      </div>

      <div className="mt-4 border border-white/[0.08] bg-black/[0.16] p-3 shadow-[0_22px_54px_rgba(0,0,0,0.28)] backdrop-blur-[10px]">
        <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-6 max-[900px]:grid-cols-1">
          <PassportProgress
            label={copy.profile.countries}
            value={`${reachedCountries.length}/${stamps.length} · ${clampPercent(countryProgress)}%`}
            progress={countryProgress}
            accent="#3b82f6"
          />
          <PassportProgress
            label={copy.profile.airports}
            value={`${visitedAirports}/${totalAirports} · ${clampPercent(airportProgress)}%`}
            progress={airportProgress}
            accent="#8b5cf6"
          />
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          {yearTabs.map((year) => {
            const isActive = activeYear === year;
            return (
              <button
                key={year}
                type="button"
                onClick={() => setActiveYear(year)}
                className={`border px-2.5 py-1.5 font-mono text-[10px] uppercase ${
                  isActive
                    ? 'border-[#65e8ea]/48 bg-[#65e8ea]/14 text-[#e9feff]'
                    : 'border-white/[0.08] bg-white/[0.025] text-white/42 hover:border-white/16 hover:text-white/70'
                }`}
              >
                {year}
              </button>
            );
          })}
        </div>

        <div className="mt-3 grid grid-cols-[repeat(auto-fill,220px)] justify-start gap-2.5">
          {pagedCountries.map((stamp) => (
            <PassportCountryCard key={`${activeYear}-${stamp.countryCode}`} stamp={stamp} activeYear={activeYear} />
          ))}
        </div>

        <div className="mt-3 flex items-center justify-between gap-3 border-t border-white/[0.06] pt-3">
          <div className="font-mono text-[10px] uppercase text-white/42">
            {visibleCountries.length === 0
              ? copy.profile.noArrivals
              : `${safeCountryPage * countryPageSize + 1}-${Math.min((safeCountryPage + 1) * countryPageSize, visibleCountries.length)} / ${visibleCountries.length}`}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={safeCountryPage === 0}
              onClick={() => setCountryPage((page) => Math.max(0, page - 1))}
              className="border border-white/[0.08] bg-white/[0.025] px-2.5 py-1 font-mono text-[10px] uppercase text-white/52 hover:border-white/16 hover:text-white/80 disabled:cursor-not-allowed disabled:opacity-35"
            >
              {copy.common.actions.previous}
            </button>
            <span className="font-mono text-[10px] text-white/44">
              {safeCountryPage + 1} / {countryPageCount}
            </span>
            <button
              type="button"
              disabled={safeCountryPage >= countryPageCount - 1}
              onClick={() => setCountryPage((page) => Math.min(countryPageCount - 1, page + 1))}
              className="border border-white/[0.08] bg-white/[0.025] px-2.5 py-1 font-mono text-[10px] uppercase text-white/52 hover:border-white/16 hover:text-white/80 disabled:cursor-not-allowed disabled:opacity-35"
            >
              {copy.common.actions.next}
            </button>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3">
          <div className="h-px bg-white/10" />
          <div className="font-mono text-[10px] uppercase text-white/42">{copy.profile.yetToVisit}</div>
          <div className="h-px bg-white/10" />
        </div>

        <div className="mt-3 grid grid-cols-[repeat(auto-fit,minmax(46px,1fr))] gap-x-3 gap-y-3">
          {pendingCountries.map((stamp) => (
            <PassportPendingFlag key={stamp.countryCode} stamp={stamp} />
          ))}
        </div>
      </div>
    </section>
  );
}

export function ProfilePage() {
  const { copy } = useI18n();
  const token = useAuthStore((state) => state.token);
  const pilot = useAuthStore((state) => state.pilot);
  const account = useAuthStore((state) => state.account);
  const memberships = useAuthStore((state) => state.memberships);
  const updateAvatar = useAuthStore((state) => state.updateAvatar);
  const [stats, setStats] = useState<PirepStatsPayload | null>(null);
  const [statsReady, setStatsReady] = useState(false);
  const [avatarDialogOpen, setAvatarDialogOpen] = useState(false);
  const [avatarImage, setAvatarImage] = useState<AvatarImageState | null>(null);
  const [avatarZoom, setAvatarZoom] = useState(1);
  const [avatarPan, setAvatarPan] = useState({ x: 0, y: 0 });
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const [avatarSaving, setAvatarSaving] = useState(false);

  useEffect(() => {
    if (!token) {
      setStatsReady(true);
      return;
    }

    let cancelled = false;
    setStatsReady(false);

    const run = async () => {
      try {
        const response = await fetchPirepStats(token);
        if (!cancelled) setStats(response.stats ?? null);
      } catch {
        if (!cancelled) setStats(null);
      } finally {
        if (!cancelled) setStatsReady(true);
      }
    };

    void run();
    return () => {
      cancelled = true;
    };
  }, [token]);

  useEffect(() => {
    return () => {
      if (avatarImage?.url) URL.revokeObjectURL(avatarImage.url);
    };
  }, [avatarImage]);

  const handleAvatarFileChange = useCallback(async (file: File | null) => {
    if (!file) return;
    setAvatarError(null);

    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setAvatarError(copy.profile.avatarInvalidType);
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      setAvatarError(copy.profile.avatarTooLarge);
      return;
    }

    try {
      const nextImage = await loadAvatarImage(file);
      setAvatarImage(nextImage);
      setAvatarZoom(1);
      setAvatarPan({ x: 0, y: 0 });
    } catch (error) {
      setAvatarError(error instanceof Error ? error.message : copy.profile.avatarReadFailed);
    }
  }, [copy.profile.avatarInvalidType, copy.profile.avatarReadFailed, copy.profile.avatarTooLarge]);

  const handleAvatarZoomChange = useCallback((nextZoom: number) => {
    const safeZoom = Math.min(3, Math.max(1, nextZoom));
    setAvatarZoom(safeZoom);
    setAvatarPan((current) => clampAvatarPan(avatarImage, safeZoom, current));
  }, [avatarImage]);

  const handleAvatarSave = useCallback(async () => {
    if (!avatarImage) return;

    setAvatarSaving(true);
    setAvatarError(null);
    try {
      const dataUrl = await cropAvatarImage(avatarImage, avatarZoom, avatarPan);
      await updateAvatar(dataUrl);
      setAvatarDialogOpen(false);
      setAvatarImage(null);
      setAvatarZoom(1);
      setAvatarPan({ x: 0, y: 0 });
    } catch (error) {
      setAvatarError(error instanceof Error ? error.message : copy.profile.avatarSaveFailed);
    } finally {
      setAvatarSaving(false);
    }
  }, [avatarImage, avatarPan, avatarZoom, copy.profile.avatarSaveFailed, updateAvatar]);

  const primaryMembership = useMemo(() => {
    return memberships.find((membership) => membership.status !== 'inactive') ?? memberships[0] ?? null;
  }, [memberships]);

  const displayStats = stats ?? FALLBACK_STATS;
  const displayName = account?.display_name || pilot?.name || pilot?.username || copy.common.fields.pilot;
  const callsign = primaryMembership?.callsign || pilot?.callsign || pilot?.username || 'CCA0000';
  const airline = primaryMembership?.airline?.name || 'Ciallo Virtual Aviation';
  const joinDate = formatDate(account?.created_at ?? pilot?.created_at);
  const rank = primaryMembership?.rank_id ?? primaryMembership?.honorary_rank_id ?? pilot?.rank_id ?? '--';
  const currentAirport =
    primaryMembership?.current_airport_icao ||
    pilot?.current_airport_icao ||
    pilot?.location_airport_icao ||
    pilot?.location_icao ||
    'ZBAA';

  const flightHours = displayStats.total_flight_seconds / 3600;
  const acceptanceRate = displayStats.total_flights > 0
    ? (displayStats.accepted_flights / displayStats.total_flights) * 100
    : 0;
  const distanceK = displayStats.total_distance_nm / 1000;
  const nextRankProgress = (flightHours % 200) / 2;
  const medalCount = MEDALS.filter((medal) => !medal.locked).length;
  const dataSource = statsReady && stats ? 'LIVE' : 'SAMPLE';
  const primaryMedals = MEDALS;

  return (
    <section className="relative min-h-full overflow-hidden bg-[#050607] text-[#e5e7eb]">
      <div
        aria-hidden="true"
        className="pointer-events-none fixed bottom-0 left-[72px] right-0 top-10 z-0 overflow-hidden bg-[#050607]"
      >
        <img src="/profile-background.png" alt="" className="h-full w-full object-cover" />
        <div className="absolute inset-0 bg-[linear-gradient(90deg,rgba(3,5,8,0.95)_0%,rgba(3,5,8,0.8)_31%,rgba(3,5,8,0.35)_62%,rgba(3,5,8,0.78)_100%)]" />
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_75%_18%,rgba(101,232,234,0.16),transparent_28%),radial-gradient(circle_at_18%_82%,rgba(255,111,103,0.12),transparent_24%)]" />
        <div className="absolute inset-0 opacity-[0.1] [background-image:linear-gradient(135deg,rgba(255,255,255,0.16)_1px,transparent_1px)] [background-size:18px_18px]" />
        <div className="absolute inset-x-0 bottom-0 h-40 bg-gradient-to-t from-black/78 to-transparent" />
      </div>

      <div className="relative z-10 mx-auto flex min-h-[calc(100vh-40px)] max-w-[1540px] flex-col px-8 py-7 max-[760px]:px-5">
        <header className="flex items-center justify-between gap-5">
          <div className="flex items-center gap-3 font-mono text-[10px] uppercase text-[#b8c2d0]/64">
            <span className="h-1.5 w-1.5 bg-[#65e8ea]" />
            {copy.profile.pilotDossier}
            <span className="h-px w-20 bg-white/16 max-[620px]:hidden" />
            <span>{dataSource}</span>
          </div>
          <div className="font-mono text-[10px] uppercase text-[#b8c2d0]/48 max-[620px]:hidden">{copy.profile.profileEyebrow}</div>
        </header>

        <div className="grid flex-1 grid-cols-[minmax(300px,380px)_minmax(0,1fr)] gap-x-12 gap-y-10 pt-9 max-[1180px]:grid-cols-1 max-[760px]:pt-8">
          <aside className="min-w-0 pt-2">
            <SegmentMarker />
            <div className="mt-7 flex max-w-[390px] items-start gap-5 max-[560px]:flex-col">
              <Portrait
                avatarUrl={account?.avatar_url}
                name={displayName}
                onEdit={() => {
                  setAvatarDialogOpen(true);
                  setAvatarError(null);
                }}
              />
              <div className="min-w-0 flex-1 pt-1">
                <div className="font-mono text-[10px] uppercase text-[#65e8ea]/80">{callsign}</div>
                <h1 className="mt-3 truncate text-[26px] font-medium leading-tight text-[#f8fafc] drop-shadow-[0_2px_18px_rgba(0,0,0,0.52)]">
                  {displayName}
                </h1>
                <div className="mt-2 truncate text-[12px] text-[#ccd5e2]/66">{airline}</div>
                <div className="mt-5 grid gap-2 border-l border-white/12 pl-4">
                  <IdentityDatum icon={CalendarDays} label={copy.profile.joinDate} value={joinDate} />
                  <IdentityDatum icon={Award} label={copy.profile.permissionLevel} value={`RANK ${rank}`} />
                  <IdentityDatum icon={MapPinned} label={copy.profile.currentLocation} value={currentAirport} />
                </div>
              </div>
            </div>

            <div className="relative mt-9 max-w-[370px] py-5 pl-7 pr-10">
              <div className="absolute left-0 top-0 font-serif text-[48px] leading-none text-white/28">“</div>
              <div className="absolute bottom-0 right-1 font-serif text-[48px] leading-none text-white/24">”</div>
              <div className="absolute left-7 top-2 h-px w-20 bg-[#65e8ea]/64" />
              <div className="font-mono text-[10px] uppercase text-[#aab7c8]/58">{copy.profile.signature}</div>
              <p className="mt-3 text-[15px] leading-7 text-[#f1f5f9]/88 drop-shadow-[0_2px_12px_rgba(0,0,0,0.42)]">
                {copy.profile.defaultSignature}
              </p>
            </div>

            <div className="mt-11 max-w-[390px]">
              <DataSpine
                icon={Clock3}
                label={copy.profile.totalFlightTime}
                value={formatHours(displayStats.total_flight_seconds)}
                unit="H"
                accent="#65e8ea"
                progress={flightHours / 2}
                emphasis
              />
              <div className="mt-5 grid grid-cols-2 gap-x-8 gap-y-5 max-[560px]:grid-cols-1">
                <DataSpine
                  icon={PlaneTakeoff}
                  label={copy.profile.completedFlights}
                  value={formatNumber(displayStats.total_flights)}
                  unit="FLT"
                  accent="#ff6f67"
                  progress={displayStats.total_flights * 1.7}
                />
                <DataSpine
                  icon={Route}
                  label={copy.profile.totalDistance}
                  value={formatNumber(distanceK, 1)}
                  unit="K NM"
                  accent="#fbbf24"
                  progress={displayStats.total_distance_nm / 520}
                />
                <DataSpine
                  icon={PlaneLanding}
                  label={copy.profile.averageLanding}
                  value={formatSigned(displayStats.average_landing_rate)}
                  unit="FPM"
                  accent="#a7f3d0"
                  progress={Math.max(0, 100 - Math.abs(displayStats.average_landing_rate ?? -220) / 4)}
                />
                <DataSpine
                  icon={Fuel}
                  label={copy.profile.fuelBurn}
                  value={formatNumber(displayStats.total_fuel_used / 1000, 1)}
                  unit="T"
                  accent="#c4b5fd"
                  progress={Math.min(100, displayStats.total_fuel_used / 820)}
                />
              </div>
            </div>

            <div className="mt-7 grid max-w-[360px] gap-3 bg-black/[0.11] py-1 backdrop-blur-[5px]">
              <ThinGauge label={copy.profile.dispatchAcceptance} value={`${formatNumber(acceptanceRate, 1)}%`} progress={acceptanceRate} accent="#65e8ea" />
              <ThinGauge label={copy.profile.nextRankProgress} value={`${clampPercent(nextRankProgress)}%`} progress={nextRankProgress} accent="#ff6f67" />
            </div>
          </aside>

          <main className="min-w-0 pt-[58px] max-[1180px]:pt-0">
            <div className="grid grid-cols-[minmax(0,1fr)_240px] gap-12 max-[900px]:grid-cols-1 max-[900px]:gap-8">
              <div className="min-w-0">
                <div className="font-mono text-[10px] uppercase text-[#fbbf24]/72">{copy.profile.achievementWall}</div>
                <h2 className="mt-3 text-[24px] font-medium text-[#f8fafc]">{copy.profile.achievementSubtitle}</h2>
                <p className="mt-3 max-w-[580px] text-[13px] leading-6 text-[#cbd5e1]/66">
                  {callsign} {formatCopy(copy.profile.medalCount, { count: String(medalCount).padStart(2, '0'), lastFlight: formatDate(displayStats.last_flight_time) })}
                </p>
              </div>
              <div className="grid grid-cols-2 gap-x-7 gap-y-4 border-l border-white/12 pl-7 max-[900px]:max-w-[380px] max-[900px]:border-l-0 max-[900px]:pl-0">
                <DossierValue label={copy.profile.creditHours} value={`${formatHours(displayStats.total_credited_seconds)}H`} />
                <DossierValue label={copy.profile.averageLeg} value={`${formatHours(displayStats.average_flight_seconds)}H`} />
                <DossierValue label={copy.profile.points} value={formatNumber(displayStats.total_points)} />
                <DossierValue label={copy.profile.rewards} value={formatNumber(displayStats.total_bonus_points)} />
                <DossierValue label={copy.profile.averageG} value={formatNumber(displayStats.average_landing_g, 2)} />
                <DossierValue label={copy.profile.rejectedReports} value={formatNumber(displayStats.rejected_flights)} />
              </div>
            </div>

            <section className="mt-8">
              <div className="flex items-baseline justify-between gap-5">
                <div>
                  <div className="font-mono text-[10px] uppercase text-[#cbd5e1]/54">{copy.profile.careerMedals}</div>
                  <div className="mt-1 text-[12px] text-[#cbd5e1]/58">{copy.profile.careerMedalsDescription}</div>
                </div>
                <div className="font-mono text-[10px] uppercase text-white/34">{copy.profile.index} / {primaryMedals.length}</div>
              </div>
              <div className="mt-3 grid grid-cols-[repeat(auto-fit,minmax(76px,1fr))] justify-items-center gap-x-2 gap-y-2">
                {primaryMedals.map((medal) => (
                  <MedalTile key={medal.title} medal={medal} />
                ))}
              </div>
            </section>

            <PassportBook stamps={PASSPORT_STAMPS} />
          </main>
        </div>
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
