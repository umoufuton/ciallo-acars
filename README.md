# CIALLO ACARS

A modern ACARS client for virtual aviation, built with Tauri v2, React 19, and TypeScript.

## Features

- Automatic simulator discovery with MSFS 2020/2024 and an in-development X-Plane 11/12 Rust plugin
- Shared flight event definitions, with visible per-event coverage for X-Plane
- Automatic flight phase detection (pushback → taxi → takeoff → climb → cruise → descent → approach → landing)
- Flight event logging with timestamps (engine start/shutdown, gear, flaps, lights, touchdown, etc.)
- Final approach callouts at 1500, 1000, 500, 300, 200, 100, 50, 40, 30, 20, 10 ft radio altitude
- Landing quality metrics (vertical speed, G-force)
- Slew mode detection on MSFS; mid-air refueling detection through the shared event engine
- Sim environment capture (aircraft type, title, add-on, OS)
- Clean Lark/Feishu-inspired UI

## Prerequisites

- Windows 10/11 x64
- Microsoft Flight Simulator 2020/2024, or X-Plane 11/12 with the CialloBridge plugin

> SimConnect.dll is bundled with the installer — no SDK installation required.

### Simulator monitoring

The client automatically looks for simulator telemetry on startup. MSFS uses its native connection; X-Plane requires CialloBridge to be installed and enabled. Opening X-Plane without the plugin does not provide telemetry to the client.

Build the Windows x64 plugin from this directory:

```powershell
powershell -File scripts/package-xplane-bridge.ps1
```

With X-Plane closed, copy `xplane-bridge/package/CialloBridge` into its `Resources/plugins/` directory. The resulting binary path must be `Resources/plugins/CialloBridge/64/win.xpl`. See the [plugin installation and diagnostic instructions](xplane-bridge/README.md).

The client keeps an established simulator connection. When disconnected outside a flight, it can discover another simulator; an active flight retains its original source. If both sources are available at initial discovery, a valid X-Plane plugin stream is checked first. The plugin currently supports one local client and one fixed port, so close the diagnostic reader before using ACARS.

X-Plane integration is not yet verified in a real X-Plane 11 or 12 installation. Existing event names and rules are shared, but input availability differs: unsupported events and interrupted monitoring are recorded explicitly. Landing-rate estimates, airport geometry, and aircraft-specific limits still require real-flight validation; X-Plane has no equivalent slew signal in this implementation. See the [implementation record](docs/xplane_implementation_progress.md) and [optional aircraft profile format](docs/xplane_aircraft_profiles.md).

## Development

### Requirements

- [Node.js](https://nodejs.org/) 18+
- [pnpm](https://pnpm.io/)
- [Rust](https://rustup.rs/) (stable)
- [LLVM/Clang](https://releases.llvm.org/) (required by bindgen for SimConnect bindings)
- Microsoft Flight Simulator SDK (for SimConnect.lib — included via the `simconnect` crate)

### Setup

```bash
git clone https://github.com/umoufuton/ciallo-acars.git
cd ciallo-acars
pnpm install
```

### Run in development

```bash
pnpm tauri dev
```

Map rendering requires provider keys in `.env`:

```dotenv
VITE_MAPTILER_KEY=your_maptiler_key
VITE_CARTO_API_KEY=your_carto_basemap_key
```

CARTO basemap keys are available from https://carto.com/basemaps/apikey/.

### Build

```bash
pnpm tauri build
```

Installer output: `src-tauri/target/release/bundle/`

For a local Windows x64 dual-simulator test distribution, run:

```powershell
powershell -File scripts/package-simulator-preview.ps1
```

This builds the client, plugin and telemetry inspector, then creates a new ZIP under `src-tauri/target/preview/`. It includes dependencies, installation instructions and SHA-256 checksums, and verifies the archived file contents. It does not publish an update or install anything into a simulator. See the [test package guide](docs/simulator_preview_readme.md) for the remaining real-simulator acceptance checks.

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Frontend | React 19, TypeScript, Vite 7 |
| Styling | Tailwind CSS v4 |
| State | Zustand |
| Desktop | Tauri v2 (Rust) |
| Simulator adapters | MSFS: SimConnect; X-Plane: Rust XPLM plugin and local telemetry transport |
| Event monitoring | Shared Rust flight tracker with source-specific normalization and coverage |

## License

MIT

