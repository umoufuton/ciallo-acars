import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// Resolve the same source aliases as Vite; Node 24 strips type-only TypeScript.
registerHooks({ resolve(specifier, context, nextResolve) {
  return nextResolve(specifier.startsWith('@/')
    ? new URL(`../src/${specifier.slice(2)}.ts`, import.meta.url).href : specifier, context);
} });
const { landingRateFromEvent } = await import('../src/features/acars/lib/events.ts');
const { replayEnvironment } = await import('../src/features/acars/lib/replayEnvironment.ts');
const { buildVamsysPirepPayload } = await import('../src/features/pireps/lib/vamsysPayload.ts');

function event(rate, estimate) {
  return { kind: 'TOUCHDOWN', timestamp: '2026-09-15T12:00:00Z', description: 'Touchdown',
    payload: { vertical_speed_fpm: rate, landing_rate_estimate: estimate } };
}
function estimate(source, count = 1) { return { source, sample_count: count }; }
function payload(touchdown, monitoringEvidence) {
  const flightData = { id: 'test', flight_number: 'CCA1', departure_icao: 'ZBAA', arrival_icao: 'ZSPD',
    aircraft_icao: 'B738', phase: 'Arriving', events: [touchdown], position_reports: [], monitoring_evidence: monitoringEvidence,
    fuel_used: 1000, distance: 600, landing_vs: -100, landing_g: 1.2,
    scheduled_off: '2026-09-15T10:00:00Z', actual_off: null, actual_on: null, actual_in: null,
    environment: { simulator: 'X-Plane 12', simulator_version: '12.00', aircraft_type: 'B738',
      aircraft_title: 'Test aircraft', os: 'Windows', addon_name: null } };
  return buildVamsysPirepPayload({ flightData, events: [touchdown], pilot: null, dispatch: null });
}

test('pending native and external measurements never upload placeholder zero or stale summary rates', () => {
  for (const source of ['pending_touchdown_normal_velocity', 'pending_external_touchdown_measurement']) {
    const touchdown = event(0, estimate(source, 0));
    assert.equal(landingRateFromEvent(touchdown), null);
    const result = payload(touchdown);
    assert.equal(result.landing_rate, null);
    assert.equal(result.pirep_data.touchdowns[0].rate, '');
    assert.equal(result.pirep_data.simulators[0].simulator, 'X-Plane 12');
  }
});

test('both simulator measurement sources use the same established upload fields', () => {
  for (const source of ['simconnect_touchdown_normal_velocity', 'xplane_precontact_vertical_velocity']) {
    const touchdown = event(-301.5, estimate(source));
    assert.equal(landingRateFromEvent(touchdown), -301.5);
    const result = payload(touchdown);
    assert.equal(result.landing_rate, -301);
    assert.equal(result.pirep_data.touchdowns[0].rate, '-301');
  }
});

test('legacy historical events remain readable but invalid or retracted values do not become rates', () => {
  assert.equal(landingRateFromEvent(event(-200, undefined)), -200);
  for (const value of [null, '', true, NaN, Infinity, 20]) assert.equal(landingRateFromEvent(event(value)), null);
  assert.equal(landingRateFromEvent({ ...event(-300), status: 'RETRACTED' }), null);
  assert.equal(landingRateFromEvent(event(-300, estimate('xplane_precontact_vertical_velocity', 0))), null);
});

test('monitoring limitations survive PIREP conversion without inventing coverage for old flights', () => {
  const touchdown = event(-300, estimate('xplane_precontact_vertical_velocity'));
  const evidence = { source: 'X-Plane', first_observed_at: '2026-09-15T10:00:00Z',
    last_observed_at: '2026-09-15T12:00:00Z', observed_frames: 100, usable_frames: 95,
    suspended_frames: 5, discontinuities: 1, connection_interruptions: 2, complete_event_coverage: false,
    partial_events: ['HARD_LANDING'], unavailable_events: ['SLEW_MODE', 'RUNWAY_EXCURSION'] };
  assert.deepEqual(payload(touchdown, evidence).pirep_data.monitoring_evidence, evidence);
  assert.equal(Object.hasOwn(payload(touchdown).pirep_data, 'monitoring_evidence'), false);
});

test('historical replay preserves recorded simulator identity and does not assume MSFS or Windows', () => {
  for (const simulator of ['X-Plane 11', 'X-Plane 12', 'Microsoft Flight Simulator 2024']) {
    const environment = replayEnvironment([{ kind: 'METADATA', payload: {
      simulator, simulator_version: 'recorded-version', os: 'recorded-os', addon_name: 'recorded-addon',
    } }], 'B738', 'Recorded aircraft');
    assert.equal(environment.simulator, simulator);
    assert.equal(environment.simulator_version, 'recorded-version');
    assert.equal(environment.os, 'recorded-os');
    assert.equal(environment.addon_name, 'recorded-addon');
  }
  const unknown = replayEnvironment([], 'B738', 'Recorded aircraft');
  assert.equal(unknown.simulator, 'Historical replay (unknown simulator)');
  assert.equal(unknown.simulator_version, '');
  assert.equal(unknown.os, 'Unknown');
});
