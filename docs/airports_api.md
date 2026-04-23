**Airport API**

基础地址：

```text
http://47.98.212.205/api
```

当前已提供两个接口。

**1. 获取机场列表**

```http
GET /api/airports
```

支持查询参数：

- `q`：按 `ICAO / IATA / Name` 模糊搜索
- `base`：`true` 或 `false`
- `alternate`：`true` 或 `false`
- `limit`：返回数量，默认 `50`，最大 `200`

示例：

```http
GET /api/airports
GET /api/airports?limit=20
GET /api/airports?q=Kish
GET /api/airports?q=OIBK
GET /api/airports?base=true
GET /api/airports?alternate=true&limit=100
```

返回结构：

```json
{
  "data": [
    {
      "id": 1,
      "icao_code": "OIBK",
      "iata_code": "KIH",
      "name": "Kish International Airport",
      "category": null,
      "is_base": false,
      "is_suitable_alternate": true,
      "airport_briefing_url": null,
      "taxi_in_minutes": null,
      "taxi_out_minutes": null,
      "preferred_alternates": null,
      "sb_alt_radius": null,
      "sb_alt_min_ceiling": null,
      "sb_alt_min_rwy_length": null,
      "sb_alt_avoid_bad_weather": false,
      "sb_alt_exclude_airports": null,
      "sb_takeoff_alt_code": null,
      "sb_alt_1_code": null,
      "sb_alt_2_code": null,
      "sb_alt_3_code": null,
      "sb_alt_4_code": null,
      "passenger_lf_id": null,
      "luggage_lf_id": null,
      "cargo_weight_lf_id": null,
      "cargo_volume_lf_id": null,
      "container_ids": null,
      "source_deleted": false,
      "source_airport_id": 46459,
      "source_airport_icao": "OIBK",
      "source_airport_iata": "KIH",
      "source_created_at": "2021-11-17T20:28:00.000Z",
      "source_updated_at": "2024-09-26T00:15:00.000Z",
      "created_at": "2026-04-19T00:00:00.000Z",
      "updated_at": "2026-04-19T00:00:00.000Z"
    }
  ],
  "count": 1
}
```

**2. 获取单个机场**

```http
GET /api/airports/:code
```

这里的 `:code` 可以传：

- ICAO，例如 `OIBK`
- IATA，例如 `KIH`

示例：

```http
GET /api/airports/OIBK
GET /api/airports/KIH
```

成功返回：

```json
{
  "data": {
    "id": 1,
    "icao_code": "OIBK",
    "iata_code": "KIH",
    "name": "Kish International Airport",
    "category": null,
    "is_base": false,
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

**客户端调用建议**

列表搜索：

```ts
const res = await fetch("http://47.98.212.205/api/airports?q=OIBK&limit=20");
const json = await res.json();
console.log(json.data);
```

单机场查询：

```ts
const res = await fetch("http://47.98.212.205/api/airports/OIBK");
const json = await res.json();
console.log(json.data);
```
