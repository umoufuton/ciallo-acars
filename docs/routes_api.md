**Routes API**

基础地址：

```text
https://api.virtualcca.org/api
```

当前提供四个接口。

---

**1. 获取航线列表**

```http
GET /api/routes
```

支持查询参数：

- `q`：按 `出发机场 / 到达机场 / 航班号 / 呼号` 模糊搜索
- `departure`：按出发机场过滤
- `arrival`：按到达机场过滤
- `flightNumber`：按航班号精确过滤
- `callsign`：按呼号精确过滤
- `hidden`：`true` 或 `false`
- `sourceFleetId`：按可用机队源 ID 过滤
- `limit`：默认 `50`，最大 `200`

示例：

```http
GET /api/routes
GET /api/routes?limit=20
GET /api/routes?departure=ESSA&arrival=RJTT
GET /api/routes?flightNumber=NH222
GET /api/routes?callsign=ANA222
GET /api/routes?sourceFleetId=2441
GET /api/routes?q=RJTT
GET /api/routes?hidden=false
```

返回结构：

```json
{
  "data": [
    {
      "id": 1,
      "source_route_id": 1740765,
      "departure_airport_code": "ESSA",
      "arrival_airport_code": "RJTT",
      "route_type": "scheduled",
      "start_date": "2024-09-03T00:00:00.000Z",
      "end_date": null,
      "departure_time": null,
      "arrival_time": null,
      "callsign": "ANA222",
      "flight_number": "NH222",
      "altitude": null,
      "cost_index": 50,
      "flight_length": "13:45",
      "flight_distance_nm": 4407,
      "service_days": null,
      "routing": null,
      "remarks": null,
      "internal_remarks": null,
      "tags": null,
      "is_hidden": false,
      "flight_rules": null,
      "flight_type": null,
      "allow_callsign_change": true,
      "cs_defaults_username_opt1": false,
      "cs_defaults_username_opt2": false,
      "cs_defaults_aircraft_reg": false,
      "callsign_generator_str": null,
      "pax_lf_id": 222,
      "pax_luggage_lf_id": 223,
      "cargo_lf_id": 224,
      "cargo_volume_lf_id": null,
      "container_ids": [174, 180, 173],
      "fleet_source_ids": [2441, 2787, 8849, 8878],
      "source_deleted": false
    }
  ],
  "count": 1
}
```

---

**2. 获取单条航线**

```http
GET /api/routes/:identifier
```

`identifier` 支持：

- `source_route_id`，例如 `1740765`
- `flight_number`，例如 `NH222`
- `callsign`，例如 `ANA222`
- 内部数据库 `id`

示例：

```http
GET /api/routes/1740765
GET /api/routes/NH222
GET /api/routes/ANA222
```

成功返回：

```json
{
  "data": {
    "id": 1,
    "source_route_id": 1740765,
    "departure_airport_code": "ESSA",
    "arrival_airport_code": "RJTT",
    "callsign": "ANA222",
    "flight_number": "NH222",
    "flight_length": "13:45",
    "flight_distance_nm": 4407,
    "fleet_source_ids": [2441, 2787, 8849, 8878]
  }
}
```

未找到时：

```json
{
  "error": "Route not found"
}
```

状态码：`404`

---

**3. 获取航线可用机型**

```http
GET /api/routes/:identifier/fleet-types?operatorCode=CPA
```

用途：

- 根据一条航线的 `fleet_source_ids` 一次性返回可用机型。
- 替代客户端对每个 `sourceFleetId` 分别调用 `/api/aircraft?sourceFleetId=xxx&limit=1`。
- 服务端直接关联 `scheduled_routes.fleet_source_ids -> fleets.source_fleet_id`，并按 `type_code` 去重。
- 如果传入 `operatorCode`，服务端会把它当成 callsign prefix，例如 `CCA / CPA / CSZ / ANA`。
- 服务端根据 `callsign_prefixes.prefix_id` 过滤 `fleets.allowed_prefix_ids`，保证只返回当前呼号前缀可用的机队。

`identifier` 支持：

- 内部数据库 `id`，优先精确匹配
- `source_route_id`，例如 `1740765`
- `flight_number`，例如 `222`
- `callsign`，例如 `CPA222`

示例：

```http
GET /api/routes/1740765/fleet-types
GET /api/routes/NH222/fleet-types
GET /api/routes/ANA222/fleet-types
GET /api/routes/222/fleet-types?operatorCode=CPA
GET /api/routes/CPA222/fleet-types?operatorCode=CPA
```

返回结构：

```json
{
  "route": {
    "id": 1,
    "source_route_id": 1740765,
    "departure_icao": "ESSA",
    "arrival_icao": "RJTT",
    "flight_number": "NH222",
    "callsign": "ANA222",
    "operator_code": "ANA",
    "callsign_prefix": "ANA",
    "prefix_id": 643,
    "fleet_source_ids": [2441, 2787, 8849, 8878]
  },
  "data": [
    {
      "type_code": "B77W",
      "display_name": "Boeing 777-367ER",
      "fleet_ids": [1, 2],
      "source_fleet_ids": [2441, 2787],
      "aircraft_count": 8,
      "fleets": [
        {
          "id": 1,
          "source_fleet_id": 2441,
          "name": "Boeing 777-367ER",
          "type_code": "B77W",
          "type_category": "pax-containers",
          "hide_in_phoenix": false
        }
      ]
    }
  ],
  "count": 1,
  "debug": {
    "requested_callsign_prefix": "ANA",
    "resolved_callsign_prefix": "ANA",
    "prefix_id": 643,
    "before_prefix_filter_fleets": 6,
    "after_prefix_filter_fleets": 2,
    "prefix_filter_applied": true,
    "warning": null
  }
}
```

