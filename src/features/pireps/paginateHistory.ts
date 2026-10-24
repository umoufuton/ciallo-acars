type Page = { data?: unknown[] | null; total?: unknown };

/** Load the complete archive, including APIs which cap the requested page size. */
export async function paginateHistory(
  fetchPage: (limit: number, offset: number) => Promise<Page>,
  isCurrent: () => boolean = () => true,
  onProgress?: (loaded: number, total: number | null) => void,
) {
  const rows: unknown[] = [];
  const seen = new Set<string>();
  let offset = 0;
  while (isCurrent()) {
    const response = await fetchPage(100, offset);
    if (!isCurrent()) throw new Error('History request superseded');
    const chunk = Array.isArray(response.data) ? response.data : [];
    const totalValue = response.total == null || response.total === '' ? NaN : Number(response.total);
    const total = Number.isFinite(totalValue) && totalValue >= 0 ? totalValue : null;
    if (!chunk.length) {
      if (total != null && offset < total) throw new Error('History ended before the reported total');
      return rows;
    }
    let added = 0;
    for (const row of chunk) {
      const record = row && typeof row === 'object' ? row as Record<string, unknown> : null;
      const identity = record?.id ?? record?.source_pirep_id;
      const key = identity == null ? JSON.stringify(row) : `${record?.source_system ?? ''}:${identity}`;
      if (seen.has(key)) continue;
      seen.add(key);
      rows.push(row);
      added++;
    }
    if (!added) throw new Error('History pagination repeated a page');
    offset += chunk.length;
    onProgress?.(rows.length, total);
    if (total != null && offset >= total) {
      if (rows.length < total) throw new Error('History changed during pagination; retry to load a consistent archive');
      return rows;
    }
    // With no total, continue to an empty page; some servers silently cap limit.
  }
  throw new Error('History request superseded');
}
