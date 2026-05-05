# Phoenix Project Structure Refactor Plan

> Goal: turn the current page-sized implementation into a feature-oriented project where route pages compose smaller modules, business logic is reusable, and Rust commands are separated from navdata parsing, indexing, and querying.

## Current Diagnosis

The main maintainability problem is not raw file length alone. The large files have become cross-layer aggregation points:

- `src/pages/HomeV2Page.tsx` mixes API response types, backend DTO normalization, map rendering, dispatch business rules, navdata route overlay logic, METAR parsing, ACARS summary state, and page UI.
- `src/pages/HomePage.tsx` appears to be an older large implementation that overlaps with `HomeV2Page`.
- `src/pages/AcarsPage.tsx` owns terminal UI, live map rendering, weather parsing, PIREP payload building, debug replay, summary submission, and dispatch sync.
- `src-tauri/src/navdata/mod.rs` mixes Tauri command handlers, package discovery, file parsing, SQLite schema/indexing, airport cache prefetch, procedure ownership inference, airway graph routing, and debug helpers.
- `src-tauri/src/lib.rs` is also doing too much: app state, command registration, preferences persistence, API proxying, backend lookup commands, SimConnect/flight commands, and setup.

The safest refactor is therefore a sequence of mechanical extractions with stable public APIs, not a rewrite.

## Target Frontend Shape

Prefer a feature-oriented layout while keeping the existing stack: React, TypeScript, Zustand, Vite aliases, and Tailwind.

```text
src/
  app/
    App.tsx
    routes.tsx
    shell/
      AppShell.tsx
      Sidebar.tsx
      TitleBar.tsx
    startup/
      useResolutionTier.ts
      useNavdataAutoIndex.ts
      useClientUpdateDialog.ts

  pages/
    home/
      HomePage.tsx
    acars/
      AcarsPage.tsx
    pireps/
      PirepsPage.tsx
    settings/
      SettingsPage.tsx
    auth/
      LoginPage.tsx

  features/
    dispatch/
      api.ts
      mapper.ts
      types.ts
      hooks/
        useCurrentDispatch.ts
        useDispatchMutation.ts
        useQuickDispatchForm.ts
      components/
        QuickDispatchHud.tsx
        AirportPickerField.tsx
        AirportSearchOverlay.tsx
        AircraftSelectorOverlay.tsx
        VccaFlightSelectorOverlay.tsx

    navdata/
      api.ts
      mapper.ts
      types.ts
      hooks/
        useProcedureCatalog.ts
        useRouteOverlay.ts
      components/
        ProcedureSelectorOverlay.tsx
      lib/
        routeGeometry.ts
        procedureSelection.ts

    acars/
      hooks/
        useAcarsSummaryState.ts
        useFlightSummary.ts
      components/
        MissionDock.tsx
        AcarsDockLog.tsx
        FlightSummaryView.tsx
        TerminalPanel.tsx
      lib/
        phase.ts
        events.ts

    maps/
      api.ts
      types.ts
      components/
        AirlineOperationsMap.tsx
        TrackMap.tsx
      lib/
        airportLayer.ts
        leafletIcons.ts
        routeGeometry.ts
        weatherTiles.ts

    pireps/
      api.ts
      types.ts
      mapper.ts
      lib/
        vamsysPayload.ts
        duration.ts

    weather/
      api.ts
      types.ts
      lib/
        metarParser.ts
      components/
        WeatherHudBlock.tsx
        WeatherSummaryBlock.tsx

  entities/
    aircraft/
      types.ts
      mapper.ts
    airport/
      types.ts
      mapper.ts
    flight/
      types.ts
      phase.ts
    route/
      types.ts
      mapper.ts
    auth/
      types.ts

  shared/
    api/
      client.ts
      errors.ts
    tauri/
      commands.ts
      runtime.ts
    ui/
      BentoPanel.tsx
      FormField.tsx
      EmptyState.tsx
    lib/
      format.ts
      geometry.ts
      storage.ts
      errors.ts
    config/
      env.ts

  stores/
    auth.ts
    dispatch.ts
    flight.ts
    preferences.ts
    simconnect.ts
```

### Frontend Boundaries

- `pages/*` should be route-level composition only. A page should mostly import hooks and components, then wire them together.
- `features/*` should own workflow-specific behavior: dispatch creation, ACARS monitoring, navdata procedure selection, map overlays, PIREP submission.
- `entities/*` should own stable domain types and pure mappers: airport, aircraft, route, flight, PIREP, auth.
- `shared/*` should contain generic infrastructure only: API client, Tauri runtime detection, formatting helpers, geometry helpers, low-level UI primitives.
- Zustand stores can stay in `src/stores` initially. Move them later only when feature ownership is clear.

## HomeV2Page Extraction Map

`HomeV2Page.tsx` can be split without changing behavior in this order:

1. Move pure types into feature/entity modules.
   - Dispatch DTOs and `DispatchedFlight` conversion helpers -> `features/dispatch`.
   - Navdata DTOs and procedure selection helpers -> `features/navdata`.
   - Airport/map records -> `entities/airport` and `features/maps`.
   - Aircraft records and normalizers -> `entities/aircraft`.

2. Move pure helpers.
   - Great-circle, distance, coordinate unwrap, route point conversion -> `features/maps/lib/routeGeometry.ts`.
   - METAR parsing -> `features/weather/lib/metarParser.ts`.
   - PIREP/VAMSYS payload construction -> `features/pireps/lib/vamsysPayload.ts`.
   - ACARS phase/event formatting -> `features/acars/lib`.

3. Move data access functions.
   - Airport search, route search, aircraft list/import, dispatch CRUD -> `features/dispatch/api.ts`.
   - Navdata `invoke` wrappers -> `features/navdata/api.ts`.
   - Airport map index and weather tile fetching -> `features/maps/api.ts`.

4. Move large UI islands.
   - `AirlineOperationsMap` -> `features/maps/components`.
   - `QuickDispatchHud` and dispatch selectors -> `features/dispatch/components`.
   - `MissionDock`, journey progress, ACARS dock log -> `features/acars/components`.
   - Procedure selector -> `features/navdata/components`.

