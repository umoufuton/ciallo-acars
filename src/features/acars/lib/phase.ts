export const PHASE_LABELS: Record<string, string> = {
  Preflight: '飞行前',
  PREFLIGHT: '飞行前',
  PushingBack: '推出',
  PUSHING_BACK: '推出',
  TaxiingOut: '滑出',
  TAXIING_OUT: '滑出',
  TakingOff: '起飞',
  TAKING_OFF: '起飞',
  Climbing: '爬升',
  CLIMBING: '爬升',
  Cruising: '巡航',
  CRUISING: '巡航',
  Descending: '下降',
  DESCENDING: '下降',
  Approaching: '进近',
  APPROACHING: '进近',
  TaxiingIn: '滑入',
  TAXIING_IN: '滑入',
  Arriving: '到达',
  ARRIVING: '到达',
};

export function isArrivingPhase(phase: string | null | undefined) {
  return phase === 'Arriving' || phase === 'ARRIVING' || phase === 'ARRIVED';
}

export function phaseTone(phase: string) {
  switch (phase) {
    case 'Cruising':
    case 'CRUISING':
      return 'border-emerald-300/10 bg-emerald-300/8 text-emerald-200/85';
    case 'Descending':
    case 'Approaching':
    case 'DESCENDING':
    case 'APPROACHING':
      return 'border-amber-200/10 bg-amber-200/8 text-amber-100/80';
    case 'TakingOff':
    case 'Climbing':
    case 'TAKING_OFF':
    case 'CLIMBING':
      return 'border-sky-200/10 bg-sky-200/8 text-sky-100/80';
    case 'Arriving':
    case 'ARRIVING':
      return 'border-white/[0.05] bg-white/[0.05] text-[#d9dde4]';
    default:
      return 'border-white/[0.05] bg-white/[0.03] text-[#aab2be]';
  }
}
