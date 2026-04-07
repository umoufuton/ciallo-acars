import { useState } from 'react';
import { useFlightStore } from '@/stores/flight';

export function FlightTestPanel() {
  const { flightId, isTracking, flightData, events, startFlight, stopFlight, refreshStatus } = useFlightStore();

  const [flightNumber, setFlightNumber] = useState('TEST001');
  const [departureIcao, setDepartureIcao] = useState('ZBAA');
  const [arrivalIcao, setArrivalIcao] = useState('ZSPD');
  const [cruiseAlt, setCruiseAlt] = useState('35000');

  const handleStart = async () => {
    try {
      await startFlight({
        flightNumber,
        departureIcao,
        arrivalIcao,
        plannedCruiseAltitude: parseFloat(cruiseAlt),
      });
    } catch (error) {
      alert(`Failed to start flight: ${error}`);
    }
  };

  const handleStop = async () => {
    try {
      await stopFlight();
    } catch (error) {
      alert(`Failed to stop flight: ${error}`);
    }
  };

  return (
    <div className="bg-slate-900/50 rounded-lg p-6">
      <h2 className="text-xl font-semibold mb-4">Flight Tracking Test</h2>

      {!isTracking ? (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-sm text-slate-400 mb-1">Flight Number</label>
              <input
                type="text"
                value={flightNumber}
                onChange={(e) => setFlightNumber(e.target.value)}
                className="w-full bg-slate-800 border border-slate-700 rounded px-3 py-2 text-slate-100"
              />
            </div>
            <div>
              <label className="block text-sm text-slate-400 mb-1">Aircraft</label>
              <input
                type="text"
                value={cruiseAlt}
                onChange={(e) => setCruiseAlt(e.target.value)}
                className="w-full bg-slate-800 border border-slate-700 rounded px-3 py-2 text-slate-100"
              />
            </div>
            <div>
              <label className="block text-sm text-slate-400 mb-1">Departure</label>
              <input
                type="text"
                value={departureIcao}
                onChange={(e) => setDepartureIcao(e.target.value)}
                className="w-full bg-slate-800 border border-slate-700 rounded px-3 py-2 text-slate-100"
              />
            </div>
            <div>
              <label className="block text-sm text-slate-400 mb-1">Arrival</label>
              <input
                type="text"
                value={arrivalIcao}
                onChange={(e) => setArrivalIcao(e.target.value)}
                className="w-full bg-slate-800 border border-slate-700 rounded px-3 py-2 text-slate-100"
              />
            </div>
          </div>
          <button
            onClick={handleStart}
            className="w-full bg-green-600 hover:bg-green-700 text-white font-medium py-2 px-4 rounded"
          >
            Start Flight Tracking
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="bg-green-900/20 border border-green-500 text-green-200 px-4 py-3 rounded">
            <div className="font-bold">Flight Tracking Active</div>
            <div className="text-sm mt-1">ID: {flightId}</div>
          </div>

          {flightData && (
            <div className="grid grid-cols-2 gap-4 text-sm">
              <div>
                <span className="text-slate-400">Phase:</span>
                <span className="ml-2 font-mono text-slate-100">{flightData.phase}</span>
              </div>
              <div>
                <span className="text-slate-400">Position Reports:</span>
                <span className="ml-2 font-mono text-slate-100">{flightData.position_reports?.length || 0}</span>
              </div>
              <div>
                <span className="text-slate-400">Events:</span>
                <span className="ml-2 font-mono text-slate-100">{flightData.events?.length || 0}</span>
              </div>
              <div>
                <span className="text-slate-400">Fuel Used:</span>
                <span className="ml-2 font-mono text-slate-100">{flightData.fuel_used.toFixed(1)} lbs</span>
              </div>
              <div>
                <span className="text-slate-400">Max Altitude:</span>
                <span className="ml-2 font-mono text-slate-100">{flightData.max_altitude.toFixed(0)} ft</span>
              </div>
              <div>
                <span className="text-slate-400">Distance:</span>
                <span className="ml-2 font-mono text-slate-100">{flightData.distance.toFixed(1)} nm</span>
              </div>
            </div>
          )}

          <div className="flex gap-2">
            <button
              onClick={refreshStatus}
              className="flex-1 bg-blue-600 hover:bg-blue-700 text-white font-medium py-2 px-4 rounded"
            >
              Refresh Status
            </button>
            <button
              onClick={handleStop}
              className="flex-1 bg-red-600 hover:bg-red-700 text-white font-medium py-2 px-4 rounded"
            >
              Stop & View Report
            </button>
          </div>
        </div>
      )}

      {events.length > 0 && (
        <div className="mt-4">
          <h3 className="text-sm font-semibold text-slate-400 mb-2">Recent Events ({events.length})</h3>
          <div className="bg-slate-800 rounded p-3 max-h-48 overflow-y-auto space-y-1 text-xs font-mono">
            {events.slice(-10).reverse().map((event, i) => (
              <div key={i} className="text-slate-300">
                <span className="text-slate-500">{new Date(event.timestamp).toLocaleTimeString()}</span>
                {' '}
                <span className="text-yellow-400">{JSON.stringify(event)}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {!isTracking && flightData && (
        <div className="mt-4">
          <h3 className="text-sm font-semibold text-slate-400 mb-2">Last Flight Report</h3>
          <div className="bg-slate-800 rounded p-3 max-h-96 overflow-y-auto">
            <pre className="text-xs text-slate-300 whitespace-pre-wrap">
              {JSON.stringify(flightData, null, 2)}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
}
