import { NavLink } from 'react-router-dom';
import { Home, Radio, Settings } from 'lucide-react';
import { cn } from '@/lib/utils';

export function Sidebar() {
  const navItems = [
    { to: '/', icon: Home, label: '主页' },
    { to: '/acars', icon: Radio, label: 'ACARS 监控' },
    { to: '/settings', icon: Settings, label: '设置' },
  ];

  return (
    <aside className="w-56 bg-white border-r border-gray-200 flex flex-col">
      <div className="h-12 flex items-center px-4 border-b border-gray-100">
        <span className="text-sm font-semibold text-gray-800">导航</span>
      </div>

      <nav className="flex-1 px-2 py-3 space-y-0.5">
        {navItems.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.to === '/'}
            className={({ isActive }) =>
              cn(
                'flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-colors',
                isActive
                  ? 'bg-blue-50 text-[#3370FF]'
                  : 'text-gray-600 hover:bg-gray-100 hover:text-gray-900'
              )
            }
          >
            <item.icon className="w-4 h-4 flex-shrink-0" />
            <span>{item.label}</span>
          </NavLink>
        ))}
      </nav>

      <div className="px-4 py-3 border-t border-gray-100">
        <div className="text-xs text-gray-400">v0.1.0</div>
      </div>
    </aside>
  );
}