5. Extract orchestration hooks from the remaining page.
   - `useHomeMapState`
   - `useCurrentDispatch`
   - `useDispatchProcedures`
   - `useRouteOverlay`
   - `useHomeAcarsState`

Target size after extraction: `HomePage.tsx` around 250-500 lines, with the heaviest component files below 800 lines.

## AcarsPage Extraction Map

`AcarsPage.tsx` should share modules with Home instead of maintaining parallel implementations.

- Move route/track map logic to `features/maps/components/TrackMap.tsx`.
- Reuse `features/maps/lib/airportLayer.ts` and `features/maps/lib/weatherTiles.ts`.
- Move event tone, phase labels, duration calculations, summary state storage to `features/acars/lib`.
- Move PIREP payload building and submission helpers to `features/pireps`.
- Move terminal UI, data panel, weather panel, summary view into `features/acars/components`.

This is a good place to remove duplicate map, METAR, duration, and API proxy helper logic between Home and ACARS.

## Target Rust Shape

Rust should use narrower modules with command handlers as a thin shell over services.

```text
src-tauri/src/
  lib.rs
  app_state.rs

  commands/
    mod.rs
    api_proxy.rs
    backend_lookup.rs
    flight.rs
    preferences.rs
    simconnect.rs

  backend/
    mod.rs
    client.rs
    airports.rs
    aircraft.rs
    routes.rs
    types.rs

  navdata/
    mod.rs
    commands.rs
    types.rs
    db.rs
    schema.rs
    scan.rs
    ingest.rs
    backend_airports.rs
    parser/
      mod.rs
      bgl.rs
      csv.rs
      json.rs
      xplane.rs
      util.rs
    query/
      mod.rs
      fixes.rs
      procedures.rs
      runways.rs
    route/
      mod.rs
      resolver.rs
      airway.rs
      procedure.rs
      geometry.rs
      tokens.rs
    debug.rs

  flight/
    mod.rs
    tracker.rs
    phase_detector.rs

  simconnect/
    mod.rs
    aircraft_info.rs
    poller.rs

  models/
    mod.rs
    ...
```

### Rust Boundaries

- `lib.rs` should only assemble Tauri plugins, managed state, and `generate_handler!`.
- `commands/*` modules should expose `#[tauri::command]` functions and delegate to services.
- `backend/*` should own HTTP DTOs and backend API calls currently embedded in `lib.rs`.
- `navdata/types.rs` should contain public serializable structs used by Tauri.
- `navdata/db.rs` and `navdata/schema.rs` should own paths, connections, locks, schema creation, and metadata.
- `navdata/scan.rs` should own Navigraph/MSFS package discovery.
- `navdata/ingest.rs` should coordinate rebuild/index insertion.
- `navdata/parser/*` should parse files into `ParsedFileData`.
- `navdata/query/*` should read indexed data.
- `navdata/route/*` should resolve tokens, airways, procedures, and geometry.

## Migration Strategy

Work in small PR-sized slices. Each slice should build before the next one.

1. Establish infrastructure folders.
   - Add `src/app`, `src/features`, `src/entities`, `src/shared`.
   - Move `Sidebar` and `TitleBar` into `src/app/shell` with compatibility re-exports if needed.
   - Move `apiRequest` to `src/shared/api/client.ts`, keep `src/lib/api.ts` as a temporary re-export.

2. Extract pure frontend helpers first.
   - No React behavior change.
   - Best first targets: geometry, METAR parser, route token/procedure helpers, duration/format helpers.
   - Add focused unit-ish smoke checks where easy, or at least run `pnpm build`.

3. Extract frontend API modules.
   - Centralize all `/api/dispatch/current`, `/api/airports`, `/api/routes`, `/api/pireps`, and navdata `invoke` calls.
   - Keep request/response DTOs close to each API module.

4. Extract large UI islands.
   - Move one component at a time from `HomeV2Page.tsx`.
   - Prefer passing explicit props over importing page-local state.
   - Avoid creating a global store just to make extraction easier.

5. Reduce duplicate Home/ACARS logic.
   - Once `features/maps`, `features/weather`, `features/pireps`, and `features/acars/lib` exist, make both pages use the same helpers.

6. Split Rust command modules from `lib.rs`.
   - Move preferences, API proxy, backend lookup, SimConnect commands, and flight commands out of `lib.rs`.
   - Keep command names unchanged to avoid frontend churn.

7. Split `navdata/mod.rs`.
   - Start with low-risk sections: `types.rs`, `db.rs`, `schema.rs`, `scan.rs`.
   - Then extract parsers.
   - Then extract query/procedure/runway helpers.
   - Finally extract route resolver internals.

8. Decide fate of `HomePage.tsx`.
   - If `HomeV2Page` is production, archive or remove the older `HomePage` only after confirming no route imports it.
   - If it is still needed, apply the same extraction but share feature modules.

## Migration Progress

### 2026-05-05 Frontend Slice 1: Pure Helper Extraction

Status: completed.

Scope:
- Added `src/features/maps/lib/routeGeometry.ts`.
  - Moved great-circle generation, nautical-mile distance, kilometer distance, anti-meridian coordinate unwrapping, route coordinate shifting, and airport-to-route coordinate helpers.
- Added `src/features/acars/lib/phase.ts`.
  - Moved ACARS phase labels, arriving-phase detection, and phase tone helper.
- Added `src/features/acars/lib/duration.ts`.
  - Moved duration parsing, compact duration formatting, flight level, heading, and vertical-speed formatting.
- Added `src/features/weather/lib/metarParser.ts`.
  - Moved METAR summary and highlight parsing used by Home V2 and ACARS weather UI.

Page impact:
- `src/pages/HomeV2Page.tsx`: about `7067` lines to `6810` lines.
- `src/pages/AcarsPage.tsx`: about `3208` lines to `3043` lines.

Verification:
- `corepack pnpm build` passed.

Notes:
- This slice intentionally avoided state, effects, map lifecycle, and UI component extraction.
- Behavior should be equivalent except that Home V2 and ACARS now share the same helper modules for the extracted concerns.

