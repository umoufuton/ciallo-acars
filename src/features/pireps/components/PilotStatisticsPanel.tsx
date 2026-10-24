import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { Activity, ArrowDownToLine, ArrowRight, CalendarDays, Check, ChevronDown, ChevronLeft, ChevronRight, Clock3, Compass, Globe2, Info, MapPin, Plane, RefreshCw, Route, Sparkles, Trophy } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useI18n } from '@/i18n';
import { useAuthStore } from '@/stores/auth';
import { aircraftKey, buildCalendar, buildStatistics, buildTrend, filterStatisticsFlights, validMetric, validScore, parseDay, rangeBounds, recordTime, routeKey, utcDay } from '../statistics';
import type { StatisticsFilters, StatisticsFlight, StatisticsGroup, StatisticsRange } from '../statistics';
import './pilotStatistics.css';

type Props = {
  flights: StatisticsFlight[];
  hidden: boolean;
  loading: boolean;
  refreshing: boolean;
  error: string | null;
  source: 'live' | 'demo';
  progress: { loaded: number; total: number | null } | null;
  onRefresh: () => void;
  onClose: () => void;
  onInspect: (title: string, flights: StatisticsFlight[]) => void;
};
// Coral leads; muted supporting hues distinguish categories without tinting the surfaces.
const colors = ['#e98282', '#8fa6bf', '#b0a0bf', '#bda68f', '#9caeaa', '#8e9098'];
const number = (value: number, digits = 0) => value.toLocaleString('en-US', { maximumFractionDigits: digits });
const hours = (seconds: number | null) => seconds == null ? '—' : number(seconds / 3600, 1);
const tint = (color: string) => ({ '--stat-tint': color }) as CSSProperties;
const share = (value: number, total: number) => total ? Math.round(value / total * 100) : 0;

function SectionTitle({ index, title, subtitle, action }: { index: string; title: string; subtitle: string; action?: ReactNode }) {
  return <header className="career-card-heading"><div><span className="career-eyebrow">{index}</span><h2>{title}</h2><p>{subtitle}</p></div>{action}</header>;
}
function EmptyChart({ children }: { children: ReactNode }) {
  return <div className="career-chart-empty"><Activity size={22} /><span>{children}</span></div>;
}
function RankedRows({ groups, total, onInspect, unknownLabel }: { groups: StatisticsGroup[]; total: number; onInspect: Props['onInspect']; unknownLabel: string }) {
  return <div className="career-ranking">{groups.map((group, index) => <button type="button" key={group.key} onClick={() => onInspect(group.key === 'UNKNOWN' ? unknownLabel : group.key, group.flights)} style={tint(colors[index % colors.length])}>
    <span className="career-rank-number">{String(index + 1).padStart(2, '0')}</span>
    <span className="career-rank-main"><span><b>{group.key === 'UNKNOWN' ? unknownLabel : group.key}</b><small>{hours(group.secondsCount ? group.seconds : null)} h</small></span><span className="career-meter"><i style={{ width: `${share(group.flights.length, total)}%` }} /></span></span>
    <span className="career-rank-value">{number(group.flights.length)}<small>{share(group.flights.length, total)}%</small></span><ArrowRight size={14} />
  </button>)}</div>;
}

