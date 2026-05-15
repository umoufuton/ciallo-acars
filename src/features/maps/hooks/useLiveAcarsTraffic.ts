import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fetchLiveAcarsFlights, fetchLiveAcarsTrack } from '@/features/acars/api/live';
import type { LiveAcarsFlight, LiveAcarsTrackPoint } from '@/features/acars/types/live';

const LIVE_TRAFFIC_REFRESH_MS = 5000;
const TRACK_REFRESH_MS = 5000;

type UseLiveAcarsTrafficParams = {
  token: string | null;
  localClientFlightId?: string | null;
};

function validFlight(row: LiveAcarsFlight) {
  return Number.isFinite(row.latitude) && Number.isFinite(row.longitude);
}

export function useLiveAcarsTraffic({ token, localClientFlightId }: UseLiveAcarsTrafficParams) {
  const [traffic, setTraffic] = useState<LiveAcarsFlight[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [selectedPublicId, setSelectedPublicId] = useState<string | null>(null);
  const [selectedTrack, setSelectedTrack] = useState<LiveAcarsTrackPoint[]>([]);
  const [selectedFlightSnapshot, setSelectedFlightSnapshot] = useState<LiveAcarsFlight | null>(null);
  const selectedSinceRef = useRef<string | null>(null);

  useEffect(() => {
    if (!token) {
      setTraffic([]);
      setTotalCount(0);
      setSelectedPublicId(null);
      setSelectedTrack([]);
      setSelectedFlightSnapshot(null);
      selectedSinceRef.current = null;
      return;
    }

    let cancelled = false;
    let controller: AbortController | null = null;

    const loadTraffic = async () => {
      controller?.abort();
      controller = new AbortController();
      try {
        const response = await fetchLiveAcarsFlights(token, controller.signal);
        if (cancelled) return;
        const rows = (response.data ?? []).filter(validFlight);
        setTotalCount(typeof response.count === 'number' && Number.isFinite(response.count) ? response.count : rows.length);
        setTraffic(rows.filter((row) => row.client_flight_id !== localClientFlightId));
      } catch (error) {
        if (cancelled || (error instanceof Error && error.name === 'AbortError')) return;
        setTraffic((current) => current);
      }
    };

    void loadTraffic();
    const timer = window.setInterval(loadTraffic, LIVE_TRAFFIC_REFRESH_MS);
    return () => {
      cancelled = true;
      controller?.abort();
      window.clearInterval(timer);
    };
  }, [localClientFlightId, token]);

  const selectedTraffic = useMemo(() => {
    if (!selectedPublicId) return null;
    return traffic.find((flight) => flight.public_id === selectedPublicId) ?? selectedFlightSnapshot;
  }, [selectedFlightSnapshot, selectedPublicId, traffic]);

  const selectTraffic = useCallback((flight: LiveAcarsFlight) => {
    setSelectedPublicId(flight.public_id);
    setSelectedFlightSnapshot(flight);
    setSelectedTrack([]);
    selectedSinceRef.current = null;
  }, []);

  const clearSelectedTraffic = useCallback(() => {
    setSelectedPublicId(null);
    setSelectedFlightSnapshot(null);
    setSelectedTrack([]);
    selectedSinceRef.current = null;
  }, []);

  useEffect(() => {
    if (!token || !selectedPublicId) return;

    let cancelled = false;
    let controller: AbortController | null = null;

    const loadTrack = async () => {
      controller?.abort();
      controller = new AbortController();
      try {
        const response = await fetchLiveAcarsTrack(token, selectedPublicId, {
          since: selectedSinceRef.current,
          signal: controller.signal,
        });
        if (cancelled) return;
        if (response.flight) setSelectedFlightSnapshot(response.flight);
        const rows = (response.data ?? []).filter((point) => Number.isFinite(point.latitude) && Number.isFinite(point.longitude));
        setSelectedTrack((current) => {
          const next = selectedSinceRef.current ? [...current, ...rows] : rows;
          const latest = next[next.length - 1]?.sampled_at ?? response.next_since ?? selectedSinceRef.current;
          selectedSinceRef.current = latest ?? null;
          return next;
        });
      } catch (error) {
        if (cancelled || (error instanceof Error && error.name === 'AbortError')) return;
      }
    };

    void loadTrack();
    const timer = window.setInterval(loadTrack, TRACK_REFRESH_MS);
    return () => {
      cancelled = true;
      controller?.abort();
      window.clearInterval(timer);
    };
  }, [selectedPublicId, token]);

  return {
    traffic,
    totalCount,
    selectedTraffic,
    selectedTrack,
    selectedPublicId,
    selectTraffic,
    clearSelectedTraffic,
  };
}
