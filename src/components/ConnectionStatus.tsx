import { useSimConnectStore } from '@/stores/simconnect';
import { useI18n } from '@/i18n';

export function ConnectionStatus() {
  const { copy } = useI18n();
  const { status, connect, disconnect } = useSimConnectStore();
  const statusLabel =
    status === 'connected'
      ? copy.simconnect.connected
      : status === 'connecting'
        ? copy.simconnect.connecting
        : status === 'error'
          ? copy.simconnect.error
          : copy.simconnect.disconnected;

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
          {copy.simconnect.connectToMsfs}
        </button>
      ) : (
        <button
          onClick={disconnect}
          className="px-4 py-2 bg-red-600 hover:bg-red-700 rounded text-sm transition-colors"
        >
          {copy.simconnect.disconnect}
        </button>
      )}
    </div>
  );
}