说明：

- `data` 已按 `type_code` 去重，客户端可直接作为左侧机型列表。
- 传入 `operatorCode` 后，`source_fleet_ids` 已经是当前 callsign prefix 可用的 fleet ids，前端不要再做跨前缀猜测。
- 排序遵循原航线 `fleet_source_ids` 的顺序，避免客户端重新排序。
- `aircraft_count` 是当前机型下、当前 operator 可用 fleet 的飞机数量。
- 如果 `debug.warning` 提示找不到 `prefix_id`，需要在服务端导入 `callsign_prefixes` 或设置 `CALLSIGN_PREFIX_MAP`。

---

**4. 获取航线可用飞机**

```http
GET /api/routes/:identifier/aircraft-options?operatorCode=CPA&typeCode=A333&q=B-L&limit=200
```

用途：

- 根据航线、航司和机型一次性返回可选飞机。
- 替代客户端循环调用 `/api/aircraft?sourceFleetId=xxx`。
- 后端负责 route fleet、operator prefix、type code 和注册号搜索的组合过滤。

查询参数：

- `operatorCode`：航司/呼号前缀，例如 `CPA`。建议必传。
- `typeCode`：机型 ICAO，例如 `A333`。可选。
- `q`：按注册号、飞机名、SELCal 模糊搜索。可选。
- `limit`：默认 `50`，最大 `200`。

示例：

```http
GET /api/routes/123/aircraft-options?operatorCode=CPA&typeCode=A333
GET /api/routes/CPA123/aircraft-options?operatorCode=CPA&typeCode=A333&q=B-L
```

返回结构：

```json
{
  "route": {
    "id": 123,
    "source_route_id": 1740765,
    "departure_icao": "VHHH",
    "arrival_icao": "RJTT",
    "flight_number": "123",
    "callsign": "CPA123",
    "operator_code": "CPA",
    "callsign_prefix": "CPA",
    "prefix_id": 643
  },
  "data": [
    {
      "id": 1,
      "source_aircraft_id": 32885,
      "registration": "B-LAA",
      "name": "Airbus A330-343",
      "selcal": "AB-CD",
      "passengers": 300,
      "source_fleet_id": 2441,
      "fleet_id": 10,
      "fleet_name": "Airbus A330-343",
      "fleet_type_code": "A333"
    }
  ],
  "count": 1,
  "debug": {
    "requested_callsign_prefix": "CPA",
    "resolved_callsign_prefix": "CPA",
    "prefix_id": 643,
    "before_prefix_filter_fleets": 6,
    "after_prefix_filter_fleets": 1,
    "prefix_filter_applied": true,
    "warning": null
  }
}
```

---

**Callsign Prefix 数据**

`CCA:265` 是航司实体，不是用于筛机队的 callsign prefix。

机队可用范围依赖 `fleets.allowed_prefix_ids`，这些 ID 对应 `callsign_prefixes.prefix_id`，例如：

```text
CCA -> 631
CPA -> 643
CSZ -> 681
ANA -> 707
```

部署时先跑迁移，再导入 callsign 表：

```bash
docker compose exec api node scripts/run-migrations.mjs
docker compose exec api node scripts/import-callsigns.mjs /data/callsigns.xlsx
```

如果暂时没有导入文件，也可以用环境变量兜底：

```env
CALLSIGN_PREFIX_MAP={"CCA":631,"CPA":643,"CSZ":681,"ANA":707}
```

未找到航线：

```json
{
  "error": "Route not found"
}
```

状态码：`404`

---

**客户端调用示例**

查询某条航线：

```ts
const res = await fetch(`${API_BASE_URL}/api/routes?departure=ESSA&arrival=RJTT`);
const json = await res.json();
console.log(json.data);
```

按航班号取单条：

```ts
const res = await fetch(`${API_BASE_URL}/api/routes/NH222`);
const json = await res.json();
console.log(json.data);
```

按机队筛选航线：

```ts
const res = await fetch(`${API_BASE_URL}/api/routes?sourceFleetId=2441&limit=100`);
const json = await res.json();
console.log(json.data);
```

获取航线可用机型：

```ts
const res = await fetch(`${API_BASE_URL}/api/routes/${routeId}/fleet-types?operatorCode=CPA`);
const json = await res.json();
console.log(json.data);
```

获取航线可用飞机：

```ts
const params = new URLSearchParams({
  operatorCode: "CPA",
  typeCode: "A333",
  limit: "200",
});
const res = await fetch(`${API_BASE_URL}/api/routes/${routeId}/aircraft-options?${params}`);
const json = await res.json();
console.log(json.data);
```

---

**建议你在客户端封装的方法**

- `searchRoutes(params)`
- `getRoute(identifier)`
- `getRouteFleetTypes(identifier, operatorCode)`
- `getRouteAircraftOptions(identifier, { operatorCode, typeCode, q, limit })`

