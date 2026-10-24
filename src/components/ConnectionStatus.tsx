import { useSimulatorStore } from '@/stores/simulator';
import { useI18n } from '@/i18n';

export function ConnectionStatus() {
  const { copy } = useI18n();
  const { status, connect, disconnect } = useSimulatorStore();
  const statusLabel =
    status === 'connected'
      ? copy.simulator.connected
      : status === 'connecting'
        ? copy.simulator.connecting
        : status === 'error'
          ? copy.simulator.error
          : copy.simulator.disconnected;

  return (
    <div className="flex items-center gap-4">
      <div className="flex items-center gap-2">
        <div className={`w-3 h-3 rounded-full ${
          status === 'connected' ? 'bg-green-500' :
          status === 'connecting' ? 'bg-yellow-500 animate-pulse' :
          status === 'error' ? 'bg-red-500' :
          'bg-slate-500'
        }`} />
        <span className="text-sm capitalize">{statusLabel}</span>
      </div>

      {status === 'disconnected' || status === 'error' ? (
        <button
          onClick={connect}
          className="px-4 py-2 bg-blue-600 hover:bg-blue-700 rounded text-sm transition-colors"
        >
          {copy.simulator.connectToSimulator}
        </button>
      ) : (
        <button
          onClick={disconnect}
          className="px-4 py-2 bg-red-600 hover:bg-red-700 rounded text-sm transition-colors"
        >
          {copy.simulator.disconnect}
        </button>
      )}
    </div>
  );
}