### 2026-05-05 Frontend Slice 2: ACARS Events and PIREP Payload Extraction

Status: completed.

Scope:
- Added `src/features/acars/lib/events.ts`.
  - Moved event tone, event key, event timestamp parsing, airborne time, and block time helpers.
- Added `src/features/pireps/lib/vamsysPayload.ts`.
  - Moved VAMSYS/PIREP payload construction, PIREP distance fallback, primary landing-rate selection, and VAMSYS event-log payload mapping.

Page impact:
- `src/pages/HomeV2Page.tsx`: `6810` lines to `6543` lines.
- `src/pages/AcarsPage.tsx`: `3043` lines to `2765` lines.

Verification:
- `corepack pnpm build` passed.

Notes:
- The shared PIREP payload helper uses the newer Home V2 payload shape as the canonical implementation, including dispatch scope, client flight ID, airline membership, route, fleet, and aircraft IDs when available.
- The shared event tone helper uses the more complete ACARS event label set, so Home V2 gains labels for events such as bounce, final approach, lights, pause, slew, and mid-air refueling.

### 2026-05-05 Frontend Slice 3: Shared Map API and Airport Layer Extraction

Status: completed.

Scope:
- Added `src/features/maps/types.ts`.
  - Moved airport map API response types and normalized airport map point type out of route pages.
- Added `src/features/maps/api.ts`.
  - Moved airport map index fetching, ETag/localStorage fallback, and bbox airport fetching into a shared module.
- Added `src/features/maps/lib/airportLayer.ts`.
  - Moved airport record normalization, display priority, visible airport thinning, longitude normalization, bbox construction, and bbox query parameter building.
- Added `src/features/maps/lib/leafletIcons.ts`.
  - Moved airport chart marker and live aircraft marker builders.
- Added `src/features/maps/lib/weatherTiles.ts`.
  - Moved Leaflet-to-MapTiler zoom conversion and RainViewer latest-frame tile resolution.

Page impact:
- `src/pages/HomeV2Page.tsx`: `6543` lines to `6360` lines.
- `src/pages/AcarsPage.tsx`: `2765` lines to `2546` lines.

Verification:
- `corepack pnpm build` passed.

Notes:
- Home V2 and ACARS now share the same airport map index cache, bbox query behavior, marker icons, airport thinning rules, and weather tile helpers.
- This is still a helper/API extraction only; map lifecycle, layers, and React UI remain inside route pages for now.

### 2026-05-05 Frontend Slice 4: Navdata API and Types Extraction

Status: completed.

Scope:
- Added `src/features/navdata/types.ts`.
  - Moved navdata route point, segment, resolved route, structured route payload, procedure, runway, procedure catalog, and route overlay state types out of `HomeV2Page.tsx`.
- Added `src/features/navdata/api.ts`.
  - Wrapped Tauri commands for `navdata_list_runways`, `navdata_list_procedures`, and `navdata_resolve_structured_route`.
- Updated `HomeV2Page.tsx`.
  - Replaced direct navdata `invoke(...)` calls with the shared feature API.
  - Kept recommendation, inferred procedure selection, route overlay caching, and UI orchestration local for now.

Page impact:
- `src/pages/HomeV2Page.tsx`: `6360` lines to `6254` lines.
- `src/pages/AcarsPage.tsx`: unchanged at about `2546` lines.

Verification:
- `corepack pnpm build` passed.

Notes:
- Home V2 now has one remaining direct Tauri invoke for debug logging; navdata command names and payload shapes are isolated behind `features/navdata/api.ts`.
- Procedure recommendation helpers are still page-local because they depend on the current dispatch editing workflow and should move with the future procedure hook/component extraction.

### 2026-05-05 Frontend Slice 5: Weather API Extraction

Status: completed.

Scope:
- Added `src/features/weather/api.ts`.
  - Moved external text request fallback through Tauri `api_request`.
  - Moved AviationWeather METAR lookup and normalization into a shared feature API.
- Updated `HomeV2Page.tsx` and `AcarsPage.tsx`.
  - Both pages now import `fetchMetarByIcao`.
  - Removed duplicate METAR request and text proxy logic from ACARS.
  - Removed Home V2's duplicate METAR request helper while keeping its SimBrief JSON proxy local for now.

Page impact:
- `src/pages/HomeV2Page.tsx`: `6254` lines to `6224` lines.
- `src/pages/AcarsPage.tsx`: `2546` lines to `2507` lines.

Verification:
- `corepack pnpm build` passed.

Notes:
- Weather display state, refresh cadence, and METAR parsing/rendering remain in the pages/components for now.
- SimBrief import still owns a page-local JSON proxy path; move it later with dispatch/import workflow extraction.

### 2026-05-05 Frontend Slice 6: Dispatch API and DTO Extraction

Status: completed.

Scope:
- Added `src/features/dispatch/types.ts`.
  - Moved current dispatch, dispatch record, airport search, route, personal aircraft, airline aircraft, and route fleet-type API DTOs out of `HomeV2Page.tsx`.
- Added `src/features/dispatch/api.ts`.
  - Wrapped airport search, route candidate lookup, current dispatch fetch/create/update/lock/delete, personal aircraft list/create/import, route aircraft options, airline aircraft list, and route fleet-type endpoints.
- Updated `HomeV2Page.tsx`.
  - Replaced direct dispatch/route/fleet/aircraft REST calls with shared feature API functions.
  - Kept local UI item normalization, local dispatch mapping, mutation body construction, and delete endpoint derivation in the page for now.

Page impact:
- `src/pages/HomeV2Page.tsx`: `6224` lines to `6055` lines.
- `src/pages/AcarsPage.tsx`: unchanged at about `2507` lines.

Verification:
- `corepack pnpm build` passed.

Notes:
- Dispatch API paths are now centralized, but workflow-specific mapping remains local. That is intentional until the selector components and dispatch orchestration hook are extracted.
- PIREP list/upload and SimBrief import still use page-local request logic and should move in later slices.

### 2026-05-05 Frontend Slice 7: SimBrief Import Extraction

