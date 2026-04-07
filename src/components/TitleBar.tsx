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
      className="h-8 bg-white border-b border-gray-200 flex items-center justify-between px-3 select-none cursor-default"
    >
      <span className="text-xs font-medium text-gray-700 pointer-events-none">CIALLO ACARS</span>

      <div className="flex items-center gap-1">
        <button
          onMouseDown={(e) => e.stopPropagation()}
          onClick={handleMinimize}
          className="w-8 h-6 flex items-center justify-center hover:bg-gray-100 rounded transition-colors"
        >
          <Minus className="w-3.5 h-3.5 text-gray-600" />
        </button>
        <button
          onMouseDown={(e) => e.stopPropagation()}
          onClick={handleClose}
          className="w-8 h-6 flex items-center justify-center hover:bg-red-500 hover:text-white rounded transition-colors"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}

