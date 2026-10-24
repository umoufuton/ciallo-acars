export type TrackDeckColor = [number, number, number, number];

function altitudeTrackRatio(altitude: number, minAltitude: number, maxAltitude: number) {
  const range = Math.max(maxAltitude - minAltitude, 1);
  return Math.min(1, Math.max(0, (altitude - minAltitude) / range));
}

function altitudeTrackHue(altitude: number, minAltitude: number, maxAltitude: number) {
  return 190 + altitudeTrackRatio(altitude, minAltitude, maxAltitude) * 120;
}

function hslToRgb(hue: number, saturation: number, lightness: number): [number, number, number] {
  const s = saturation / 100;
  const l = lightness / 100;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs((hue / 60) % 2 - 1));
  const m = l - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;

  if (hue < 60) {
    r = c;
    g = x;
  } else if (hue < 120) {
    r = x;
    g = c;
  } else if (hue < 180) {
    g = c;
    b = x;
  } else if (hue < 240) {
    g = x;
    b = c;
  } else if (hue < 300) {
    r = x;
    b = c;
  } else {
    r = c;
    b = x;
  }

  return [
    Math.round((r + m) * 255),
    Math.round((g + m) * 255),
    Math.round((b + m) * 255),
  ];
}

export function altitudeTrackColor(altitude: number, minAltitude: number, maxAltitude: number) {
  const hue = altitudeTrackHue(altitude, minAltitude, maxAltitude);
  return `hsl(${hue}, 84%, 62%)`;
}

export function altitudeTrackDeckColor(
  altitude: number,
  minAltitude: number,
  maxAltitude: number,
  alpha = 255,
): TrackDeckColor {
  return [...hslToRgb(altitudeTrackHue(altitude, minAltitude, maxAltitude), 84, 62), alpha];
}
