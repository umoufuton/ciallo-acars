**Fleet / Aircraft API**

基础地址：

```text
http://47.98.212.205/api
```

---

**1. 获取机队列表**

```http
GET /api/fleets
```

查询参数：

- `q`：按 `name / type_code` 模糊搜索
- `typeCode`：按机型代码精确过滤，例如 `B77W`
- `hidden`：`true` 或 `false`
- `limit`：默认 `50`，最大 `200`

示例：

```http
GET /api/fleets
GET /api/fleets?limit=20
GET /api/fleets?q=Boeing
GET /api/fleets?q=B77W
GET /api/fleets?typeCode=B77W
GET /api/fleets?hidden=false
```

返回结构：

```json
{
  "data": [
    {
      "id": 1,
      "source_fleet_id": 8886,
      "name": "Boeing 777-367ER",
      "type_code": "B77W",
      "type_category": "pax-containers",
      "max_passengers": null,
      "max_freight": null,
      "container_units": 44,
      "hide_in_phoenix": false,
      "pirep_scoring_group_id": 154,
      "allowed_prefix_ids": "643"
    }
  ],
  "count": 1
}
```

---

**2. 获取单个机队**

```http
GET /api/fleets/:identifier
```

`identifier` 支持：

- `source_fleet_id`，例如 `8886`
- `type_code`，例如 `B77W`
- 内部数据库 `id`

示例：

```http
GET /api/fleets/8886
GET /api/fleets/B77W
```

成功返回：

```json
{
  "data": {
    "id": 1,
    "source_fleet_id": 8886,
    "name": "Boeing 777-367ER",
    "type_code": "B77W"
  }
}
```

未找到：

```json
{
  "error": "Fleet not found"
}
```

状态码：`404`

---

**3. 获取飞机列表**

```http
GET /api/aircraft
```

查询参数：

- `q`：按 `registration / name / selcal` 模糊搜索
- `fleetId`：按内部 `fleet.id` 过滤
- `sourceFleetId`：按源 `Fleet ID` 过滤
- `typeCode`：按关联机队的 `type_code` 过滤
- `limit`：默认 `50`，最大 `200`

示例：

```http
GET /api/aircraft
GET /api/aircraft?limit=20
GET /api/aircraft?q=B-8490
GET /api/aircraft?sourceFleetId=8855
GET /api/aircraft?typeCode=A320
```

返回结构：

```json
{
  "data": [
    {
      "id": 1,
      "source_aircraft_id": 32885,
      "name": "Airbus A320-232(WL)",
      "registration": "B-8490",
      "selcal": "CE-DG",
      "fin_number": null,
      "hex_code": null,
      "fleet_id": 2,
      "source_fleet_id": 8855,
      "passengers": 158,
      "freight": null,
      "container_units": null,
      "internal_remarks": null,
      "source_deleted": false,
      "fleet_source_fleet_id": 8855,
      "fleet_name": "Airbus A320-232(WL)",
      "fleet_type_code": "A320"
    }
  ],
  "count": 1
}
```

这里已经把关联机队的几个关键字段一起返回了：

- `fleet_source_fleet_id`
- `fleet_name`
- `fleet_type_code`

客户端通常不需要再额外请求一次 fleet。

---

**4. 获取单架飞机**

```http
GET /api/aircraft/:identifier
```

`identifier` 支持：

- `registration`，例如 `B-8490`
- `source_aircraft_id`，例如 `32885`
- 内部数据库 `id`

示例：

```http
GET /api/aircraft/B-8490
GET /api/aircraft/32885
```

成功返回：

```json
{
  "data": {
    "id": 1,
    "source_aircraft_id": 32885,
    "name": "Airbus A320-232(WL)",
    "registration": "B-8490",
    "fleet_id": 2,
    "source_fleet_id": 8855,
    "fleet_name": "Airbus A320-232(WL)",
    "fleet_type_code": "A320"
  }
}
```

未找到：

```json
{
  "error": "Aircraft not found"
}
```

状态码：`404`

---

**客户端调用示例**

获取机队列表：

```ts
const res = await fetch("http://47.98.212.205/api/fleets?typeCode=B77W");
const json = await res.json();
console.log(json.data);
```

按注册号获取飞机：

```ts
const res = await fetch("http://47.98.212.205/api/aircraft/B-8490");
const json = await res.json();
console.log(json.data);
```

按机队筛飞机：

```ts
const res = await fetch("http://47.98.212.205/api/aircraft?sourceFleetId=8855&limit=100");
const json = await res.json();
console.log(json.data);
```

---

**建议你在客户端封装的方法**

- `searchFleets(params)`
- `getFleet(identifier)`
- `searchAircraft(params)`
- `getAircraft(identifier)`