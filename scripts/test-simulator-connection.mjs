import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// Exercise the actual Zustand store with controllable Tauri responses and timer.
registerHooks({ resolve(specifier, context, nextResolve) {
  const source = specifier === '@tauri-apps/api/core'
    ? 'export const invoke = (...args) => globalThis.simulatorTest.invoke(...args);'
    : specifier === '@tauri-apps/api/event'
      ? 'export const listen = (name, callback) => { globalThis.simulatorTest.listeners.set(name, callback); return Promise.resolve(() => {}); };'
      : null;
  return source ? { url: `data:text/javascript,${encodeURIComponent(source)}`, shortCircuit: true }
    : nextResolve(specifier, context);
} });

let generation = 0;
const snapshot = (connected = false) => ({ connected, environment: null, monitoring: null, coverage: null });
function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}
async function fixture() {
  const calls = [];
  const context = {
    listeners: new Map(),
    respond: async (command) => command === 'get_simulator_status' ? snapshot() : undefined,
    invoke(command) { calls.push(command); return context.respond(command); },
  };
  globalThis.simulatorTest = context;
  let tick;
  globalThis.window = { setInterval(callback) { tick = callback; return 1; } };
  const { useSimulatorStore: store } = await import(`../src/stores/simulator.ts?test=${++generation}`);
  store.getState().initListeners();
  return { store, context, calls, tick: () => tick() };
}

test('automatic discovery starts initially, but manual disconnect remains stopped across timer ticks and late events', async () => {
  const { store, context, calls, tick } = await fixture();
  await tick();
  assert.ok(calls.includes('connect_simulator'));
  store.setState({ coverage: { available: 1 }, aircraftData: { timestamp: 1 } });
  await store.getState().disconnect();
  calls.length = 0;
  context.listeners.get('aircraft-data')({ payload: { timestamp: 2 } });
  context.listeners.get('simulator-connected')({ payload: true });
  context.listeners.get('simulator-monitor-state')({ payload: { state: 'ready' } });
  await tick();
  await tick();
  assert.deepEqual(calls, []);
  assert.equal(store.getState().status, 'disconnected');
  assert.equal(store.getState().aircraftData, null);
  assert.equal(store.getState().coverage, null);
  assert.equal(store.getState().monitoring, null);
  assert.equal(store.getState().scenery, null);
  assert.equal(store.getState().monitoringEnabled, false);
  await store.getState().connect();
  assert.equal(store.getState().monitoringEnabled, true);
  assert.ok(calls.includes('connect_simulator'));
});

test('status response requested before disconnect cannot restore connected state', async () => {
  const { store, context } = await fixture();
  const response = deferred();
  context.respond = (command) => command === 'get_simulator_status' ? response.promise : Promise.resolve();
  const sync = store.getState().syncStatus();
  await store.getState().disconnect();
  response.resolve(snapshot(true));
  await sync;
  assert.equal(store.getState().status, 'disconnected');
});

test('connect, disconnect, reconnect commands retain order while first connection is pending', async () => {
  const { store, context, calls } = await fixture();
  const first = deferred();
  let connections = 0;
  context.respond = (command) => {
    if (command === 'connect_simulator' && ++connections === 1) return first.promise;
    return Promise.resolve(command === 'get_simulator_status' ? snapshot(true) : undefined);
  };
  const connecting = store.getState().connect();
  await Promise.resolve();
  assert.deepEqual(calls, ['connect_simulator']);
  const stopping = store.getState().disconnect();
  const restarting = store.getState().connect();
  first.resolve();
  await Promise.all([connecting, stopping, restarting]);
  assert.deepEqual(calls, ['connect_simulator', 'disconnect_simulator', 'connect_simulator', 'get_simulator_status']);
  assert.equal(store.getState().status, 'connected');
});

test('overlapping status polls keep the newest response and stop failures remain visible', async () => {
  const { store, context } = await fixture();
  const old = deferred();
  let polls = 0;
  context.respond = () => ++polls === 1 ? old.promise : Promise.resolve(snapshot(true));
  const first = store.getState().syncStatus();
  await store.getState().syncStatus();
  old.resolve(snapshot(false));
  await first;
  assert.equal(store.getState().status, 'connected');
  context.respond = async () => { throw new Error('bridge unavailable'); };
  await store.getState().disconnect();
  assert.equal(store.getState().status, 'error');
  assert.match(store.getState().error, /could not be stopped/);
  context.respond = async () => undefined;
  await store.getState().disconnect();
  assert.equal(store.getState().status, 'disconnected');
  assert.equal(store.getState().monitoringEnabled, false);
  assert.equal(store.getState().error, null);
});

test('command failures are distinct from a healthy monitor waiting for a simulator and can recover', async () => {
  const { store, context } = await fixture();
  context.respond = async () => { throw new Error('IPC unavailable'); };
  await store.getState().connect();
  assert.equal(store.getState().status, 'error');
  assert.equal(store.getState().monitoringEnabled, true);
  assert.match(store.getState().error, /could not be started/);
  await store.getState().syncStatus();
  assert.equal(store.getState().status, 'error');
  assert.match(store.getState().error, /status is unavailable/);

  context.respond = async (command) => command === 'get_simulator_status' ? snapshot(false) : undefined;
  await store.getState().connect();
  assert.equal(store.getState().status, 'disconnected');
  assert.equal(store.getState().error, null);
  assert.equal(store.getState().monitoringEnabled, true);
});
