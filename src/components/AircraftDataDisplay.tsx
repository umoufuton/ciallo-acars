import { useSimConnectStore } from '@/stores/simconnect';

export function AircraftDataDisplay() {
  const { aircraftData, status } = useSimConnectStore();

  if (status !== 'connected' || !aircraftData) {
    return (
      <div className="text-slate-400 text-center py-8">
        {status === 'connected' ? 'Waiting for data...' : 'Not connected to MSFS'}
      </div>
    );
  }

  return (
    <div className="grid grid-cols-2 gap-4">
      <DataItem label="Latitude" value={aircraftData.latitude.toFixed(6)} unit="°" />
      <DataItem label="Longitude" value={aircraftData.longitude.toFixed(6)} unit="°" />
      <DataItem label="Altitude" value={aircraftData.altitude.toFixed(0)} unit="ft" />
      <DataItem label="IAS" value={aircraftData.indicated_airspeed.toFixed(0)} unit="kts" />
      <DataItem label="Ground Speed" value={aircraftData.ground_speed.toFixed(0)} unit="kts" />
      <DataItem label="Heading" value={aircraftData.heading.toFixed(0)} unit="°" />
      <DataItem label="Vertical Speed" value={aircraftData.vertical_speed.toFixed(0)} unit="fpm" />
      <DataItem label="Bank Angle" value={aircraftData.bank_angle.toFixed(1)} unit="°" />
      <DataItem label="Pitch Angle" value={aircraftData.pitch_angle.toFixed(1)} unit="°" />
      <DataItem label="Fuel" value={aircraftData.fuel_on_board.toFixed(0)} unit="lbs" />
      <DataItem label="On Ground" value={aircraftData.on_ground ? 'Yes' : 'No'} unit="" />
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
