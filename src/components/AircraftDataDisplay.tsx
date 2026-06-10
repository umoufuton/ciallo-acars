import { useSimConnectStore } from '@/stores/simconnect';
import { useI18n } from '@/i18n';

export function AircraftDataDisplay() {
  const { copy } = useI18n();
  const { aircraftData, status } = useSimConnectStore();

  if (status !== 'connected' || !aircraftData) {
    return (
      <div className="text-slate-400 text-center py-8">
        {status === 'connected' ? copy.simconnect.waitingForData : copy.simconnect.notConnected}
      </div>
    );
  }

  return (
    <div className="grid grid-cols-2 gap-4">
      <DataItem label={copy.aircraftData.latitude} value={aircraftData.latitude.toFixed(6)} unit="°" />
      <DataItem label={copy.aircraftData.longitude} value={aircraftData.longitude.toFixed(6)} unit="°" />
      <DataItem label={copy.aircraftData.altitude} value={aircraftData.altitude.toFixed(0)} unit="ft" />
      <DataItem label={copy.aircraftData.ias} value={aircraftData.indicated_airspeed.toFixed(0)} unit="kts" />
      <DataItem label={copy.aircraftData.groundSpeed} value={aircraftData.ground_speed.toFixed(0)} unit="kts" />
      <DataItem label={copy.aircraftData.heading} value={aircraftData.heading.toFixed(0)} unit="°" />
      <DataItem label={copy.aircraftData.verticalSpeed} value={aircraftData.vertical_speed.toFixed(0)} unit="fpm" />
      <DataItem label={copy.aircraftData.bankAngle} value={aircraftData.bank_angle.toFixed(1)} unit="°" />
      <DataItem label={copy.aircraftData.pitchAngle} value={aircraftData.pitch_angle.toFixed(1)} unit="°" />
      <DataItem label={copy.aircraftData.fuel} value={aircraftData.fuel_on_board.toFixed(0)} unit="lbs" />
      <DataItem label={copy.aircraftData.onGround} value={aircraftData.on_ground ? copy.aircraftData.yes : copy.aircraftData.no} unit="" />
    </div>
  );
}

function DataItem({ label, value, unit }: { label: string; value: string; unit: string }) {
  return (
    <div className="bg-slate-900 p-4 rounded">
      <div className="text-slate-400 text-sm">{label}</div>
      <div className="text-2xl font-mono">
        {value} <span className="text-slate-500 text-lg">{unit}</span>
      </div>
    </div>
  );
}
