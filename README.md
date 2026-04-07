# CIALLO ACARS

A modern ACARS client for virtual aviation, built with Tauri v2, React 19, and TypeScript.

## Features

- Real-time flight tracking via Microsoft SimConnect
- Automatic flight phase detection (pushback → taxi → takeoff → climb → cruise → descent → approach → landing)
- Flight event logging with timestamps (engine start/shutdown, gear, flaps, lights, touchdown, etc.)
- Final approach callouts at 1500, 1000, 500, 300, 200, 100, 50, 40, 30, 20, 10 ft radio altitude
- Landing quality metrics (vertical speed, G-force)
- Slew mode and mid-air refueling detection
- Sim environment capture (aircraft type, title, add-on, OS)
- Clean Lark/Feishu-inspired UI

## Prerequisites

- Microsoft Flight Simulator 2020 or 2024
- Windows 10/11 x64

> SimConnect.dll is bundled with the installer — no SDK installation required.

## Development

### Requirements

- [Node.js](https://nodejs.org/) 18+
- [pnpm](https://pnpm.io/)
- [Rust](https://rustup.rs/) (stable)
- [LLVM/Clang](https://releases.llvm.org/) (required by bindgen for SimConnect bindings)
- Microsoft Flight Simulator SDK (for SimConnect.lib — included via the `simconnect` crate)

### Setup

```bash
git clone https://github.com/YOUR_USERNAME/ciallo-acars.git
cd ciallo-acars/phoenix
pnpm install
```

### Run in development

```bash
pnpm tauri dev
```

### Build

```bash
pnpm tauri build
```

Installer output: `src-tauri/target/release/bundle/`

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Frontend | React 19, TypeScript, Vite 7 |
| Styling | Tailwind CSS v4 |
| State | Zustand |
| Desktop | Tauri v2 (Rust) |
| Sim API | SimConnect (via `simconnect` crate) |

## License

MIT

