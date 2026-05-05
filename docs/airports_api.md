**Airport API**

基础地址：

```text
https://api.virtualcca.org/api
```

机场接口现在分三类：

- 地图轻量索引：给地图图层使用，字段少、可缓存
- 地图 bbox 查询：给数据量变大后的地图按视野加载使用
- 业务搜索/详情：给搜索框、签派表单、机场详情页使用

---

**1. 地图轻量机场索引**

```http
GET /api/airports/map-index
```

用途：

- 客户端启动后拉一次全量轻量机场索引
- 本地按 bbox / zoom / 搜索词过滤
- ACARS 地图、签派地图、PIREP 地图复用同一份缓存
- 点击机场时再请求 `/api/airports/:code` 获取完整详情

返回字段只包含地图渲染需要的数据：

```json
{
  "data": [
    {
      "icao": "ZBAA",
      "iata": "PEK",
      "name": "Beijing Capital",
      "lat": 40.0801,
      "lon": 116.5846,
      "base": true,
      "category": "large_airport",
      "updated_at": "2026-04-28 12:00:00+08"
    }
  ],
  "count": 1,
  "version": "528:2026-04-28 12:00:00+08",
  "updatedAt": "2026-04-28 12:00:00+08"
}
```

响应头：

- `ETag`：机场索引版本标识
- `Cache-Control: public, max-age=300, stale-while-revalidate=3600`

客户端缓存建议：

```ts
const res = await fetch(`${API_BASE_URL}/api/airports/map-index`, {
  headers: cachedEtag ? { 'If-None-Match': cachedEtag } : undefined,
});

if (res.status === 304) {
  // 继续使用本地缓存
} else {
  const etag = res.headers.get('ETag');
  const json = await res.json();
  // 缓存 json.data 和 etag
}
```

---

**2. 地图 bbox 查询**

```http
GET /api/airports/map?bbox=minLon,minLat,maxLon,maxLat&zoom=5&limit=500
```

查询参数：

- `bbox`：必填，格式为 `minLon,minLat,maxLon,maxLat`
- `zoom`：可选，地图 zoom；低 zoom 会服务端抽稀
- `limit`：可选，默认 `500`，最大 `2000`

示例：

```http
GET /api/airports/map?bbox=70,10,140,55&zoom=5&limit=500
GET /api/airports/map?bbox=115,35,118,42&zoom=8
```

返回结构：

```json
{
  "data": [
    {
      "icao": "ZBAA",
      "iata": "PEK",
      "name": "Beijing Capital",
      "lat": 40.0801,
      "lon": 116.5846,
      "base": true,
      "category": "large_airport",
      "updated_at": "2026-04-28 12:00:00+08"
    }
  ],
  "count": 1,
  "truncated": false
}
```

说明：

- 支持跨日期变更线的 bbox，例如 `bbox=170,-20,-170,20`
- 低 zoom 会按经纬度网格分桶，每个格子只返回优先级最高的几个机场
- 优先级排序：`base` > 大型/国际机场 > 中型/国内机场 > 其他

客户端调用示例：

```ts
const bbox = [70, 10, 140, 55].join(',');
const res = await fetch(`${API_BASE_URL}/api/airports/map?bbox=${bbox}&zoom=5&limit=500`);
const json = await res.json();
console.log(json.data);
```

---

**3. 获取机场列表（业务搜索）**

```http
GET /api/airports
```

用途：

- 搜索框
- 签派表单机场选择
- 管理/业务列表

不要把这个接口当地图 POI 接口使用。地图应该优先用 `/api/airports/map-index`。

支持查询参数：

- `q`：按 `ICAO / IATA / Name` 模糊搜索
- `base`：`true` 或 `false`
- `alternate`：`true` 或 `false`
- `limit`：返回数量，默认 `50`，最大 `200`

示例：

```http
GET /api/airports
GET /api/airports?limit=20
GET /api/airports?q=ZBAA
GET /api/airports?q=PEK
GET /api/airports?base=true
GET /api/airports?alternate=true&limit=100
```

返回结构：

```json
{
  "data": [
    {
      "id": 1,
      "icao_code": "ZBAA",
      "iata_code": "PEK",
      "name": "Beijing Capital",
      "latitude": 40.0801,
      "longitude": 116.5846,
      "country_iso2": "CN",
      "country_name": "China",
      "category": "large_airport",
      "is_base": true,
      "is_suitable_alternate": true,
      "airport_briefing_url": null,
      "taxi_in_minutes": null,
      "taxi_out_minutes": null,
      "preferred_alternates": null,
      "source_airport_id": 12345,
      "source_airport_icao": "ZBAA",
      "source_airport_iata": "PEK",
      "source_created_at": "2021-11-17T20:28:00.000Z",
      "source_updated_at": "2024-09-26T00:15:00.000Z",
      "created_at": "2026-04-19T00:00:00.000Z",
      "updated_at": "2026-04-28T00:00:00.000Z"
    }
  ],
  "count": 1
}
```

客户端调用示例：

```ts
const res = await fetch(`${API_BASE_URL}/api/airports?q=ZBAA&limit=20`);
const json = await res.json();
console.log(json.data);
```

---

**4. 获取单个机场详情**

```http
GET /api/airports/:code
```

`:code` 支持：

- ICAO，例如 `ZBAA`
- IATA，例如 `PEK`

示例：

```http
GET /api/airports/ZBAA
GET /api/airports/PEK
```

成功返回：

```json
{
  "data": {
    "id": 1,
    "icao_code": "ZBAA",
    "iata_code": "PEK",
    "name": "Beijing Capital",
    "latitude": 40.0801,
    "longitude": 116.5846,
    "category": "large_airport",
    "is_base": true,
    "is_suitable_alternate": true
  }
}
```

未找到时返回：

```json
{
  "error": "Airport not found"
}
```

HTTP 状态码：`404`

---

**客户端推荐封装**

- `getAirportMapIndex()`：启动后拉轻量索引，支持 ETag 缓存
- `getAirportsInBbox(params)`：地图数据量变大后的 bbox 查询备用
- `searchAirports(params)`：业务搜索，不用于地图频繁刷新
- `getAirport(code)`：按 ICAO/IATA 查详情

推荐地图图层链路：

```text
启动/进入地图 -> GET /api/airports/map-index -> 本地缓存 -> 本地 bbox 过滤渲染
点击机场 -> GET /api/airports/:code -> 展示详情
```
