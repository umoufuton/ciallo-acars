import type { QuickDispatchWorkspaceTab } from '@/stores/homeV2Ui';

const DISPATCH_WORKSPACE_WIDTH = 360;
const OFP_WORKSPACE_WIDTH = 490;
const WORKSPACE_DOCK_GAP = 40;
const COMPACT_WORKSPACE_DOCK_GAP = 30;
const MIN_DISPATCH_WORKSPACE_WIDTH = 280;
const MIN_OFP_WORKSPACE_WIDTH = 420;
const MIN_MISSION_DOCK_WIDTH = 560;

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

export function quickDispatchDockGap(availableWidth?: number) {
  if (typeof availableWidth !== 'number' || !Number.isFinite(availableWidth)) return WORKSPACE_DOCK_GAP;
  return availableWidth < 1240 ? COMPACT_WORKSPACE_DOCK_GAP : WORKSPACE_DOCK_GAP;
}

export function quickDispatchWorkspaceWidth(tab: QuickDispatchWorkspaceTab, availableWidth?: number) {
  const preferredWidth = tab === 'ofp' ? OFP_WORKSPACE_WIDTH : DISPATCH_WORKSPACE_WIDTH;
  const minimumWidth = tab === 'ofp' ? MIN_OFP_WORKSPACE_WIDTH : MIN_DISPATCH_WORKSPACE_WIDTH;

  if (typeof availableWidth !== 'number' || !Number.isFinite(availableWidth) || availableWidth <= 0) {
    return preferredWidth;
  }

  const gap = quickDispatchDockGap(availableWidth);
  const maxWidth = Math.max(minimumWidth, availableWidth - MIN_MISSION_DOCK_WIDTH - gap);
  return Math.round(clamp(preferredWidth, minimumWidth, maxWidth));
}

export function quickDispatchDockOffset(tab: QuickDispatchWorkspaceTab, availableWidth?: number) {
  return quickDispatchWorkspaceWidth(tab, availableWidth) + quickDispatchDockGap(availableWidth);
}
