**Routes API**

基础地址：

```text
http://47.98.212.205/api
```

当前提供两个接口。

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

**客户端调用示例**

查询某条航线：

```ts
const res = await fetch("http://47.98.212.205/api/routes?departure=ESSA&arrival=RJTT");
const json = await res.json();
console.log(json.data);
```

按航班号取单条：

```ts
const res = await fetch("http://47.98.212.205/api/routes/NH222");
const json = await res.json();
console.log(json.data);
```

按机队筛选航线：

```ts
const res = await fetch("http://47.98.212.205/api/routes?sourceFleetId=2441&limit=100");
const json = await res.json();
console.log(json.data);
```

---

**建议你在客户端封装的方法**

- `searchRoutes(params)`
- `getRoute(identifier)`

