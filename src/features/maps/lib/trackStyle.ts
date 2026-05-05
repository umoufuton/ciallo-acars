export function altitudeTrackColor(altitude: number, minAltitude: number, maxAltitude: number) {
  const range = Math.max(maxAltitude - minAltitude, 1);
  const ratio = Math.min(1, Math.max(0, (altitude - minAltitude) / range));
  const hue = 190 + ratio * 120;
  return `hsl(${hue}, 84%, 62%)`;
}