Status: completed.

Scope:
- Added `src/lib/nestedRecords.ts`.
  - Moved reusable nested-record traversal and primitive pick helpers used by SimBrief import and PIREP timestamp extraction.
- Added `src/features/simbrief/types.ts`.
  - Moved `SimbriefImportData`.
- Added `src/features/simbrief/api.ts`.
  - Moved SimBrief OFP fetching through the shared external request fallback.
  - Moved OFP payload parsing, route/runway/aircraft/weight/time extraction, and unit normalization.
- Updated `HomeV2Page.tsx`.
  - Replaced page-local SimBrief fetch/parse logic with `fetchLatestSimbriefOFP`.
  - Removed the page-local JSON proxy helper that existed only for SimBrief.

Page impact:
- `src/pages/HomeV2Page.tsx`: `6055` lines to `5791` lines.
- `src/pages/AcarsPage.tsx`: unchanged at about `2507` lines.

Verification:
- `corepack pnpm build` passed.

Notes:
- Home V2 still owns the import workflow decisions: stale OFP warning, route mismatch warning, locked-field preservation, and syncing imported data into the current dispatch draft.
- `src/lib/nestedRecords.ts` is intentionally generic and should be reused when extracting PIREP list normalization.

### 2026-05-05 Frontend Slice 8: PIREP API Extraction

Status: completed.

Scope:
- Added `src/features/pireps/types.ts`.
  - Moved PIREP list and upload response types.
- Added `src/features/pireps/api.ts`.
  - Moved PIREP list lookup and upload fallback behavior (`{ data: payload }` first, raw payload fallback for legacy-compatible endpoints).
- Added `src/features/pireps/lib/pirepList.ts`.
  - Moved latest-PIREP timestamp extraction from loosely shaped PIREP rows.
- Updated `HomeV2Page.tsx`.
  - Replaced page-local PIREP list request and upload request fallback with shared feature APIs.
  - Kept upload UI state, auto-upload countdown, local session cleanup, and success modal behavior in the page.

Page impact:
- `src/pages/HomeV2Page.tsx`: `5791` lines to `5755` lines.
- `src/pages/AcarsPage.tsx`: unchanged at about `2507` lines.

Verification:
- `corepack pnpm build` passed.

Notes:
- `AcarsPage.tsx` still has its own debug replay PIREP requests and upload fallback. It can now be moved onto `features/pireps/api.ts` in a small follow-up if desired.
- The main Home V2 API surfaces are now centralized enough to begin extracting large UI islands.

### 2026-05-05 Frontend Slice 9: Procedure Selector UI Extraction

Status: completed.

Scope:
- Added `src/features/navdata/components/ProcedureSelectorOverlay.tsx`.
  - Moved the departure/arrival procedure selector overlay out of `HomeV2Page.tsx`.
  - Kept runway, SID/STAR, transition, approach selection behavior unchanged.
  - Moved selector-local recommendation helpers with the component.
- Updated `HomeV2Page.tsx`.
  - Replaced the inline `ProcedureSelectorOverlay` implementation with a feature component import.
  - Removed page-local helpers that were only used by the selector.

Page impact:
- `src/pages/HomeV2Page.tsx`: `5755` lines to `5490` lines.
- `src/features/navdata/components/ProcedureSelectorOverlay.tsx`: about `280` lines.
- `src/pages/AcarsPage.tsx`: unchanged at about `2507` lines.

Verification:
- `corepack pnpm build` passed.

Notes:
- The selector still owns its local recommendation logic. A later cleanup can move that logic into `features/navdata/lib/procedureSelection.ts` if another component needs it.
- This was the first large UI island extraction after API/helper groundwork.

### 2026-05-05 Frontend Slice 10: Aircraft Selector UI Extraction

Status: completed.

Scope:
- Added `src/features/dispatch/components/AircraftSelectorOverlay.tsx`.
  - Moved personal aircraft selection, vCCA fleet type selection, route aircraft loading, quick manual creation, airline fleet import, selector-local aircraft item types, and aircraft API payload normalizers out of `HomeV2Page.tsx`.
  - Preserved the vCCA fleet debug logging path through the Tauri `debug_log` command.
- Updated `HomeV2Page.tsx`.
  - Replaced the inline aircraft selector with the dispatch feature component.
  - The page now only applies the selected aircraft patch back into the dispatch draft.

Page impact:
- `src/pages/HomeV2Page.tsx`: `5490` lines to `4912` lines.
- `src/features/dispatch/components/AircraftSelectorOverlay.tsx`: about `603` lines.
- `src/pages/AcarsPage.tsx`: unchanged at about `2507` lines.

Verification:
- `corepack pnpm build` passed.

Notes:
- Aircraft selection remains self-contained and below the 800-line component target.
- This removes another dispatch UI island from the route page without changing the current dispatch workflow or state machine.

### 2026-05-05 Frontend Slice 11: vCCA Flight Selector and Route Helpers Extraction

Status: completed.

Scope:
- Added `src/features/dispatch/components/VccaFlightSelectorOverlay.tsx`.
  - Moved the vCCA flight-number selector overlay out of `HomeV2Page.tsx`.
  - Preserved airline grouping, search, selected-route highlighting, and route selection behavior.
- Added `src/features/dispatch/lib/routeRecords.ts`.
  - Moved route record display and dispatch helpers: route key, callsign, operator code, fleet IDs, flight level, cost index, routing text, schedule time, and flight-level normalization.
- Updated `HomeV2Page.tsx`.
  - Replaced the inline vCCA flight selector with a dispatch feature component.
  - Reused the shared route helper module for both selector display and dispatch prefill logic.

Page impact:
- `src/pages/HomeV2Page.tsx`: `4912` lines to `4734` lines.
- `src/features/dispatch/components/VccaFlightSelectorOverlay.tsx`: about `132` lines.
- `src/features/dispatch/lib/routeRecords.ts`: about `75` lines.
- `src/pages/AcarsPage.tsx`: unchanged at about `2507` lines.

Verification:
- `corepack pnpm build` passed.

