import type { QuickDispatchWorkspaceTab } from '@/stores/homeV2Ui';

const DISPATCH_WORKSPACE_WIDTH = 310;
const OFP_WORKSPACE_WIDTH = 490;
const WORKSPACE_DOCK_GAP = 40;

export function quickDispatchWorkspaceWidth(tab: QuickDispatchWorkspaceTab) {
  return tab === 'ofp' ? OFP_WORKSPACE_WIDTH : DISPATCH_WORKSPACE_WIDTH;
}

export function quickDispatchDockOffset(tab: QuickDispatchWorkspaceTab) {
  return quickDispatchWorkspaceWidth(tab) + WORKSPACE_DOCK_GAP;
}
