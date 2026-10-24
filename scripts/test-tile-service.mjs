function readArg(flag, fallback = null) {
  const index = process.argv.indexOf(flag);
  if (index === -1) return fallback;
  return process.argv[index + 1] ?? fallback;
}

function readNumberArg(flag, fallback) {
  const raw = readArg(flag, null);
  if (raw == null) return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value)) {
    throw new Error(`${flag} must be a finite number`);
  }
  return value;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function buildTemplate(provider) {
  switch (provider) {
    case 'carto':
      return 'https://{s}.basemaps.cartocdn.com/dark_nolabels/{z}/{x}/{y}.png';
    case 'osm':
      return 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
    case 'amap':
      return 'https://webrd0{s}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=8&x={x}&y={y}&z={z}';
    default:
      throw new Error(`unsupported provider: ${provider}`);
  }
}

function buildSubdomains(provider) {
  switch (provider) {
    case 'carto':
      return ['a', 'b', 'c'];
    case 'amap':
      return ['1', '2', '3', '4'];
    default:
      return [''];
  }
}

function buildTileGrid(z, x, y, radius, provider) {
  const subdomains = buildSubdomains(provider);
  const template = buildTemplate(provider);
  const tiles = [];
  let index = 0;
  for (let dy = -radius; dy <= radius; dy += 1) {
    for (let dx = -radius; dx <= radius; dx += 1) {
      const tileX = x + dx;
      const tileY = y + dy;
      const subdomain = subdomains[index % subdomains.length];
      const url = template
        .replace('{s}', subdomain)
        .replace('{z}', String(z))
        .replace('{x}', String(tileX))
        .replace('{y}', String(tileY));
      tiles.push({
        id: `${z}/${tileX}/${tileY}`,
        url,
      });
      index += 1;
    }
  }
  return tiles;
}

async function fetchTile(url, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const startedAt = Date.now();
  try {
    const response = await fetch(url, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        Accept: 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8',
        'Cache-Control': 'no-cache',
        Pragma: 'no-cache',
      },
    });
    const buffer = await response.arrayBuffer();
    return {
      ok: response.ok,
      status: response.status,
      contentType: response.headers.get('content-type') ?? '',
      bytes: buffer.byteLength,
      durationMs: Date.now() - startedAt,
      error: null,
    };
  } catch (error) {
    return {
      ok: false,
      status: null,
      contentType: '',
      bytes: 0,
      durationMs: Date.now() - startedAt,
      error: error instanceof Error ? error.message : String(error),
    };
  } finally {
    clearTimeout(timer);
  }
}

async function runConcurrent(items, concurrency, worker) {
  const results = new Array(items.length);
  let cursor = 0;

  async function consume() {
    while (true) {
      const current = cursor;
      cursor += 1;
      if (current >= items.length) return;
      results[current] = await worker(items[current], current);
    }
  }

  const workers = Array.from({ length: Math.max(1, concurrency) }, () => consume());
  await Promise.all(workers);
  return results;
}

function summarizeRound(results) {
  const byStatus = new Map();
  const byError = new Map();
  let success = 0;
  let failed = 0;
  let totalBytes = 0;
  let totalDuration = 0;

  for (const result of results) {
    totalDuration += result.durationMs;
    totalBytes += result.bytes;
    if (result.ok) {
      success += 1;
      byStatus.set(result.status, (byStatus.get(result.status) ?? 0) + 1);
    } else {
      failed += 1;
      if (result.status != null) {
        byStatus.set(result.status, (byStatus.get(result.status) ?? 0) + 1);
      } else {
        byError.set(result.error ?? 'unknown', (byError.get(result.error ?? 'unknown') ?? 0) + 1);
      }
    }
  }

  return {
    success,
    failed,
    avgDurationMs: results.length ? Math.round(totalDuration / results.length) : 0,
    totalBytes,
    byStatus,
    byError,
  };
}

function formatMap(map) {
  const parts = [];
  for (const [key, value] of map.entries()) {
    parts.push(`${key}:${value}`);
  }
  return parts.length ? parts.join(', ') : '-';
}

async function main() {
  const provider = readArg('--provider', 'carto');
  const z = readNumberArg('--z', 7);
  const x = readNumberArg('--x', 115);
  const y = readNumberArg('--y', 51);
  const radius = readNumberArg('--radius', 1);
  const rounds = readNumberArg('--rounds', 20);
  const concurrency = readNumberArg('--concurrency', 6);
  const delayMs = readNumberArg('--delay', 300);
  const timeoutMs = readNumberArg('--timeout', 8000);

  const tiles = buildTileGrid(z, x, y, radius, provider);

  console.log(`provider=${provider}`);
  console.log(`grid=${tiles.length} tiles around ${z}/${x}/${y} radius=${radius}`);
  console.log(`rounds=${rounds} concurrency=${concurrency} delayMs=${delayMs} timeoutMs=${timeoutMs}`);
  console.log('');

  let aggregateSuccess = 0;
  let aggregateFailed = 0;
  const aggregateStatus = new Map();
  const aggregateErrors = new Map();

  for (let round = 1; round <= rounds; round += 1) {
    const stamp = new Date().toLocaleTimeString('zh-CN', { hour12: false });
    const results = await runConcurrent(tiles, concurrency, async (tile) => {
      const result = await fetchTile(tile.url, timeoutMs);
      return {
        ...tile,
        ...result,
      };
    });
    const summary = summarizeRound(results);
    aggregateSuccess += summary.success;
    aggregateFailed += summary.failed;
    for (const [key, value] of summary.byStatus.entries()) {
      aggregateStatus.set(key, (aggregateStatus.get(key) ?? 0) + value);
    }
    for (const [key, value] of summary.byError.entries()) {
      aggregateErrors.set(key, (aggregateErrors.get(key) ?? 0) + value);
    }

    const sampleFailure = results.find((item) => !item.ok);
    console.log(
      `[${stamp}] round=${round}/${rounds} ok=${summary.success} fail=${summary.failed} avg=${summary.avgDurationMs}ms bytes=${summary.totalBytes}`,
    );
    console.log(`  status=${formatMap(summary.byStatus)} error=${formatMap(summary.byError)}`);
    if (sampleFailure) {
      console.log(
        `  sampleFail tile=${sampleFailure.id} status=${sampleFailure.status ?? '-'} error=${sampleFailure.error ?? '-'} url=${sampleFailure.url}`,
      );
    }
    if (round < rounds && delayMs > 0) {
      await sleep(delayMs);
    }
  }

  console.log('');
  console.log('aggregate');
  console.log(`  ok=${aggregateSuccess} fail=${aggregateFailed}`);
  console.log(`  status=${formatMap(aggregateStatus)}`);
  console.log(`  error=${formatMap(aggregateErrors)}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack || error.message : String(error));
  process.exitCode = 1;
});
