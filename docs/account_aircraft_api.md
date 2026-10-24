**Account Aircraft API**

基础地址：

```text
https://api.virtualcca.org/api
```

鉴权：

```http
Authorization: Bearer <token>
Content-Type: application/json
```

个人飞机资产属于中心账号 `account`，不属于任何航司。它用于离线签派、自由飞行，以及未来个人资产展示。

---

**1. 数据模型**

```text
account_aircraft
```

核心字段：

| 字段 | 说明 |
|---|---|
| `id` | 个人飞机资产 ID |
| `account_id` | 所属中心账号 |
| `registration` | 注册号，例如 `B-308M` |
| `aircraft_type_icao` | 机型 ICAO，例如 `B738 / A320 / B77W` |
| `nickname` | 可选昵称 |
| `notes` | 可选备注 |
| `source_type` | `manual / airline_import / system_import` |
| `source_airline_id` | 从哪个航司导入，手动创建为空 |
| `source_aircraft_id` | 源飞机内部 ID，用于防重复导入 |
| `source_aircraft_external_id` | 源平台飞机 ID |
| `source_fleet_id` | 源机队内部 ID |
| `source_fleet_external_id` | 源平台机队 ID |
| `source_aircraft_registration` | 导入时源飞机注册号 |
| `source_payload` | 导入时 aircraft/fleet 快照 |
| `is_active` | 是否启用，删除时会软删除 |

约束：

- 同一账号下 `registration` 不能重复。
- 同一账号下同一架源飞机不能重复导入。

---

**2. 获取个人飞机列表**

```http
GET /api/me/aircraft
```

查询参数：

| 参数 | 说明 |
|---|---|
| `q` | 按注册号/机型/昵称搜索 |
| `includeInactive` | `true` 时包含已删除/停用资产 |
| `limit` | 默认 `100`，最大 `200` |

响应：

```json
{
  "data": [
    {
      "id": 12,
      "account_id": 1,
      "registration": "B-308M",
      "aircraft_type_icao": "B738",
      "nickname": null,
      "source_type": "airline_import",
      "source_airline_id": 265,
      "source_aircraft_id": 32885,
      "source_aircraft_external_id": 32885,
      "source_fleet_id": 2,
      "source_fleet_external_id": 8855,
      "source_aircraft_registration": "B-8490",
      "is_active": true
    }
  ],
  "count": 1
}
```

---

**3. 手动创建个人飞机**

```http
POST /api/me/aircraft
```

请求：

```json
{
  "registration": "B-308M",
  "aircraft_type_icao": "B738",
  "nickname": "My 737"
}
```

响应：

```json
{
  "ok": true,
  "data": {
    "id": 12,
    "registration": "B-308M",
    "aircraft_type_icao": "B738",
    "source_type": "manual"
  }
}
```

重复注册号：

```json
{
  "error": "aircraft registration already exists"
}
```

HTTP 状态码：`409`

---

**4. 从航司机队导入飞机**

```http
POST /api/me/aircraft/import
```

也可以直接：

```http
POST /api/me/aircraft
```

只要请求体里包含 `aircraft_id` 或 `source_aircraft_id`，服务端会走导入逻辑。

请求：

```json
{
  "aircraft_id": 32885,
  "registration": "B-308M",
  "source_airline_id": 265
}
```

字段说明：

- `aircraft_id`：Core 现有 `aircraft.id`。
- `source_aircraft_id`：源平台飞机 ID，也支持。
- `registration`：可选；不传时默认使用源飞机注册号。
- `source_airline_id`：可选；当前默认 `265`。

导入行为：

- 从现有 `aircraft + fleets` 读取源飞机和机队信息。
- `aircraft_type_icao` 优先使用 fleet 的 `type_code`。
- 保存源飞机和机队快照到 `source_payload`。
- 同一账号同一源飞机不能重复导入。

重复导入：

```json
{
  "error": "aircraft already imported"
}
```

HTTP 状态码：`409`

---

**5. 获取单个个人飞机**

```http
GET /api/me/aircraft/:id
```

响应：

```json
{
  "data": {
    "id": 12,
    "registration": "B-308M",
    "aircraft_type_icao": "B738"
  }
}
```

---

**6. 修改个人飞机**

```http
PATCH /api/me/aircraft/:id
```

请求：

```json
{
  "registration": "B-308M",
  "aircraft_type_icao": "B738",
  "nickname": "Weekend Jet",
  "notes": "Imported from CCA fleet"
}
```

响应：

```json
{
  "ok": true,
  "data": {
    "id": 12,
    "registration": "B-308M",
    "aircraft_type_icao": "B738",
    "nickname": "Weekend Jet"
  }
}
```

---

**7. 删除个人飞机**

```http
DELETE /api/me/aircraft/:id
```

行为：

- 软删除，设置 `is_active = false`。
- 历史签派和 PIREP 仍保留 `account_aircraft_id` 追溯。

响应：

```json
{
  "ok": true,
  "data": {
    "id": 12,
    "is_active": false
  }
}
```

---

**8. 离线签派使用个人飞机**

```http
POST /api/dispatch/current
```

请求：

```json
{
  "dispatch_scope": "OFFLINE",
  "departure_icao": "ZBAA",
  "arrival_icao": "ZSPD",
  "account_aircraft_id": 12
}
```

服务端行为：

- 校验该飞机属于当前账号。
- 自动把个人飞机的 `registration` 写入签派。
- 自动把个人飞机的 `aircraft_type_icao` 写入签派 `aircraft_type`。
- 如果不传 `account_aircraft_id`，仍兼容直接传 `registration / aircraft_type`。

---

**9. PIREP 上传使用个人飞机**

```http
POST /api/pireps
```

请求：

```json
{
  "flight_scope": "OFFLINE",
  "source_system": "client",
  "client_flight_id": "local-flight-id",
  "account_aircraft_id": 12,
  "registration": "B-308M",
  "aircraft_type": "B738",
  "departure_icao": "ZBAA",
  "arrival_icao": "ZSPD"
}
```

服务端行为：

- 如果传 `account_aircraft_id`，会校验归属当前账号。
- PIREP 会保存 `account_aircraft_id`。
- `registration / aircraft_type` 仍作为冗余展示字段保存，方便列表快速显示。