Notes:
- The vCCA selector is now consistent with the Aircraft selector extraction pattern.
- Route display/prefill helpers now have a reusable home, which should make the upcoming `QuickDispatchHud` split less tangled.

### 2026-05-05 Frontend Slice 12: Quick Dispatch Field Controls Extraction

Status: completed.

Scope:
- Added `src/features/dispatch/components/QuickDispatchFields.tsx`.
  - Moved reusable Quick Dispatch HUD field controls out of `HomeV2Page.tsx`: data panel, info row, editable/selectable labels, text input, textarea with caret preservation, flight-level input, aircraft selector button, vCCA flight selector button, and procedure selector button.
- Updated `HomeV2Page.tsx`.
  - Replaced inline field-control definitions with dispatch feature component imports.
  - Kept `QuickDispatchHud` state and workflow orchestration local for now.

Page impact:
- `src/pages/HomeV2Page.tsx`: `4734` lines to `4517` lines.
- `src/features/dispatch/components/QuickDispatchFields.tsx`: about `232` lines.
- `src/pages/AcarsPage.tsx`: unchanged at about `2507` lines.

Verification:
- `corepack pnpm build` passed.

Notes:
- This is a preparation slice for extracting `QuickDispatchHud`; the pure controls are now outside the page, while dispatch state transitions remain untouched.
- The route textarea caret-preservation logic moved with the textarea component.

### 2026-05-05 Frontend Slice 13: Weather HUD Block Extraction

Status: completed.

Scope:
- Added `src/features/weather/types.ts`.
  - Moved `AirportMetarStatus` out of `HomeV2Page.tsx`.
- Added `src/features/weather/components/WeatherHudBlock.tsx`.
  - Moved the Quick Dispatch weather display block, METAR highlight rendering, and update-time formatting into the weather feature.
- Updated `HomeV2Page.tsx`.
  - Replaced the inline weather block with the shared weather component.
  - Kept METAR refresh orchestration and state local to the page for now.

Page impact:
- `src/pages/HomeV2Page.tsx`: `4517` lines to `4478` lines.
- `src/features/weather/components/WeatherHudBlock.tsx`: about `36` lines.
- `src/features/weather/types.ts`: about `7` lines.
- `src/pages/AcarsPage.tsx`: unchanged at about `2507` lines.

Verification:
- `corepack pnpm build` passed.

Notes:
- Weather UI now has a feature component home alongside the existing weather API and parser modules.
- This keeps the next `QuickDispatchHud` card extraction smaller.

### 2026-05-05 Frontend Slice 14: Flight Info Card Extraction

Status: completed.

Scope:
- Added `src/features/dispatch/components/FlightInfoCard.tsx`.
  - Moved the Quick Dispatch `Flight Info` card out of `HomeV2Page.tsx`.
  - Preserved SimBrief import action, vCCA flight-number selector button, manual flight number editing, planned STD/STA editing, and route summary rows.
- Updated `HomeV2Page.tsx`.
  - Replaced the inline `Flight Info` card with a feature component.
  - Kept dispatch state updates and picker-opening coordination in `QuickDispatchHud`.

Page impact:
- `src/pages/HomeV2Page.tsx`: `4478` lines to `4443` lines.
- `src/features/dispatch/components/FlightInfoCard.tsx`: about `112` lines.
- `src/pages/AcarsPage.tsx`: unchanged at about `2507` lines.

Verification:
- `corepack pnpm build` passed.

Notes:
- This starts splitting `QuickDispatchHud` into cards without moving its workflow state yet.
- The next similar slice can extract `DispatchInfoCard`, which carries more props but follows the same pattern.

### 2026-05-05 Frontend Slice 15: Dispatch Info Card Extraction

Status: completed.

Scope:
- Added `src/features/dispatch/components/DispatchInfoCard.tsx`.
  - Moved the Quick Dispatch `Dispatch Info` card out of `HomeV2Page.tsx`.
  - Preserved aircraft selection button, route textarea, departure/arrival procedure selector buttons, cruise level, cost index, PAX, ZFW, fuel, and TOW fields.
- Updated `HomeV2Page.tsx`.
  - Replaced the inline `Dispatch Info` card with a feature component.
  - Kept field mutation, route commit, and picker exclusivity orchestration in `QuickDispatchHud`.

Page impact:
- `src/pages/HomeV2Page.tsx`: `4443` lines to `4390` lines.
- `src/features/dispatch/components/DispatchInfoCard.tsx`: about `140` lines.
- `src/pages/AcarsPage.tsx`: unchanged at about `2507` lines.

Verification:
- `corepack pnpm build` passed.

Notes:
- `QuickDispatchHud` now delegates its two largest editable cards to feature components.
- The remaining weather/route-source panel is small enough to extract next or fold into a future `QuickDispatchHud` component extraction.

### 2026-05-05 Frontend Slice 16: Quick Dispatch HUD Shell Extraction

Status: completed.

Scope:
- Added `src/features/dispatch/uiTypes.ts`.
  - Moved Quick Dispatch UI state shapes for `SelectedAirport` and `RouteAvailability` out of `HomeV2Page.tsx`.
- Added `src/features/dispatch/components/WeatherRouteCard.tsx`.
  - Moved the Quick Dispatch weather and route-source panel into the dispatch feature, while reusing the weather feature's `WeatherHudBlock`.
- Added `src/features/dispatch/components/QuickDispatchHud.tsx`.
  - Moved the full Quick Dispatch HUD shell, collapse/expand controls, card layout, aircraft picker, vCCA flight picker, and procedure picker wiring out of `HomeV2Page.tsx`.
- Updated `HomeV2Page.tsx`.
  - Replaced the inline HUD implementation with a single `QuickDispatchHud` import and call site.
  - Kept page-level dispatch state, route overlay resolution, METAR refresh, and ACARS orchestration local.

Page impact:
- `src/pages/HomeV2Page.tsx`: `4390` lines to `4008` lines.
- `src/features/dispatch/components/QuickDispatchHud.tsx`: about `371` lines.
- `src/features/dispatch/components/WeatherRouteCard.tsx`: about `49` lines.
- `src/features/dispatch/uiTypes.ts`: about `18` lines.
- `src/pages/AcarsPage.tsx`: unchanged at about `2507` lines.

