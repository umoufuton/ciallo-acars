import type { AirportMapPoint } from '@/features/maps/types';

export function createAirportChartIcon(L: typeof import('leaflet'), airport: AirportMapPoint) {
  return L.divIcon({
    className: 'airport-chart-marker-shell',
    iconSize: [18, 18],
    iconAnchor: [9, 9],
    html: `<span class="airport-chart-marker${airport.isBase ? ' is-base' : ''}" aria-hidden="true"><span class="airport-chart-marker-runway"></span></span>`,
  });
}

export function createLiveAircraftIcon(L: typeof import('leaflet'), heading: number) {
  const normalizedHeading = Number.isFinite(heading) ? ((heading % 360) + 360) % 360 : 0;
  return L.divIcon({
    className: 'home-acars-aircraft-marker-shell',
    iconSize: [34, 34],
    iconAnchor: [17, 17],
    html: `
      <span class="home-acars-aircraft-marker" aria-hidden="true">
        <span class="home-acars-aircraft-halo"></span>
        <span class="home-acars-aircraft-status"></span>
        <svg class="home-acars-aircraft-icon" viewBox="0 0 24 24" style="transform: rotate(${normalizedHeading}deg)">
          <path d="M12 2.75 14.35 10.05 21 13.25v2.05l-6.5-.9-1.55 6.1h-1.9l-1.55-6.1-6.5.9v-2.05l6.65-3.2L12 2.75Z" />
        </svg>
      </span>
    `,
  });
}

export function createRemoteAircraftIcon(L: typeof import('leaflet'), heading: number, selected = false) {
  const normalizedHeading = Number.isFinite(heading) ? ((heading % 360) + 360) % 360 : 0;
  return L.divIcon({
    className: 'home-remote-aircraft-marker-shell',
    iconSize: selected ? [38, 38] : [32, 32],
    iconAnchor: selected ? [19, 19] : [16, 16],
    html: `
      <span class="home-remote-aircraft-marker${selected ? ' is-selected' : ''}" aria-hidden="true">
        <span class="home-remote-aircraft-halo"></span>
        <span class="home-remote-aircraft-status"></span>
        <svg class="home-remote-aircraft-icon" viewBox="0 0 24 24" style="transform: rotate(${normalizedHeading}deg)">
          <path d="M12 2.75 14.35 10.05 21 13.25v2.05l-6.5-.9-1.55 6.1h-1.9l-1.55-6.1-6.5.9v-2.05l6.65-3.2L12 2.75Z" />
        </svg>
      </span>
    `,
  });
}
