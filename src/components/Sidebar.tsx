import { useEffect, useState } from 'react';
import { NavLink } from 'react-router-dom';
import { Home, LayoutDashboard, Radio, Settings, ScrollText } from 'lucide-react';
import { getVersion } from '@tauri-apps/api/app';
import { cn } from '@/lib/utils';
import { useAuthStore } from '@/stores/auth';

export function Sidebar() {
  const [appVersion, setAppVersion] = useState('0.0.0');
  const pilotUsername = useAuthStore((state) => state.pilot?.username ?? null);
  const normalizedPilotUsername = pilotUsername?.trim().toUpperCase() ?? '';
  const canUseHomeV2 = normalizedPilotUsername === 'CCA0002' || normalizedPilotUsername === 'SAKANARCHE';

  useEffect(() => {
    let cancelled = false;

    const run = async () => {
      try {
        const version = await getVersion();
        if (!cancelled && version.trim()) {
          setAppVersion(version.trim());
        }
      } catch {
        if (!cancelled) {
          setAppVersion('0.0.0');
        }
      }
    };

    void run();
    return () => {
      cancelled = true;
    };
  }, []);

  const navItems = [
    { to: '/', icon: Home, label: '主页' },
    ...(canUseHomeV2 ? [{ to: '/home-v2', icon: LayoutDashboard, label: '新主页' }] : []),
    { to: '/acars', icon: Radio, label: 'ACARS' },
    { to: '/pireps', icon: ScrollText, label: 'PIREPs' },
    { to: '/settings', icon: Settings, label: '设置' },
  ];

  return (
    <aside className="flex w-[72px] flex-col bg-[#101010] shadow-[inset_-1px_0_0_rgba(255,255,255,0.04)]">
      <div className="flex h-16 items-center justify-center">
        <div className="flex h-9 w-9 items-center justify-center rounded-[10px] bg-[#191919] shadow-[0_10px_24px_rgba(0,0,0,0.22),inset_0_1px_0_rgba(255,255,255,0.03)]">
          <span className="font-mono text-[11px] uppercase tracking-[0.24em] text-[#e5e7eb]">CA</span>
        </div>
      </div>

      <nav className="flex flex-1 flex-col items-center gap-2 px-0 py-4">
        {navItems.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.to === '/'}
            title={item.label}
            className={({ isActive }) =>
              cn(
                'flex h-11 w-11 items-center justify-center rounded-[10px] text-[#7e8794]',
                isActive
                  ? 'bg-[#1a1a1a] text-[#e5e7eb] shadow-[0_8px_20px_rgba(0,0,0,0.18),inset_0_0_0_1px_rgba(255,255,255,0.05)]'
                  : 'bg-transparent hover:bg-white/[0.03] hover:text-[#e5e7eb]'
              )
            }
          >
            <item.icon className="h-4 w-4 flex-shrink-0" />
          </NavLink>
        ))}
      </nav>

      <div className="flex justify-center px-0 py-4">
        <div className="font-mono text-[10px] uppercase tracking-[0.22em] text-[#6b7280]">v{appVersion}</div>
      </div>
    </aside>
  );
}
