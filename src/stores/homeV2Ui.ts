import type { SetStateAction } from 'react';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

type HomeV2MapView = {
  center: [number, number];
  zoom: number;
};

export type QuickDispatchWorkspaceTab = 'dispatch' | 'ofp';

interface HomeV2UiStore {
  quickDispatchHudOpen: boolean;
  quickDispatchHudCollapsed: boolean;
  quickDispatchWorkspaceTab: QuickDispatchWorkspaceTab;
  quickDispatchPreflight: boolean;
  acarsLogExpanded: boolean;
  mapView: HomeV2MapView;
  weatherEnabled: boolean;
  windRequested: boolean;
  windOpacity: number;
  labelsEnabled: boolean;
  airportLayerEnabled: boolean;
  airportGroundLayerEnabled: boolean;
  vatsimLayerEnabled: boolean;
  routePointInfoEnabled: boolean;
  setQuickDispatchHudOpen: (value: boolean) => void;
  setQuickDispatchHudCollapsed: (value: boolean) => void;
  setQuickDispatchWorkspaceTab: (value: QuickDispatchWorkspaceTab) => void;
  setQuickDispatchPreflight: (value: boolean) => void;
  setAcarsLogExpanded: (value: SetStateAction<boolean>) => void;
  resetDispatchUi: () => void;
  setMapView: (view: HomeV2MapView) => void;
  setWeatherEnabled: (value: boolean) => void;
  setWindRequested: (value: boolean) => void;
  setWindOpacity: (value: number) => void;
  setLabelsEnabled: (value: boolean) => void;
  setAirportLayerEnabled: (value: boolean) => void;
  setAirportGroundLayerEnabled: (value: boolean) => void;
  setVatsimLayerEnabled: (value: boolean) => void;
  setRoutePointInfoEnabled: (value: boolean) => void;
}

export const useHomeV2UiStore = create<HomeV2UiStore>()(
  persist(
    (set) => ({
      quickDispatchHudOpen: false,
      quickDispatchHudCollapsed: false,
      quickDispatchWorkspaceTab: 'dispatch',
      quickDispatchPreflight: false,
      acarsLogExpanded: false,
      mapView: {
        center: [33.5, 96.5],
        zoom: 4,
      },
      weatherEnabled: true,
      windRequested: false,
      windOpacity: 50,
      labelsEnabled: false,
      airportLayerEnabled: true,
      airportGroundLayerEnabled: false,
      vatsimLayerEnabled: false,
      routePointInfoEnabled: true,
      setQuickDispatchHudOpen: (value) => set({ quickDispatchHudOpen: value }),
      setQuickDispatchHudCollapsed: (value) => set({ quickDispatchHudCollapsed: value }),
      setQuickDispatchWorkspaceTab: (value) => set({ quickDispatchWorkspaceTab: value }),
      setQuickDispatchPreflight: (value) => set({ quickDispatchPreflight: value }),
      setAcarsLogExpanded: (value) =>
        set((state) => ({
          acarsLogExpanded: typeof value === 'function' ? value(state.acarsLogExpanded) : value,
        })),
      resetDispatchUi: () =>
        set({
          quickDispatchHudOpen: false,
          quickDispatchHudCollapsed: false,
          quickDispatchWorkspaceTab: 'dispatch',
          quickDispatchPreflight: false,
          acarsLogExpanded: false,
        }),
      setMapView: (view) => set({ mapView: view }),
      setWeatherEnabled: (value) => set({ weatherEnabled: value }),
      setWindRequested: (value) => set({ windRequested: value }),
      setWindOpacity: (value) => set({ windOpacity: Math.max(20, Math.min(85, value)) }),
      setLabelsEnabled: (value) => set({ labelsEnabled: value }),
      setAirportLayerEnabled: (value) => set({ airportLayerEnabled: value }),
      setAirportGroundLayerEnabled: (value) => set({ airportGroundLayerEnabled: value }),
      setVatsimLayerEnabled: (value) => set({ vatsimLayerEnabled: value }),
      setRoutePointInfoEnabled: (value) => set({ routePointInfoEnabled: value }),
    }),
    {
      name: 'ciallo:home-v2-layer-controls:v1',
      storage: createJSONStorage(() => localStorage),
      partialize: (state) => ({
        weatherEnabled: state.weatherEnabled,
        windRequested: state.windRequested,
        windOpacity: state.windOpacity,
        labelsEnabled: state.labelsEnabled,
        airportLayerEnabled: state.airportLayerEnabled,
        airportGroundLayerEnabled: state.airportGroundLayerEnabled,
        vatsimLayerEnabled: state.vatsimLayerEnabled,
        routePointInfoEnabled: state.routePointInfoEnabled,
      }),
    },
  ),
);
