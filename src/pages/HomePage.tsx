import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { cn } from '@/lib/utils';
import { Plane, ArrowRight } from 'lucide-react';
import { useSimConnectStore } from '@/stores/simconnect';
import { useFlightStore } from '@/stores/flight';

function getGreeting() {
  const h = new Date().getHours();
  if (h < 12) return '早上好';
  if (h < 18) return '下午好';
  return '晚上好';
}

const QUOTES = [
  '飞行是人类最接近自由的方式。',
  '每一次起飞，都是一次新的开始。',
  '云端之上，心无旁骛。',
  '高度不是距离，而是视野。',
  '蓝天之下，万物皆小。',
];

// Mock flight data
const MOCK_FLIGHTS: Record<string, { fn: string; dep: string; arr: string; status: 'completed' | 'diverted' }[]> = {
  '2026-04-01': [{ fn: 'CA1234', dep: 'ZBAA', arr: 'ZSPD', status: 'completed' }],
  '2026-04-03': [{ fn: 'MU5678', dep: 'ZSPD', arr: 'ZGGG', status: 'completed' }],
  '2026-04-05': [{ fn: 'CZ9012', dep: 'ZGGG', arr: 'ZBAA', status: 'diverted' }],
  '2026-04-07': [{ fn: 'CA4321', dep: 'ZBAA', arr: 'ZUUU', status: 'completed' }],
};

// Mock dispatched (upcoming) flights
const MOCK_DISPATCHED: { fn: string; dep: string; arr: string; date: string; aircraft: string }[] = [];