Verification:
- `corepack pnpm build` passed.

Notes:
- Quick Dispatch's editable card composition now lives under `features/dispatch/components`.
- Home V2 is still large because map lifecycle, mission dock, ACARS live session UI, route overlay orchestration, and submission flow remain page-local.

### 2026-05-05 Frontend Slice 17: Mission Dock Extraction

Status: completed.

Scope:
- Added `src/features/acars/components/MissionDock.tsx`.
  - Moved the full bottom Mission Dock UI island out of `HomeV2Page.tsx`.
  - Includes route draft airport pickers, preflight status display, active-flight ACARS log, log expand/collapse animation, cancel/delete controls, and dock button/metric primitives.
  - Moved the dock-adjacent `HomeJourneyProgress` HUD into the same ACARS component module so the bottom flight workspace UI lives together.
- Updated `HomeV2Page.tsx`.
  - Replaced inline Mission Dock and Journey Progress implementations with imports.
  - Kept page-level ACARS state, dispatch state, airport search state, and callback wiring local.

Page impact:
- `src/pages/HomeV2Page.tsx`: `4008` lines to `3363` lines.
- `src/features/acars/components/MissionDock.tsx`: about `653` lines.
- `src/pages/AcarsPage.tsx`: unchanged at about `2507` lines.

Verification:
- `corepack pnpm build` passed.

Notes:
- The Mission Dock file is intentionally a self-contained UI island and still below the 800-line target.
- Home V2 now composes Quick Dispatch HUD, Journey Progress, and Mission Dock rather than defining them inline.

### 2026-05-05 Frontend Slice 18: Airline Operations Map Extraction

Status: completed.

Scope:
- Added `src/features/maps/components/AirlineOperationsMap.tsx`.
  - Moved the Home V2 map UI island out of `HomeV2Page.tsx`.
  - Preserved Leaflet lifecycle, base tiles, airport markers, airport pick popup, weather/radar layer, MapTiler wind layer, route overlay, route point hover tooltips, live ACARS track, and live aircraft marker.
- Added `src/features/maps/components/HomeMapControls.tsx`.
  - Split the map control strip and SimConnect pill out of the main map component.
- Added `src/features/maps/lib/routeOverlay.ts`.
  - Moved navdata route point coordinate conversion and drawable-route detection.
- Added `src/features/maps/lib/trackStyle.ts`.
  - Moved altitude-based track color calculation.
- Updated `HomeV2Page.tsx`.
  - Replaced inline `AirlineOperationsMap` with a feature component import.
  - Kept page-level airport selection, route overlay state, journey progress state, and fallback dashboard composition local.

Page impact:
- `src/pages/HomeV2Page.tsx`: `3363` lines to `2531` lines.
- `src/features/maps/components/AirlineOperationsMap.tsx`: about `756` lines.
- `src/features/maps/components/HomeMapControls.tsx`: about `128` lines.
- `src/features/maps/lib/routeOverlay.ts`: about `14` lines.
- `src/features/maps/lib/trackStyle.ts`: about `6` lines.
- `src/pages/AcarsPage.tsx`: unchanged at about `2507` lines.

Verification:
- `corepack pnpm build` passed.

Notes:
- This completed both map steps in one slice: first the map island moved, then the first internal map split pulled controls and pure overlay helpers out.
- The map component is now below the 800-line target. Further map cleanup should focus on lifecycle hooks rather than more visual splitting.

### 2026-05-05 Frontend Slice 19: Home V2 Overlay Extraction

Status: completed.

Scope:
- Added `src/features/dispatch/components/AirportSearchOverlay.tsx`.
  - Moved the airport search overlay out of `HomeV2Page.tsx`.
  - Preserved ICAO/IATA/name search input, keyboard submit/escape behavior, base badge, and result selection.
- Added `src/features/acars/components/AcarsSessionOverlays.tsx`.
  - Moved the Flight Arrived auto-upload card, PIREP submitted modal, and Cancel Flight confirmation modal out of `HomeV2Page.tsx`.
- Updated `HomeV2Page.tsx`.
  - Replaced inline overlay implementations with feature component imports.
  - Kept airport search state, upload state, auto-upload timers, and cancel-flight handler orchestration local.

Page impact:
- `src/pages/HomeV2Page.tsx`: `2531` lines to `2366` lines.
- `src/features/dispatch/components/AirportSearchOverlay.tsx`: about `94` lines.
- `src/features/acars/components/AcarsSessionOverlays.tsx`: about `122` lines.
- `src/pages/AcarsPage.tsx`: unchanged at about `2507` lines.

Verification:
- `corepack pnpm build` passed.

Notes:
- The remaining Home V2 modal UI is mostly generic notice dialogs for ACARS start and SimBrief import, which can later become a shared modal primitive.
- The next high-leverage step is extracting orchestration hooks rather than more presentational UI.

### 2026-05-05 Frontend Slice 20: Route Overlay Resolver Hook Extraction

Status: completed.

Scope:
- Added `src/features/navdata/hooks/useRouteOverlayResolver.ts`.
  - Moved structured route payload/key generation, navdata resolve calls, resolved route cache, route overlay state, drawable-route selection, and stale request protection out of `HomeV2Page.tsx`.
  - Moved inferred SID/STAR detection and fill-missing procedure patching into the hook.
  - Kept persistence policy injectable via callbacks so the hook does not own dispatch API request bodies or auth token details.
- Updated `HomeV2Page.tsx`.
  - Replaced page-local route overlay state, cache refs, resolver helpers, and auto-resolve effects with `useRouteOverlayResolver`.
  - Kept dispatch persistence body construction and token-aware update calls local.

Page impact:
- `src/pages/HomeV2Page.tsx`: `2366` lines to `2119` lines.
- `src/features/navdata/hooks/useRouteOverlayResolver.ts`: about `287` lines.
- `src/pages/AcarsPage.tsx`: unchanged at about `2507` lines.