export function PilotStatisticsPanel({ flights, hidden, loading, refreshing, error, source, progress, onRefresh, onClose, onInspect }: Props) {
  const { locale } = useI18n();
  const t = (zh: string, en: string) => locale === 'zh-CN' ? zh : en;
  const pilotName = useAuthStore((state) => state.account?.display_name || state.pilot?.name || state.pilot?.username || 'PILOT');
  const now = Date.now();
  const currentYear = new Date(now).getUTCFullYear();
  const [filters, setFilters] = useState<StatisticsFilters>({ range: 'career', from: `${currentYear}-01-01`, to: utcDay(now), aircraft: 'all', acceptedOnly: true });
  const [calendarYear, setCalendarYear] = useState<number | null>(null);
  const [trendMetric, setTrendMetric] = useState<'hours' | 'count' | 'distance'>('hours');
  const [calendarMetric, setCalendarMetric] = useState<'count' | 'hours'>('count');
  const [exported, setExported] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const savedScrollTop = useRef(0);
  const [present, setPresent] = useState(!hidden);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    let frame = 0;
    let nextFrame = 0;
    let timer = 0;
    if (hidden) {
      if (scrollRef.current) savedScrollTop.current = scrollRef.current.scrollTop;
      setExpanded(false);
      // Keep the content mounted until the closing transition has finished.
      timer = window.setTimeout(() => setPresent(false), window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 420);
    } else {
      setPresent(true);
      frame = requestAnimationFrame(() => {
        nextFrame = requestAnimationFrame(() => setExpanded(true));
      });
    }
    return () => { cancelAnimationFrame(frame); cancelAnimationFrame(nextFrame); window.clearTimeout(timer); };
  }, [hidden]);

  useLayoutEffect(() => {
    if (present && scrollRef.current) scrollRef.current.scrollTop = savedScrollTop.current;
  }, [present]);
  const sectionRefs = useRef<Record<string, HTMLElement | null>>({});
  const archive = useMemo(() => source === 'live' ? flights : [], [flights, source]);
  const filtered = useMemo(() => filterStatisticsFlights(archive, filters), [archive, filters]);
  const stats = useMemo(() => buildStatistics(filtered), [filtered]);
  const trend = useMemo(() => buildTrend(filtered, filters), [filtered, filters]);
  const aircraft = useMemo(() => [...new Set(archive.map(aircraftKey))].sort(), [archive]);
  const availableYears = useMemo(() => [...new Set(stats.dated.map((flight) => new Date(recordTime(flight)!).getUTCFullYear()))].sort((a, b) => b - a), [stats.dated]);
  const year = calendarYear ?? availableYears[0] ?? currentYear;
  const calendar = useMemo(() => buildCalendar(year, filtered), [year, filtered]);
  const calendarGroups = calendar.filter((day) => day.inYear && day.group).map((day) => day.group!);
  const calendarMax = Math.max(1, ...calendarGroups.map((group) => calendarMetric === 'count' ? group.flights.length : group.seconds / 3600));
  const invalidRange = filters.range === 'custom' && rangeBounds(filters) == null;
  const bounds = rangeBounds(filters);
  const pending = archive.filter((flight) => flight.status?.trim().toLowerCase() !== 'accepted').length;
  const labels: Record<StatisticsRange, string> = { career: t('整个生涯', 'All time'), year: t('今年', 'This year'), '90days': t('近 90 天', 'Last 90 days'), custom: t('自定义', 'Custom') };
  const durationLabels: Record<string, [string, string]> = { short: [t('短途', 'Short haul'), '< 2 h'], medium: [t('中途', 'Medium haul'), '2–6 h'], long: [t('长途', 'Long haul'), '≥ 6 h'], unknown: [t('时长未知', 'Unknown'), '—'] };
  const topAircraft = stats.aircraft.find((group) => group.key !== 'UNKNOWN');
  const mostUsed = stats.routes[0];
  const weekend = stats.weekdays[5].length + stats.weekdays[6].length;
  const longestGroup = stats.durations.filter((group) => group.key !== 'unknown').sort((a, b) => b.flights.length - a.flights.length)[0];
  const scoreRecent = stats.scores.slice(-10);
  const scorePrevious = stats.scores.slice(-20, -10);
  const scoreDelta = scoreRecent.length === 10 && scorePrevious.length === 10 ? scoreRecent.reduce((sum, flight) => sum + flight.aiScore!, 0) / 10 - scorePrevious.reduce((sum, flight) => sum + flight.aiScore!, 0) / 10 : null;
  const dataReady = !loading && !invalidRange && filtered.length > 0;
  const reset = () => { setFilters({ range: 'career', from: `${currentYear}-01-01`, to: utcDay(now), aircraft: 'all', acceptedOnly: true }); setCalendarYear(null); };
  const setRange = (range: StatisticsRange) => { setFilters((value) => ({ ...value, range })); setCalendarYear(null); };
  const inspect = (title: string, selected: StatisticsFlight[]) => { if (selected.length) onInspect(title, selected); };
  const jumpTo = (key: string) => { sectionRefs.current[key]?.scrollIntoView({ behavior: 'smooth', block: 'start' }); };

  const exportCsv = () => {
    const cell = (value: string | number | null) => {
      const text = value == null ? '' : String(value);
      const safe = typeof value === 'string' && /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
      return `"${safe.replace(/"/g, '""')}"`;
    };
    const csv = [
      ['id', 'record_date_utc', 'status', 'aircraft', 'departure', 'arrival', 'flight_seconds', 'block_seconds', 'distance_nm', 'landing_rate_fpm', 'ai_score', 'ai_score_status'],
      ...filtered.map((flight) => [flight.id, recordTime(flight) == null ? null : new Date(recordTime(flight)!).toISOString(), flight.status, flight.aircraftTypeCode, flight.departureAirportCode, flight.arrivalAirportCode, flight.flightLengthSeconds, flight.blockLengthSeconds, flight.flightDistanceNm, flight.landingRateFpm, flight.aiScore, flight.aiScoreStatus]),
    ].map((row) => row.map(cell).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8;' }));
    const link = document.createElement('a');
    link.href = url; link.download = `ciallo-career-${filters.range}-${utcDay(now)}.csv`; link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setExported(true);
    window.setTimeout(() => setExported(false), 2500);
  };
  const rangeDescription = filters.range === 'career'
    ? stats.first ? `${utcDay(recordTime(stats.first)!)} — ${utcDay(recordTime(stats.last!)!)}` : t('等待第一份飞行记录', 'Waiting for your first flight')
    : bounds ? `${utcDay(bounds.start)} — ${utcDay(bounds.end - 1)}` : t('请选择有效日期', 'Choose a valid date range');
  const overviewItems = [
    { icon: Plane, label: filters.acceptedOnly ? t('认可航班', 'Accepted flights') : t('航班记录', 'Flight reports'), value: number(filtered.length), unit: t('班', 'flights'), sub: stats.dated.length ? `${number(stats.days.length)} ${t('个活跃日', 'active days')}` : t('日期信息待补充', 'Record dates unavailable'), flights: filtered },
    { icon: Globe2, label: t('累计航程', 'Distance flown'), value: stats.distance.total == null ? '—' : number(stats.distance.total), unit: 'NM', sub: stats.distance.total == null ? t('暂无航程数据', 'No distance data') : `${t('约绕地球', 'About')} ${number(stats.distance.total / 21600, 2)} ${t('圈', 'times around Earth')}`, flights: filtered.filter((flight) => validMetric(flight.flightDistanceNm)) },
    { icon: MapPin, label: t('飞行足迹', 'Places connected'), value: stats.airports.size ? number(stats.airports.size) : '—', unit: t('座机场', 'airports'), sub: `${number(stats.routes.length)} ${t('条定向航线', 'directional routes')}`, flights: filtered.filter((flight) => flight.departureAirportCode?.trim() || flight.arrivalAirportCode?.trim()) },
  ];

  return <section className={`career-workspace${expanded ? ' is-expanded' : ''}`} hidden={!present} inert={hidden || !expanded} aria-hidden={hidden} aria-label={t('飞行生涯统计', 'Flight career statistics')}>
    <div className="career-scroll" ref={scrollRef}>
      <header className="career-header">
        <div><div className="career-eyebrow"><span className="career-status-dot" /> CIALLO / CAREER OBSERVATORY</div><h1>{t('每一次起落，都算数。', 'Every flight tells a story.')}<span>{t('生涯统计', 'Career statistics')}</span></h1></div>
        <div className="career-header-actions"><button type="button" className="career-icon-button career-close" onClick={onClose} aria-label={t('收起统计', 'Collapse statistics')} title={t('收起统计', 'Collapse statistics')}><ChevronDown size={16} /></button><button type="button" className="career-icon-button" onClick={onRefresh} disabled={loading || refreshing} aria-label={t('刷新统计', 'Refresh statistics')}><RefreshCw size={16} className={refreshing ? 'animate-spin' : ''} /></button><button type="button" className="career-export" onClick={exportCsv} disabled={!dataReady}>{exported ? <Check size={15} /> : <ArrowDownToLine size={15} />}{exported ? t('已导出', 'Exported') : t('导出记录', 'Export records')}</button></div>
      </header>

      <div className="career-toolbar">
        <div className="career-segmented" role="group" aria-label={t('统计时间范围', 'Statistics period')}>{(Object.keys(labels) as StatisticsRange[]).map((range) => <button type="button" key={range} aria-pressed={filters.range === range} onClick={() => setRange(range)}>{labels[range]}</button>)}</div>
        <div className="career-selectors"><label><Plane size={14} /><select aria-label={t('筛选机型', 'Filter aircraft')} value={filters.aircraft} onChange={(event) => setFilters((value) => ({ ...value, aircraft: event.target.value }))}><option value="all">{t('全部机型', 'All aircraft')}</option>{aircraft.map((key) => <option key={key} value={key}>{key === 'UNKNOWN' ? t('未知机型', 'Unknown aircraft') : key}</option>)}</select></label><label><select aria-label={t('统计记录状态', 'Report status')} value={filters.acceptedOnly ? 'accepted' : 'all'} onChange={(event) => setFilters((value) => ({ ...value, acceptedOnly: event.target.value === 'accepted' }))}><option value="accepted">{t('仅已认可', 'Accepted only')}</option><option value="all">{t('全部记录', 'All reports')}</option></select></label><span className="career-timezone">UTC</span></div>
      </div>
      {filters.range === 'custom' && <div className="career-custom-range"><label>{t('开始日期', 'Start date')}<input type="date" onInput={(event) => { const from = event.currentTarget.value; setFilters((value) => ({ ...value, from })); }} value={filters.from} max={filters.to || undefined} onChange={(event) => setFilters((value) => ({ ...value, from: event.target.value }))} /></label><span>—</span><label>{t('结束日期', 'End date')}<input type="date" onInput={(event) => { const to = event.currentTarget.value; setFilters((value) => ({ ...value, to })); }} value={filters.to} min={filters.from || undefined} onChange={(event) => setFilters((value) => ({ ...value, to: event.target.value }))} /></label>{invalidRange && <span role="alert">{t('请填写完整日期，结束日期不能早于开始日期。', 'Enter both dates; the end must not precede the start.')}</span>}</div>}

      <div className="career-context"><span>{pilotName} <i>/</i> {rangeDescription}</span><span>{t('已载入', 'Loaded')} {number(archive.length)} {t('份记录', 'reports')}{pending > 0 && filters.acceptedOnly ? ` · ${number(pending)} ${t('份未认可记录未计入', 'non-accepted excluded')}` : ''}</span></div>
      {error && <div className="career-notice is-error" role="alert"><Info size={16} /><span>{t('历史记录读取失败。', 'Could not load flight history.')} {source === 'live' && archive.length ? t('当前保留上次成功读取的数据。', 'Showing the last successfully loaded archive.') : t('请刷新重试。', 'Please retry.')}<details><summary>{t('错误详情', 'Error details')}</summary>{error}</details></span><button type="button" onClick={onRefresh} disabled={loading || refreshing}>{t('重试', 'Retry')}</button></div>}
      {refreshing && <div className="career-notice" role="status"><RefreshCw size={15} /><span>{t('正在同步完整飞行生涯', 'Syncing your complete history')}{progress ? ` · ${number(progress.loaded)}${progress.total != null ? ` / ${number(progress.total)}` : ''}` : ''}</span></div>}

      {loading ? <div className="career-loading" role="status"><Compass size={34} /><h2>{t('正在整理你的飞行生涯', 'Assembling your flight career')}</h2><p>{progress ? `${number(progress.loaded)}${progress.total != null ? ` / ${number(progress.total)}` : ''} ${t('份记录', 'reports')}` : t('正在读取历史航班…', 'Reading flight history…')}</p><div className="career-loading-track"><i /></div></div> : !dataReady ? <div className="career-empty"><Compass size={40} /><span className="career-eyebrow">YOUR STORY STARTS HERE</span><h2>{invalidRange ? t('调整一下日期范围', 'Adjust your date range') : archive.length ? t('这段旅程，还没有记录。', 'No flights in this view yet.') : error ? t('暂时无法展开你的生涯', 'Your career is temporarily unavailable') : t('你的第一段旅程，值得期待。', 'Your first chapter is still ahead.')}</h2><p>{archive.length ? t('试试其他时间、机型或记录状态。', 'Try another period, aircraft, or report status.') : t('真实的飞行记录同步后，时长、足迹与成长会在这里逐渐展开。', 'As your flight records arrive, your time, destinations, and progress will appear here.')}</p>{archive.length > 0 && <button type="button" className="career-export" onClick={reset}>{t('重置筛选', 'Reset filters')}</button>}</div> : <>
        <section className="career-hero">
          <button type="button" className="career-hero-primary" disabled={!stats.flightTime.count} onClick={() => inspect(t('飞行时长', 'Flight time'), filtered.filter((flight) => validMetric(flight.flightLengthSeconds)))}>
            <span className="career-eyebrow"><Clock3 size={14} /> {t('积累在天空的时间', 'TIME COLLECTED IN THE SKY')}</span><div className="career-hero-number">{hours(stats.flightTime.total)}<span>h</span></div><p>{stats.flightTime.total == null ? t('暂无有效飞行时长', 'Flight duration unavailable') : `${t('相当于', 'Equivalent to')} ${number(stats.flightTime.total / 86400, 1)} ${t('天空日', 'days in the sky')}`}<ArrowRight size={16} /></p><small>{stats.flightTime.count} / {filtered.length} {t('班有时长数据', 'flights with duration')}</small>
          </button>
          <div className="career-hero-metrics">{overviewItems.map((item) => <button type="button" key={item.label} disabled={!item.flights.length} onClick={() => inspect(item.label, item.flights)}><span className="career-metric-label"><item.icon size={15} />{item.label}</span><strong>{item.value}<small>{item.unit}</small></strong><span className="career-metric-caption">{item.sub}</span></button>)}</div>
        </section>

        <nav className="career-section-nav" aria-label={t('统计章节', 'Statistics sections')}>{[['rhythm', t('飞行节奏', 'Rhythm')], ['preferences', t('飞行偏好', 'Preferences')], ['performance', t('表现与纪录', 'Performance & records')]].map(([key, label], index) => <button type="button" key={key} onClick={() => jumpTo(key)}><span>0{index + 1}</span>{label}<ArrowRight size={13} /></button>)}</nav>

        <div className="career-grid" ref={(element) => { sectionRefs.current.rhythm = element; }}>
          <article className="career-card career-calendar-card">
            <SectionTitle index="01 / FLIGHT RHYTHM" title={t('把飞过的日子，点亮。', 'A year, lit up by flight.')} subtitle={`${t('按历史记录日期 · UTC', 'By historical record date · UTC')} · ${calendarGroups.length} ${t('个活跃日', 'active days')}`} action={<div className="career-year-picker"><button type="button" aria-label={t('上一年', 'Previous year')} disabled={year <= Math.min(currentYear, ...availableYears)} onClick={() => setCalendarYear(year - 1)}><ChevronLeft size={16} /></button><select aria-label={t('飞行日历年份', 'Calendar year')} value={year} onChange={(event) => setCalendarYear(Number(event.target.value))}>{[...new Set([year, currentYear, ...availableYears])].sort((a, b) => b - a).map((value) => <option key={value} value={value}>{value}</option>)}</select><button type="button" aria-label={t('下一年', 'Next year')} disabled={year >= Math.max(currentYear, ...availableYears)} onClick={() => setCalendarYear(year + 1)}><ChevronRight size={16} /></button></div>} />
            <div className="career-calendar-scroll"><div className="career-calendar-months">{Array.from({ length: 12 }, (_, index) => <span key={index}>{new Date(Date.UTC(year, index, 1)).toLocaleDateString(locale, { month: 'short', timeZone: 'UTC' })}</span>)}</div><div className="career-calendar-body"><div className="career-week-labels"><span>{t('一', 'M')}</span><span>{t('三', 'W')}</span><span>{t('五', 'F')}</span><span>{t('日', 'S')}</span></div><div className="career-calendar" style={{ gridTemplateColumns: `repeat(${calendar.length / 7}, minmax(0, 1fr))` }}>{calendar.map((day) => {
              const group = day.group;
              const amount = group ? calendarMetric === 'count' ? group.flights.length : group.seconds / 3600 : 0;
              const level = amount > 0 ? Math.max(1, Math.ceil(amount / calendarMax * 4)) : 0;
              const available = day.inYear && parseDay(day.key)! <= now && (filters.range === 'career' || Boolean(bounds && parseDay(day.key)! >= bounds.start && parseDay(day.key)! < bounds.end));
              const label = `${day.key} · ${group?.flights.length ?? 0} ${t('班', 'flights')} · ${hours(group ? group.secondsCount ? group.seconds : null : 0)} h`;
              return <button type="button" key={day.key} className={`career-day level-${level}${!day.inYear ? ' is-padding' : ''}${!available ? ' is-outside' : ''}`} disabled={!available || !group} aria-label={label} title={label} onClick={() => group && inspect(day.key, group.flights)} />;
            })}</div></div></div>
            <footer className="career-calendar-footer"><div className="career-text-toggle"><button type="button" aria-pressed={calendarMetric === 'count'} onClick={() => setCalendarMetric('count')}>{t('架次', 'Flights')}</button><button type="button" aria-pressed={calendarMetric === 'hours'} onClick={() => setCalendarMetric('hours')}>{t('时长', 'Hours')}</button></div><div className="career-calendar-legend"><span>{t('少', 'Less')}</span>{[0, 1, 2, 3, 4].map((level) => <i key={level} className={`level-${level}`} />)}<span>{t('多', 'More')}</span></div></footer>
          </article>
          <article className="career-card career-insight-card"><span className="career-eyebrow"><Sparkles size={14} /> YOUR FLIGHT SIGNATURE</span><h2>{topAircraft ? `${topAircraft.key} ${t('是你的熟悉座驾。', 'feels like home.')}` : t('你的飞行风格正在成形。', 'Your signature is taking shape.')}</h2><p>{topAircraft ? `${t('所选记录中，', 'In this view, ')}${share(topAircraft.flights.length, filtered.length)}% ${t('的航班由它完成，累计', 'of flights used this aircraft, collecting')} ${hours(topAircraft.secondsCount ? topAircraft.seconds : null)} h。` : t('更多飞行，会留下更鲜明的个人印记。', 'Each new flight adds another detail to your story.')}</p><div className="career-signature-facts"><button type="button" disabled={!longestGroup} onClick={() => longestGroup && inspect(durationLabels[longestGroup.key][0], longestGroup.flights)}><Route size={16} /><span>{t('航段偏好', 'Preferred stage')}</span><b>{longestGroup ? durationLabels[longestGroup.key][0] : '—'}</b></button><button type="button" disabled={!weekend} onClick={() => inspect(t('周末飞行', 'Weekend flights'), [...stats.weekdays[5], ...stats.weekdays[6]])}><CalendarDays size={16} /><span>{t('周末飞行占比', 'Weekend share')}</span><b>{stats.dated.length ? `${share(weekend, stats.dated.length)}%` : '—'}</b></button><button type="button" disabled={!mostUsed} onClick={() => mostUsed && inspect(mostUsed.key, mostUsed.flights)}><MapPin size={16} /><span>{t('最熟悉的航线', 'Familiar route')}</span><b>{mostUsed?.key ?? '—'}</b></button></div><span className="career-fine-print">{t('根据当前筛选生成，每一项都可追溯。', 'Based on this view. Every insight traces back to flights.')}</span></article>
        </div>

        <div className="career-grid" ref={(element) => { sectionRefs.current.preferences = element; }}>
          <article className="career-card"><SectionTitle index="02 / FLIGHT ACTIVITY" title={t('飞行的节奏', 'Your flying rhythm')} subtitle={trend.yearly ? t('按年汇总 · 点击柱形查看航班', 'By year · select a bar to explore flights') : t('按月汇总 · 点击柱形查看航班', 'By month · select a bar to explore flights')} action={<select className="career-chart-select" aria-label={t('趋势指标', 'Trend metric')} value={trendMetric} onChange={(event) => setTrendMetric(event.target.value as typeof trendMetric)}><option value="hours">{t('时长 / h', 'Duration / h')}</option><option value="count">{t('架次', 'Flights')}</option><option value="distance">{t('航程 / NM', 'Distance / NM')}</option></select>} />
            {present && stats.dated.length ? <><div className="career-chart"><ResponsiveContainer width="100%" height="100%" minWidth={0} initialDimension={{ width: 600, height: 210 }}><BarChart data={trend.points} margin={{ top: 12, right: 6, left: -17, bottom: 0 }} accessibilityLayer><CartesianGrid stroke="#303232" vertical={false} strokeDasharray="3 5" /><XAxis dataKey="key" tick={{ fill: '#a0a0a0', fontSize: 10 }} tickFormatter={(value: string) => trend.yearly ? value : value.slice(2).replace('-', '/')} axisLine={false} tickLine={false} minTickGap={16} /><YAxis tick={{ fill: '#888888', fontSize: 10 }} axisLine={false} tickLine={false} allowDecimals={trendMetric !== 'count'} /><Tooltip cursor={{ fill: '#ffffff06' }} contentStyle={{ background: '#161616', border: '1px solid #2a2b2b', borderRadius: 6, fontSize: 12 }} formatter={(value) => [number(Number(value), trendMetric === 'hours' ? 1 : 0), trendMetric === 'hours' ? 'h' : trendMetric === 'distance' ? 'NM' : t('班', 'flights')]} /><Bar dataKey={trendMetric} activeBar={{ fill: '#ff6363' }} fill="#b97378" radius={[3, 3, 0, 0]} maxBarSize={36} isAnimationActive={false} cursor="pointer" onClick={(entry) => { const group = entry.payload as typeof trend.points[number] | undefined; if (group) inspect(group.key, group.flights); }} /></BarChart></ResponsiveContainer></div><details className="career-data-table"><summary>{t('查看逐期数据', 'View period data')}</summary><div>{trend.points.map((point) => <button type="button" key={point.key} disabled={!point.flights.length} onClick={() => inspect(point.key, point.flights)}><b>{point.key}</b><span>{point.count} {t('班', 'flights')}</span><span>{point.hours == null ? '—' : number(point.hours, 1)} h</span><span>{point.distance == null ? '—' : number(point.distance)} NM</span></button>)}</div></details></> : <EmptyChart>{t('缺少记录日期，暂不能绘制趋势。', 'Dates are required to plot a trend.')}</EmptyChart>}
          </article>
          <article className="career-card"><SectionTitle index="03 / AIRCRAFT COLLECTION" title={t('你的机型收藏', 'Aircraft in your story')} subtitle={`${stats.aircraft.filter((group) => group.key !== 'UNKNOWN').length} ${t('种机型 · 按架次排序', 'aircraft types · ranked by flights')}`} action={<Plane size={22} className="career-heading-icon" />} /><RankedRows groups={stats.aircraft.slice(0, 5)} total={filtered.length} onInspect={inspect} unknownLabel={t('未知机型', 'Unknown aircraft')} />{stats.aircraft.length > 5 && <details className="career-data-table"><summary>{t('查看其余机型', 'More aircraft')}</summary><RankedRows groups={stats.aircraft.slice(5)} total={filtered.length} onInspect={inspect} unknownLabel={t('未知机型', 'Unknown aircraft')} /></details>}</article>
        </div>

        <div className="career-grid career-grid-balanced">
          <article className="career-card"><SectionTitle index="04 / FAMILIAR CONNECTIONS" title={t('熟悉的天空', 'Familiar connections')} subtitle={t('最常飞的定向航线 · 往返分别统计', 'Most flown routes · each direction counts separately')} />{stats.routes.length ? <RankedRows groups={stats.routes.slice(0, 5)} total={filtered.length} onInspect={inspect} unknownLabel="" /> : <EmptyChart>{t('补齐起降机场后，这里将展示你的常飞航线。', 'Departure and arrival airports are needed for route statistics.')}</EmptyChart>}</article>
          <article className="career-card"><SectionTitle index="05 / YOUR PREFERRED PACE" title={t('旅程的长度', 'How far a day takes you')} subtitle={t('按实际飞行时长划分 · 点击查看航班', 'Grouped by flight duration · select to explore')} /><div className="career-duration-strip">{['short', 'medium', 'long', 'unknown'].map((key, index) => { const group = stats.durations.find((item) => item.key === key); return group && <button type="button" key={key} style={{ ...tint(colors[index]), flex: group.flights.length }} onClick={() => inspect(durationLabels[key][0], group.flights)} aria-label={`${durationLabels[key][0]} ${group.flights.length}`} title={`${durationLabels[key][0]} ${share(group.flights.length, filtered.length)}%`}><span>{share(group.flights.length, filtered.length) >= 12 ? `${share(group.flights.length, filtered.length)}%` : ''}</span></button>; })}</div><div className="career-duration-legend">{['short', 'medium', 'long', 'unknown'].map((key, index) => { const group = stats.durations.find((item) => item.key === key); if (key === 'unknown' && !group) return null; return <button type="button" key={key} disabled={!group} onClick={() => group && inspect(durationLabels[key][0], group.flights)} style={tint(colors[index])}><i /><span><b>{durationLabels[key][0]}</b><small>{durationLabels[key][1]}</small></span><strong>{group?.flights.length ?? 0}<small>{t('班', 'flights')}</small></strong></button>; })}</div><div className="career-weekdays"><span>{t('一周里的飞行', 'YOUR FLYING WEEK')}</span><div>{stats.weekdays.map((rows, index) => <button type="button" key={index} disabled={!rows.length} aria-label={`${t('星期', 'Weekday')} ${index + 1} · ${rows.length} ${t('班', 'flights')}`} title={`${rows.length} ${t('班', 'flights')}`} onClick={() => inspect(`${t('星期', 'Weekday')} ${index + 1}`, rows)}><i style={{ height: `${Math.max(3, rows.length / Math.max(1, ...stats.weekdays.map((day) => day.length)) * 44)}px` }} /><small>{t('一二三四五六日'[index], ['M', 'T', 'W', 'T', 'F', 'S', 'S'][index])}</small></button>)}</div></div></article>
        </div>

        <div className="career-grid" ref={(element) => { sectionRefs.current.performance = element; }}>
          <article className="career-card"><SectionTitle index="06 / PERSONAL PROGRESS" title={t('和过去的自己对话', 'A conversation with your past self')} subtitle={t('有效评分与最近 10 班移动平均', 'Valid scores and a rolling average of up to 10 flights')} action={<Activity size={21} className="career-heading-icon" />} /><div className="career-performance-metrics"><button type="button" disabled={!stats.scoreCount} onClick={() => inspect(t('有效评分航班', 'Scored flights'), filtered.filter(validScore))}><span>{t('平均评分', 'Average score')}</span><strong>{stats.scoreAverage == null ? '—' : number(stats.scoreAverage, 1)}</strong><small>{stats.scoreCount} {t('个有效样本', 'valid samples')}</small></button><div><span>{t('最近 10 班变化', 'Last 10 vs previous 10')}</span><strong className={scoreDelta != null && scoreDelta > 0 ? 'is-emphasis' : ''}>{scoreDelta == null ? '—' : `${scoreDelta > 0 ? '+' : ''}${number(scoreDelta, 1)}`}</strong><small>{t('至少需要 20 班有效评分', 'Requires 20 dated, scored flights')}</small></div><button type="button" disabled={!stats.landings.length} onClick={() => inspect(t('有接地数据的航班', 'Flights with landing data'), stats.landings)}><span>{t('接地率绝对值中位数', 'Median absolute landing rate')}</span><strong>{stats.medianLanding == null ? '—' : number(stats.medianLanding)}<small>fpm</small></strong><small>{stats.landings.length} {t('个有效样本', 'valid samples')}</small></button></div>
            {present && stats.scorePoints.length ? <div className="career-chart career-score-chart"><ResponsiveContainer width="100%" height="100%" minWidth={0} initialDimension={{ width: 600, height: 210 }}><LineChart data={stats.scorePoints} margin={{ top: 12, right: 10, left: -17, bottom: 0 }} accessibilityLayer><CartesianGrid stroke="#303232" vertical={false} strokeDasharray="3 5" /><XAxis dataKey="index" tick={{ fill: '#888888', fontSize: 10 }} tickLine={false} axisLine={false} minTickGap={35} /><YAxis domain={[0, 100]} tick={{ fill: '#888888', fontSize: 10 }} tickLine={false} axisLine={false} /><Tooltip contentStyle={{ background: '#161616', border: '1px solid #2a2b2b', borderRadius: 6, fontSize: 12 }} labelFormatter={(index) => stats.scorePoints[Number(index) - 1]?.date ?? String(index)} formatter={(value, name) => [number(Number(value), 1), name === 'average' ? t('移动平均', 'Rolling average') : t('单班评分', 'Flight score')]} /><Line type="linear" dataKey="score" stroke="#8fa6bf" strokeOpacity={0.65} strokeWidth={1} dot={stats.scorePoints.length < 40 ? { r: 2, fill: '#8fa6bf' } : false} isAnimationActive={false} /><Line type="monotone" dataKey="average" stroke="#ff8585" strokeWidth={2} dot={false} isAnimationActive={false} /></LineChart></ResponsiveContainer></div> : <EmptyChart>{t('评分完成且有记录日期后，成长曲线会在这里出现。', 'Completed scores with record dates will appear here.')}</EmptyChart>}
            <div className="career-chart-legend"><span><i style={{ background: '#8fa6bf' }} />{t('单班评分', 'Flight score')}</span><span><i style={{ background: '#ff8585' }} />{t('移动平均', 'Rolling average')}</span></div><p className="career-fine-print">{t('接地率不单独代表着陆质量。评分可能受机型、任务和评分规则影响；选择同一机型更便于观察。', 'Landing rate alone does not measure landing quality. Aircraft, missions and scoring rules affect scores; filter to one aircraft for context.')}</p>
          </article>
          <article className="career-card career-records"><SectionTitle index="07 / MOMENTS TO KEEP" title={t('值得记住的起落', 'Flights worth remembering')} subtitle={filters.range === 'career' ? t('当前机型与状态范围内的生涯纪录', 'Career records within the selected aircraft and status') : t('所选时间范围内的飞行纪录', 'Flight records within the selected period')} action={<Trophy size={22} className="career-heading-icon" />} />{[
              { icon: Compass, label: t('最早记录', 'Earliest record'), flight: stats.first, value: stats.first ? utcDay(recordTime(stats.first)!) : '—', caption: stats.first ? routeKey(stats.first) : null },
              { icon: Globe2, label: t('飞得最远', 'Farthest flight'), flight: stats.longest, value: stats.longest ? `${number(stats.longest.flightDistanceNm!)} NM` : '—', caption: stats.longest ? routeKey(stats.longest) : null },
              { icon: Clock3, label: t('最长飞行', 'Longest flight'), flight: stats.endurance, value: stats.endurance ? `${hours(stats.endurance.flightLengthSeconds)} h` : '—', caption: stats.endurance ? routeKey(stats.endurance) : null },
              { icon: CalendarDays, label: t('最活跃的一天', 'Busiest day'), flight: stats.busiestDay?.flights[0] ?? null, value: stats.busiestDay ? `${stats.busiestDay.flights.length} ${t('班', 'flights')}` : '—', caption: stats.busiestDay?.key, group: stats.busiestDay?.flights },
            ].map((item) => <button type="button" className="career-record" key={item.label} disabled={!item.flight} onClick={() => item.flight && inspect(item.label, item.group ?? [item.flight])}><span className="career-record-icon"><item.icon size={18} /></span><span><small>{item.label}</small><b>{item.value}</b><em>{item.caption ?? t('暂无有效数据', 'No valid data')}</em></span><ArrowRight size={15} /></button>)}<div className="career-records-footer"><span className="career-status-dot" />{t('下一次飞行，可能就是新的纪录。', 'Your next flight could be a new personal record.')}</div></article>
        </div>

        <details className="career-methodology"><summary><Info size={15} />{t('这些数字是怎样计算的？', 'How are these numbers calculated?')}<span>{t('数据口径与覆盖', 'Methodology & coverage')}</span></summary><div><p>{t('所有图表来自完整分页读取的航班记录，统一使用当前日期、机型和状态筛选。默认仅统计状态为 ACCEPTED 的记录，全部记录模式会包含待审核、拒绝和状态未知的记录。', 'Charts use the fully paginated flight archive and the current period, aircraft and status filters. Accepted-only includes ACCEPTED reports; all-reports also includes pending, rejected and unknown statuses.')}</p><p>{t('日历、趋势和星期分布使用 UTC 历史记录日期，优先使用来源时间，缺失时使用创建时间；这些日期不一定是起飞日期。不据此推断起飞时段或日夜飞行。时长按记录整体归入对应日期，不做跨日拆分。', 'Calendar, trends and weekdays use the UTC source record date, falling back to creation date. This may differ from takeoff. Whole-flight durations are assigned to the record date, without splitting across midnight or inferring day/night flying.')}</p><p>{t('空中时长与轮挡时长分别计算；缺失字段不按零处理，也不使用轮挡时长替代空中时长。航程采用接口返回值，部分历史记录可能是机场间估算距离。机场数对起点与终点去重，往返航线分别计数。', 'Flight and block durations are separate. Missing values are excluded rather than treated as zero or substituted. Distances use API values, which may be airport-to-airport estimates for historical reports. Airports are deduplicated and route directions count separately.')}</p><p>{t('评分仅计入状态为 complete 且分值在 0–100 的记录。趋势排除缺少日期的记录。均值变化仅用于个人观察，不等同于专业信誉 RP，也不保证不同历史评分规则可比。', 'Scores require complete status and a value from 0–100. Trends exclude undated reports. Changes are descriptive, are separate from professional reputation (RP), and may span different historical scoring rules.')}</p><div className="career-coverage"><span>{t('飞行时长覆盖', 'Duration coverage')}<b>{stats.flightTime.count} / {filtered.length}</b></span><span>{t('航程覆盖', 'Distance coverage')}<b>{stats.distance.count} / {filtered.length}</b></span><span>{t('日期缺失', 'Missing dates')}<b>{stats.undatedCount}</b></span><span>{t('轮挡时长', 'Block time')}<b>{hours(stats.blockTime.total)} h</b></span></div></div></details>
        <footer className="career-footer"><span>CIALLO ACARS <i>/</i> YOUR CAREER, IN PERSPECTIVE</span><button type="button" onClick={() => scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' })}>{t('回到顶部', 'Back to top')} ↑</button></footer>
      </>}
    </div>
  </section>;
}
