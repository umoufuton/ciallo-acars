import { eventTime } from '@/features/acars/lib/events';
import { collectNestedRecords, pickNestedString } from '@/lib/nestedRecords';

export function pickLatestPirepTimestamp(rows: unknown[]): number | null {
  const keys = ['on_blocks_time', 'actual_in', 'actual_on', 'submitted_at', 'source_created_at', 'created_at'];
  let latest: number | null = null;
  for (const row of rows) {
    const records = collectNestedRecords(row);
    if (records.length === 0) continue;
    const timestamp = pickNestedString(records, keys);
    const ms = eventTime(timestamp);
    if (ms == null) continue;
    if (latest == null || ms > latest) latest = ms;
  }
  return latest;
}