Verification:
- `corepack pnpm build` passed.

Notes:
- This is the first orchestration hook extraction from Home V2.
- The hook owns navdata route resolution but deliberately receives dispatch read/write/persist callbacks from the page.

### 2026-05-05 Frontend Slice 21: ACARS Summary Upload Hook Extraction

Status: completed.

Scope:
- Added `src/features/acars/hooks/useAcarsSummaryUpload.ts`.
  - Moved arrived-phase auto-stop detection, summary visibility state, auto-upload countdown, auto-upload cancellation persistence, PIREP upload payload/submission, upload success modal close behavior, and PIREP focus storage out of `HomeV2Page.tsx`.
  - Kept page-owned cleanup behavior injectable through callbacks: clearing dispatch/session state, resetting ACARS UI, route overlay reset, current-airport update, and navigation.
- Updated `HomeV2Page.tsx`.
  - Replaced page-local ACARS summary state/effects/handlers with the hook return values.
  - Cancel-flight cleanup now calls the hook reset method instead of manipulating upload state directly.

Page impact:
- `src/pages/HomeV2Page.tsx`: `2119` lines to `2087` lines.
- `src/features/acars/hooks/useAcarsSummaryUpload.ts`: about `275` lines.
- `src/pages/AcarsPage.tsx`: unchanged at about `2507` lines.

Verification:
- `corepack pnpm build` passed.

Notes:
- This completes the ACARS auto-upload/session summary extraction that was left page-local after the overlay UI move.
- The hook deliberately does not own dispatch API deletion/cancel behavior; it only owns the arrived-summary upload flow.

### 2026-05-05 Frontend Slice 22: Current Dispatch Sync Hook Extraction

Status: completed.

Scope:
- Added `src/features/dispatch/lib/currentDispatch.ts`.
  - Moved current dispatch response unwrapping, remote dispatch DTO mapping, dispatch mutation payload construction, delete endpoint construction, identity-lock patch detection, and remote/local merge behavior out of `HomeV2Page.tsx`.
- Added `src/features/dispatch/hooks/useCurrentDispatchSync.ts`.
  - Moved initial current-dispatch fetch, debounced draft PATCH persistence, route-overlay draft persistence, vCCA draft creation, remote dispatch deletion, and pre-ACARS dispatch lock/merge behavior into a dispatch feature hook.
  - Kept page-level UI cleanup and route overlay reset in Home V2 through explicit callbacks/return functions.
- Updated `HomeV2Page.tsx`.
  - Replaced page-local current dispatch API orchestration with `useCurrentDispatchSync`.
  - ACARS start now calls `lockDispatchBeforeStart(...)` before starting the local flight session.
  - SimBrief import and route overlay changes reuse the hook's draft persistence path.

Page impact:
- `src/pages/HomeV2Page.tsx`: `2087` lines to `1744` lines.
- `src/features/dispatch/hooks/useCurrentDispatchSync.ts`: about `171` lines.
- `src/features/dispatch/lib/currentDispatch.ts`: about `254` lines.
- `src/pages/AcarsPage.tsx`: unchanged at about `2507` lines.

Verification:
- `corepack pnpm build` passed.

Notes:
- Current dispatch persistence is now reusable outside the Home V2 route page.
- Local UI state such as dock/HUD visibility remains page-owned for now.

### 2026-05-05 Frontend Slice 23: Airport Selection and METAR Hook Extraction

Status: completed.

Scope:
- Added `src/features/dispatch/hooks/useHomeAirportSelection.ts`.
  - Moved draft departure/arrival text, selected airport state, airport search overlay state, debounced airport search, map airport pick conversion, clear logic, METAR lookup, and 5-minute METAR refresh timers out of `HomeV2Page.tsx`.
  - Kept Home V2-specific side effects injectable through callbacks: restoring the Quick Dispatch HUD for persisted local dispatches and clearing route/preflight state when an airport is cleared.
- Updated `HomeV2Page.tsx`.
  - Replaced page-local airport search and METAR state/effects/handlers with the hook return values.
  - Kept route availability checks and dispatch creation local because they still coordinate with route candidates and vCCA dispatch workflow.

Page impact:
- `src/pages/HomeV2Page.tsx`: `1744` lines to `1552` lines.
- `src/features/dispatch/hooks/useHomeAirportSelection.ts`: about `284` lines.
- `src/pages/AcarsPage.tsx`: unchanged at about `2507` lines.

Verification:
- `corepack pnpm build` passed.

Notes:
- Airport search and weather refresh are now isolated from the route page.
- The remaining route page state is increasingly orchestration-only: route availability, procedure catalog loading, ACARS entry checks, and SimBrief import.

### 2026-05-05 Frontend Slice 24: Procedure Catalog Hook Extraction

Status: completed.

Scope:
- Added `src/features/navdata/hooks/useProcedureCatalogs.ts`.
  - Moved departure runway/SID catalog loading and arrival runway/STAR/APPROACH catalog loading out of `HomeV2Page.tsx`.
  - Preserved the existing navdata debug logging for SID, STAR, and APPROACH responses.
  - Keeps empty/loading/error catalog state local to the navdata feature hook.
- Updated `HomeV2Page.tsx`.
  - Replaced two page-local navdata loading effects with `useProcedureCatalogs(dispatch)`.
  - Route overlay resolution and Quick Dispatch HUD continue to receive the same `departureProcedures` and `arrivalProcedures` props.

Page impact:
- `src/pages/HomeV2Page.tsx`: `1552` lines to `1436` lines.
- `src/features/navdata/hooks/useProcedureCatalogs.ts`: about `130` lines.
- `src/pages/AcarsPage.tsx`: unchanged at about `2507` lines.

Verification:
- `corepack pnpm build` passed.

Notes:
- Procedure catalog loading is now separated from page composition.
- This leaves route availability, ACARS entry checks, and SimBrief import as the biggest remaining Home V2 orchestration blocks.

### 2026-05-05 Frontend Slice 25: Home V2 Orchestration Batch Extraction

Status: completed.

