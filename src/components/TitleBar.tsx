import { getCurrentWindow } from '@tauri-apps/api/window';
import { Maximize2, Minus, X } from 'lucide-react';
import { useI18n } from '@/i18n';

type ResizeDirection = 'East' | 'North' | 'NorthEast' | 'NorthWest' | 'South' | 'SouthEast' | 'SouthWest' | 'West';

function ResizeHandle({ direction, className }: { direction: ResizeDirection; className: string }) {
  const handleMouseDown = async (event: React.MouseEvent) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();

    try {
      await getCurrentWindow().startResizeDragging(direction);
    } catch {
      // Browser preview does not expose Tauri's window API.
    }
  };

  return <div aria-hidden="true" onMouseDown={handleMouseDown} className={className} />;
}

export function WindowResizeFrame() {
  const handleBase = 'pointer-events-auto fixed z-[2100] bg-transparent';

  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-[2100]">
      <ResizeHandle direction="North" className={`${handleBase} left-3 right-3 top-0 h-1.5 cursor-n-resize`} />
      <ResizeHandle direction="South" className={`${handleBase} bottom-0 left-3 right-3 h-1.5 cursor-s-resize`} />
      <ResizeHandle direction="West" className={`${handleBase} bottom-3 left-0 top-3 w-1.5 cursor-w-resize`} />
      <ResizeHandle direction="East" className={`${handleBase} bottom-3 right-0 top-3 w-1.5 cursor-e-resize`} />
      <ResizeHandle direction="NorthWest" className={`${handleBase} left-0 top-0 h-3 w-3 cursor-nw-resize`} />
      <ResizeHandle direction="NorthEast" className={`${handleBase} right-0 top-0 h-3 w-3 cursor-ne-resize`} />
      <ResizeHandle direction="SouthWest" className={`${handleBase} bottom-0 left-0 h-3 w-3 cursor-sw-resize`} />
      <ResizeHandle direction="SouthEast" className={`${handleBase} bottom-0 right-0 h-3 w-3 cursor-se-resize`} />
    </div>
  );
}

export function TitleBar({ onCloseRequest }: { onCloseRequest?: () => boolean | void }) {
  const { copy } = useI18n();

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

  const handleToggleMaximize = async (e: React.MouseEvent) => {
    e.stopPropagation();
    const appWindow = getCurrentWindow();
    await appWindow.toggleMaximize();
  };

  const handleClose = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (onCloseRequest?.() === false) return;
    const appWindow = getCurrentWindow();
    await appWindow.close();
  };

  return (
    <div
      onMouseDown={handleMouseDown}
      className="flex h-10 items-center justify-between bg-[#101010] px-3 select-none cursor-default shadow-[inset_0_-1px_0_rgba(255,255,255,0.04)]"
    >
      <div className="pointer-events-none flex items-center gap-3">
        <span className="font-mono text-[11px] uppercase tracking-[0.33em] text-[#d8dbe2]">{copy.common.appName}</span>
        <span className="h-3 w-px bg-white/[0.05]" />
        <span className="text-[11px] tracking-[0.05em] text-[#6b7280]">{copy.common.developerVersion}</span>
      </div>

      <div className="flex items-center gap-1">
        <button
          onMouseDown={(e) => e.stopPropagation()}
          onClick={handleMinimize}
          aria-label={copy.titleBar.minimize}
          className="flex h-7 w-7 items-center justify-center rounded-[8px] border border-transparent text-[#7f8793] hover:bg-white/[0.03] hover:text-[#e5e7eb]"
        >
          <Minus className="h-3.5 w-3.5" />
        </button>
        <button
          onMouseDown={(e) => e.stopPropagation()}
          onClick={handleToggleMaximize}
          className="flex h-7 w-7 items-center justify-center rounded-[8px] border border-transparent text-[#7f8793] hover:bg-white/[0.03] hover:text-[#e5e7eb]"
          title={copy.titleBar.maximizeRestore}
          aria-label={copy.titleBar.maximizeRestore}
        >
          <Maximize2 className="h-3.5 w-3.5" />
        </button>
        <button
          onMouseDown={(e) => e.stopPropagation()}
          onClick={handleClose}
          aria-label={copy.titleBar.close}
          className="flex h-7 w-7 items-center justify-center rounded-[8px] border border-transparent text-[#7f8793] hover:bg-white/[0.03] hover:text-[#f2d4d4]"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}
