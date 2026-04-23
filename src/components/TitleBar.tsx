import { getCurrentWindow } from '@tauri-apps/api/window';
import { Minus, X } from 'lucide-react';

export function TitleBar() {
  const handleMouseDown = async (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    const appWindow = getCurrentWindow();
    await appWindow.startDragging();
  };

  const handleMinimize = async (e: React.MouseEvent) => {
    e.stopPropagation();
    const appWindow = getCurrentWindow();
    await appWindow.minimize();
  };

  const handleClose = async (e: React.MouseEvent) => {
    e.stopPropagation();
    const appWindow = getCurrentWindow();
    await appWindow.close();
  };

  return (
    <div
      onMouseDown={handleMouseDown}
      className="flex h-10 items-center justify-between bg-[#101010] px-3 select-none cursor-default shadow-[inset_0_-1px_0_rgba(255,255,255,0.04)]"
    >
      <div className="pointer-events-none flex items-center gap-3">
        <span className="font-mono text-[11px] uppercase tracking-[0.33em] text-[#d8dbe2]">Ciallo ACARS</span>
        <span className="h-3 w-px bg-white/[0.05]" />
        <span className="text-[11px] tracking-[0.05em] text-[#6b7280]">Developer Version</span>
      </div>

      <div className="flex items-center gap-1">
        <button
          onMouseDown={(e) => e.stopPropagation()}
          onClick={handleMinimize}
          className="flex h-7 w-7 items-center justify-center rounded-[8px] border border-transparent text-[#7f8793] hover:bg-white/[0.03] hover:text-[#e5e7eb]"
        >
          <Minus className="h-3.5 w-3.5" />
        </button>
        <button
          onMouseDown={(e) => e.stopPropagation()}
          onClick={handleClose}
          className="flex h-7 w-7 items-center justify-center rounded-[8px] border border-transparent text-[#7f8793] hover:bg-white/[0.03] hover:text-[#f2d4d4]"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}