Scope:
- Added `src/features/dispatch/hooks/useRouteAvailability.ts`.
  - Moved route candidate availability checks for the selected departure/arrival airports out of `HomeV2Page.tsx`.
- Added `src/features/dispatch/lib/localDispatch.ts`.
  - Moved local quick dispatch creation, local vCCA dispatch creation, and airline membership picking out of the route page.
- Added `src/features/acars/hooks/useAcarsEntryGate.ts`.
  - Moved ACARS start eligibility, vCCA required-field detection, cold-and-dark position checks, and one-shot missing-required notice triggering out of `HomeV2Page.tsx`.
- Added `src/features/acars/hooks/useHomeJourneyProgress.ts`.
  - Moved Home V2 journey progress, remaining distance/ETE, route progress marker, active distance, and live telemetry formatting out of the route page.
- Added `src/features/simbrief/hooks/useSimbriefDispatchImport.ts`.
  - Moved SimBrief import workflow, OFP validation, route mismatch notices, dispatch patching, route overlay refresh, and draft persistence callout out of `HomeV2Page.tsx`.
- Added `src/shared/ui/NoticeDialog.tsx`.
  - Replaced duplicated ACARS and SimBrief notice modal markup with a shared dialog component.

Page impact:
- `src/pages/HomeV2Page.tsx`: `1436` lines to `967` lines.
- `src/features/dispatch/hooks/useRouteAvailability.ts`: about `67` lines.
- `src/features/dispatch/lib/localDispatch.ts`: about `168` lines.
- `src/features/acars/hooks/useAcarsEntryGate.ts`: about `80` lines.
- `src/features/acars/hooks/useHomeJourneyProgress.ts`: about `149` lines.
- `src/features/simbrief/hooks/useSimbriefDispatchImport.ts`: about `128` lines.
- `src/shared/ui/NoticeDialog.tsx`: about `40` lines.
- `src/pages/AcarsPage.tsx`: unchanged at about `2507` lines.

Verification:
- `corepack pnpm build` passed.

Notes:
- Home V2 is now mostly a composition page plus a few remaining UI fallback sections and small page-level handlers.
- The largest remaining frontend opportunity is extracting the non-map fallback dashboard JSX or deciding whether it is still needed now that Home V2 is the default map-first home.

### 2026-05-05 Frontend Slice 26: Remove Home V2 Legacy Dashboard Fallback

Status: completed.

Scope:
- Removed the unreachable second `return (...)` from `src/pages/HomeV2Page.tsx`.
  - This block was the older non-map dashboard/fallback surface left behind after Home V2 became map-first.
  - It included the old bento dashboard, profile stats panel, quick dispatch input row, and embedded map fallback shell.
- Removed helper components and page-local derived values that only supported that fallback:
  - `BentoPanel`
  - `PanelLabel`
  - `ProfileSignal`
  - `StatHint`
  - old dashboard dispatch-state labels and profile stat placeholders

Page impact:
- `src/pages/HomeV2Page.tsx`: `967` lines to `609` lines.
- No new files added.
- `src/pages/AcarsPage.tsx`: unchanged at about `2507` lines.

Verification:
- `corepack pnpm build` passed.

Notes:
- Home V2 no longer contains an unreachable legacy dashboard branch.
- The page is now a compact map-first composition shell with remaining responsibilities around page-level handlers, notices, and summary fetch orchestration.

### Current Frontend Refactor State

Completed foundations:
- `features/acars/components`
- `features/acars/hooks`
- `features/dispatch/api.ts`
- `features/dispatch/components`
- `features/dispatch/hooks`
- `features/dispatch/lib`
- `features/dispatch/types.ts`
- `features/dispatch/uiTypes.ts`
- `features/maps/api.ts`
- `features/maps/components`
- `features/maps/types.ts`
- `features/maps/lib`
- `features/navdata/api.ts`
- `features/navdata/components`
- `features/navdata/hooks`
- `features/navdata/types.ts`
- `features/weather/api.ts`
- `features/weather/components`
- `features/weather/lib`
- `features/weather/types.ts`
- `features/simbrief/api.ts`
- `features/simbrief/hooks`
- `features/simbrief/types.ts`
- `features/acars/lib`
- `features/pireps/api.ts`
- `features/pireps/lib`
- `features/pireps/types.ts`
- `lib/nestedRecords.ts`
- `shared/ui`

Remaining large route files:
- `src/pages/HomeV2Page.tsx`: about `609` lines.
- `src/pages/HomePage.tsx`: about `4682` lines.
- `src/pages/AcarsPage.tsx`: about `2507` lines.
- `src/pages/PirepsPage.tsx`: about `1501` lines.

Recommended next slices:
1. Move Home V2 last-flight summary fetching into a small `usePilotActivitySummary` hook.
2. Extract the remaining Home V2 event handlers into focused hooks if the page needs to drop below 500 lines.
3. Decide whether old `HomePage.tsx` and `AcarsPage.tsx` should be archived next or refactored onto the shared modules.

Deferred:
- Rust `navdata/mod.rs` splitting should wait until frontend extraction is further along and current navdata behavior is stable.
- `HomePage.tsx` removal/archive should wait until Home V2 default-home routing has been verified over a release cycle.

## Naming Rules

- Use domain names over visual names: `dispatch`, `navdata`, `pireps`, `weather`, `maps`, `acars`.
- API modules should be named `api.ts`; mapping modules `mapper.ts`; pure logic `lib/*.ts`.
- React hooks should start with `use` and live beside the feature they orchestrate.
- Components should not export page-only helper functions.
- Rust command functions keep their existing Tauri names unless there is a deliberate frontend migration.

## Done Criteria

- No route page exceeds about 500 lines.
- No React component file exceeds about 800 lines unless it is an intentionally self-contained editor/map surface.
- No pure utility function lives inside a page file.
- No page file defines backend API response DTOs.
- `src-tauri/src/lib.rs` is mostly app setup and command registration.
- `src-tauri/src/navdata/mod.rs` is mostly `pub mod` declarations and re-exports.
- `pnpm build` passes after each frontend slice.
- `cargo check` or `pnpm tauri build` passes after each Rust slice.
