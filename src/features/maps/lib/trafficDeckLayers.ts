import type { Layer, PickingInfo } from '@deck.gl/core';
import { IconLayer } from '@deck.gl/layers';
import {
  AIRCRAFT_DECK_ICON_ATLAS,
  AIRCRAFT_DECK_ICON_MAPPING,
  type LiveTrafficAircraftDatum,
  type OwnshipAircraftDatum,
} from '@/features/maps/lib/trafficDeckLayer';

type LiveTrafficDeckLayerOptions = {
  liveTrafficAircraftData: LiveTrafficAircraftDatum[];
  onLiveTrafficHover: (info: PickingInfo) => void;
  onLiveTrafficClick: (info: PickingInfo) => boolean;
};

type OwnshipDeckLayerOptions = {
  ownshipAircraftData: OwnshipAircraftDatum[];
  onOwnshipHover: (info: PickingInfo) => void;
};

export function buildLiveTrafficDeckLayers({
  liveTrafficAircraftData,
  onLiveTrafficHover,
  onLiveTrafficClick,
}: LiveTrafficDeckLayerOptions): Layer[] {
  if (liveTrafficAircraftData.length === 0) return [];
  return [
    new IconLayer<LiveTrafficAircraftDatum>({
      id: 'gl-live-traffic-aircraft',
      data: liveTrafficAircraftData,
      iconAtlas: AIRCRAFT_DECK_ICON_ATLAS,
      iconMapping: AIRCRAFT_DECK_ICON_MAPPING,
      pickable: true,
      alphaCutoff: 0.02,
      billboard: true,
      sizeUnits: 'pixels',
      getIcon: () => 'aircraft',
      getSize: (aircraft) => aircraft.size,
      getPosition: (aircraft) => aircraft.position,
      getAngle: (aircraft) => aircraft.heading,
      getColor: (aircraft) => aircraft.color,
      parameters: { depthTest: false } as any,
      onHover: onLiveTrafficHover,
      onClick: onLiveTrafficClick,
    }) as unknown as Layer,
  ];
}

export function buildOwnshipDeckLayers({ ownshipAircraftData, onOwnshipHover }: OwnshipDeckLayerOptions): Layer[] {
  if (ownshipAircraftData.length === 0) return [];
  return [
    new IconLayer<OwnshipAircraftDatum>({
      id: 'gl-ownship-aircraft',
      data: ownshipAircraftData,
      iconAtlas: AIRCRAFT_DECK_ICON_ATLAS,
      iconMapping: AIRCRAFT_DECK_ICON_MAPPING,
      pickable: true,
      alphaCutoff: 0.02,
      billboard: true,
      sizeUnits: 'pixels',
      getIcon: () => 'aircraft',
      getSize: (aircraft) => aircraft.size,
      getPosition: (aircraft) => aircraft.position,
      getAngle: (aircraft) => aircraft.heading,
      getColor: (aircraft) => aircraft.color,
      parameters: { depthTest: false } as any,
      onHover: onOwnshipHover,
    }) as unknown as Layer,
  ];
}
