import type { Layer, PickingInfo } from '@deck.gl/core';
import { PathLayer, ScatterplotLayer } from '@deck.gl/layers';
import type { RoutePathDatum, RoutePointDatum, TrackPathDatum } from '@/features/maps/lib/routeDeckLayer';

type RouteDeckLayerOptions = {
  routePaths: RoutePathDatum[];
  routePointInfoEnabled: boolean;
  routePoints: RoutePointDatum[];
  onRoutePointHover: (info: PickingInfo) => void;
};

type TrackDeckLayerOptions = {
  selectedTrackPaths: TrackPathDatum[];
  acarsTrackPaths: TrackPathDatum[];
};

export function buildRouteDeckLayers({
  routePaths,
  routePointInfoEnabled,
  routePoints,
  onRoutePointHover,
}: RouteDeckLayerOptions): Layer[] {
  const layers: Layer[] = [];

  if (routePaths.length > 0) {
    layers.push(
      new PathLayer<RoutePathDatum>({
        id: 'gl-route-paths',
        data: routePaths,
        getPath: (route) => route.path,
        getColor: (route) => route.color,
        getWidth: (route) => route.width,
        widthUnits: 'pixels',
        jointRounded: true,
        capRounded: true,
        parameters: { depthTest: false } as any,
      }) as unknown as Layer,
    );
  }

  if (routePointInfoEnabled && routePoints.length > 0) {
    layers.push(
      new ScatterplotLayer<RoutePointDatum>({
        id: 'gl-route-points',
        data: routePoints,
        pickable: true,
        radiusUnits: 'pixels',
        getRadius: 4,
        getPosition: (datum) => datum.position,
        getFillColor: [251, 113, 133, 190],
        getLineColor: [255, 228, 230, 220],
        stroked: true,
        lineWidthUnits: 'pixels',
        getLineWidth: 1,
        onHover: onRoutePointHover,
      }) as unknown as Layer,
    );
  }

  return layers;
}

export function buildTrackDeckLayers({ selectedTrackPaths, acarsTrackPaths }: TrackDeckLayerOptions): Layer[] {
  const layers: Layer[] = [];

  if (selectedTrackPaths.length > 0) {
    layers.push(
      new PathLayer<TrackPathDatum>({
        id: 'gl-selected-live-track-glow',
        data: selectedTrackPaths,
        getPath: (segment) => segment.path,
        getColor: (segment) => segment.glowColor,
        getWidth: 8,
        widthUnits: 'pixels',
        jointRounded: true,
        capRounded: true,
        parameters: { depthTest: false } as any,
      }) as unknown as Layer,
      new PathLayer<TrackPathDatum>({
        id: 'gl-selected-live-track',
        data: selectedTrackPaths,
        getPath: (segment) => segment.path,
        getColor: (segment) => segment.color,
        getWidth: 2.8,
        widthUnits: 'pixels',
        jointRounded: true,
        capRounded: true,
        parameters: { depthTest: false } as any,
      }) as unknown as Layer,
    );
  }

  if (acarsTrackPaths.length > 0) {
    layers.push(
      new PathLayer<TrackPathDatum>({
        id: 'gl-local-acars-track-glow',
        data: acarsTrackPaths,
        getPath: (segment) => segment.path,
        getColor: (segment) => segment.glowColor,
        getWidth: 7,
        widthUnits: 'pixels',
        jointRounded: true,
        capRounded: true,
        parameters: { depthTest: false } as any,
      }) as unknown as Layer,
      new PathLayer<TrackPathDatum>({
        id: 'gl-local-acars-track',
        data: acarsTrackPaths,
        getPath: (segment) => segment.path,
        getColor: (segment) => segment.color,
        getWidth: 3.2,
        widthUnits: 'pixels',
        jointRounded: true,
        capRounded: true,
        parameters: { depthTest: false } as any,
      }) as unknown as Layer,
    );
  }

  return layers;
}