function CalendarView() {
  const today = new Date();
  const year = today.getFullYear();
  const month = today.getMonth();

  const days = useMemo(() => {
    const firstDay = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const cells: (number | null)[] = Array(firstDay).fill(null);
    for (let i = 1; i <= daysInMonth; i++) cells.push(i);
    return cells;
  }, [year, month]);

  const monthName = today.toLocaleString('zh-CN', { month: 'long', year: 'numeric' });

  return (
    <div className="bg-white rounded-2xl border border-gray-200 p-5 flex-1 min-w-0">
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-sm font-semibold text-gray-900">{monthName}飞行记录</h2>
        <span className="text-xs text-gray-400">共 {Object.values(MOCK_FLIGHTS).flat().length} 次飞行</span>
      </div>

      <div className="grid grid-cols-7 gap-0.5 mb-1">
        {['日', '一', '二', '三', '四', '五', '六'].map(d => (
          <div key={d} className="text-center text-xs text-gray-400 py-1">{d}</div>
        ))}
      </div>

      <div className="grid grid-cols-7 gap-0.5">
        {days.map((day, i) => {
          if (!day) return <div key={i} />;
          const key = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
          const flights = MOCK_FLIGHTS[key];
          const isToday = day === today.getDate();

          return (
            <div
              key={i}
              className={cn(
                'relative aspect-square flex flex-col items-center justify-start pt-1 rounded-lg text-sm transition-colors',
                isToday ? 'bg-blue-50' : flights ? 'hover:bg-gray-50 cursor-pointer' : 'cursor-default'
              )}
            >
              <span className={cn(
                'text-xs font-medium leading-none',
                isToday ? 'text-[#3370FF]' : 'text-gray-700'
              )}>
                {day}
              </span>
              {flights && (
                <div className="mt-0.5 flex flex-col gap-0.5 w-full px-0.5">
                  {flights.map((f, j) => (
                    <div
                      key={j}
                      className={cn(
                        'text-[8px] leading-tight rounded px-0.5 py-0.5 truncate font-medium text-center',
                        f.status === 'completed'
                          ? 'bg-blue-100 text-blue-700'
                          : 'bg-orange-100 text-orange-700'
                      )}
                    >
                      {f.fn}
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function DispatchedFlights() {
  return (
    <div className="bg-white rounded-2xl border border-gray-200 p-5 w-72 flex-shrink-0 flex flex-col">
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-sm font-semibold text-gray-900">已签派航班</h2>
        <span className="text-xs text-gray-400">{MOCK_DISPATCHED.length} 个</span>
      </div>

      {MOCK_DISPATCHED.length === 0 ? (
        <div className="flex-1 flex flex-col items-center justify-center text-center py-8">
          <div className="w-10 h-10 rounded-full bg-gray-100 flex items-center justify-center mb-3">
            <Plane className="w-5 h-5 text-gray-400" />
          </div>
          <p className="text-sm text-gray-500 font-medium">暂无签派航班</p>
          <p className="text-xs text-gray-400 mt-1">签派后将在此显示</p>
        </div>
      ) : (
        <div className="space-y-2">
          {MOCK_DISPATCHED.map((f, i) => (
            <div key={i} className="flex items-center gap-3 p-3 rounded-xl bg-gray-50 hover:bg-gray-100 transition-colors cursor-pointer">
              <div className="w-8 h-8 rounded-lg bg-blue-50 flex items-center justify-center flex-shrink-0">
                <Plane className="w-4 h-4 text-[#3370FF]" />
              </div>
              <div className="min-w-0">
                <div className="text-sm font-semibold text-gray-900">{f.fn}</div>
                <div className="text-xs text-gray-500">{f.dep} → {f.arr}</div>
              </div>
              <div className="ml-auto text-right flex-shrink-0">
                <div className="text-xs text-gray-400">{f.date}</div>
                <div className="text-xs text-gray-500">{f.aircraft}</div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function QuickStart() {
  const navigate = useNavigate();
  const { status, connect } = useSimConnectStore();
  const { startFlight } = useFlightStore();
  const [form, setForm] = useState({ dep: '', arr: '', cruiseAlt: '' });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleStart = async () => {
    if (!form.dep || !form.arr || !form.cruiseAlt) {
      setError('请填写所有字段');
      return;
    }

    setLoading(true);
    setError('');

    try {
      // Connect to SimConnect if not already connected
      if (status !== 'connected') {
        await connect();
      }

      // Start flight tracking
      await startFlight({
        flightNumber: `${form.dep}${form.arr}`,
        departureIcao: form.dep.toUpperCase(),
        arrivalIcao: form.arr.toUpperCase(),
        plannedCruiseAltitude: parseFloat(form.cruiseAlt),
      });

      // Navigate to ACARS page
      navigate('/acars');
    } catch (err) {
      setError(`连接失败: ${String(err)}`);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="bg-gradient-to-br from-blue-50 to-white rounded-2xl border border-blue-100 p-5 w-72 flex-shrink-0">
      <div className="flex items-center gap-2 mb-4">
        <div className="w-8 h-8 rounded-lg bg-[#3370FF] flex items-center justify-center">
          <Plane className="w-4 h-4 text-white" />
        </div>
        <h2 className="text-sm font-semibold text-gray-900">快速开始</h2>
      </div>

      <div className="space-y-3">
        <div>
          <label className="block text-xs text-gray-600 mb-1">起飞机场</label>
          <input
            type="text"
            value={form.dep}
            onChange={(e) => setForm({ ...form, dep: e.target.value.toUpperCase() })}
            placeholder="ZBAA"
            maxLength={4}
            className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg focus:outline-none focus:border-[#3370FF] transition-colors"
          />
        </div>

        <div>
          <label className="block text-xs text-gray-600 mb-1">落地机场</label>
          <input
            type="text"
            value={form.arr}
            onChange={(e) => setForm({ ...form, arr: e.target.value.toUpperCase() })}
            placeholder="ZSPD"
            maxLength={4}
            className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg focus:outline-none focus:border-[#3370FF] transition-colors"
          />
        </div>

        <div>
          <label className="block text-xs text-gray-600 mb-1">巡航高度 (ft)</label>
          <input
            type="number"
            value={form.cruiseAlt}
            onChange={(e) => setForm({ ...form, cruiseAlt: e.target.value })}
            placeholder="35000"
            className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg focus:outline-none focus:border-[#3370FF] transition-colors"
          />
        </div>

        {error && (
          <div className="text-xs text-red-600 bg-red-50 px-3 py-2 rounded-lg">
            {error}
          </div>
        )}

        <button
          onClick={handleStart}
          disabled={loading}
          className="w-full flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-[#3370FF] rounded-lg hover:bg-blue-600 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {loading ? '连接中...' : '开始飞行'}
          {!loading && <ArrowRight className="w-4 h-4" />}
        </button>
      </div>
    </div>
  );
}

export function HomePage() {
  const greeting = getGreeting();
  const quote = useMemo(() => QUOTES[Math.floor(Math.random() * QUOTES.length)], []);

  return (
    <div className="p-6 h-full flex flex-col">
      <div className="mb-5">
        <h1 className="text-2xl font-semibold text-gray-900">{greeting}</h1>
        <p className="mt-1 text-gray-400 text-sm">{quote}</p>
      </div>

      <div className="flex gap-4 flex-1 min-h-0">
        <CalendarView />
        <div className="flex flex-col gap-4 w-72 flex-shrink-0">
          <QuickStart />
          <DispatchedFlights />
        </div>
      </div>
    </div>
  );
}
