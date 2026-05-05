**Dispatch API 文档（账号 / Scope 解耦版）**

Base URL：

```text
https://api.virtualcca.org/api
```

鉴权：

```http
Authorization: Bearer <token>
Content-Type: application/json
```

当前签派系统已从旧的 `pilot_id` 单一模型迁移为：

```text
account_id + dispatch_scope + optional airline_membership_id
```

兼容策略：

- 旧客户端不传 `dispatch_scope` 时，默认仍按 `AIRLINE` 处理。
- 新客户端创建离线签派时，应显式传 `dispatch_scope: "OFFLINE"`。
- 签派仍保留 `pilot_id` 字段，作为旧数据和旧客户端兼容。

---

**1. Dispatch Scope**

支持的 `dispatch_scope`：

| 值 | 说明 |
|---|---|
| `AIRLINE` | 航司签派，默认值 |
| `OFFLINE` | 离线/自由飞行签派 |
| `CHARTER` | 包机，预留 |
| `TRAINING` | 训练飞行，预留 |
| `FREE_FLIGHT` | 自由飞行，预留 |

---

**2. 查询可用签派选项**

```http
GET /api/dispatch/options
```

用途：

- 用户选择航线后，客户端查询这条航线是否可按航司航班签派。
- 服务端永远返回 `OFFLINE` 选项。
- 如果当前账号有匹配的航司身份，并且该航司有对应航线，则返回 `AIRLINE` 选项。

鉴权：

```http
Authorization: Bearer <token>
```

查询参数：

| 参数 | 说明 |
|---|---|
| `departure` / `departure_icao` | 出发机场 ICAO |
| `arrival` / `arrival_icao` | 到达机场 ICAO |
| `routeId` / `route_id` | 内部航线 ID，可替代 dep/arr |
| `sourceRouteId` / `source_route_id` | 源航线 ID，可替代 dep/arr |
| `flightNumber` / `flight_number` | 航班号精确匹配 |
| `callsign` | 呼号精确匹配 |
| `limit` | 匹配航线数量，默认 `20` |

示例：

```http
GET /api/dispatch/options?departure=ZBAA&arrival=ZSPD
GET /api/dispatch/options?routeId=123
GET /api/dispatch/options?sourceRouteId=1740765
GET /api/dispatch/options?flightNumber=930
```

响应：

```json
{
  "route": {
    "departure_icao": "ZBAA",
    "arrival_icao": "ZSPD",
    "route_id": null,
    "source_route_id": null,
    "flight_number": null,
    "callsign": null
  },
  "options": [
    {
      "type": "OFFLINE",
      "label": "Offline Dispatch"
    },
    {
      "type": "AIRLINE",
      "label": "Dispatch with Virtual CCA",
      "airline_id": 265,
      "airline_code": "CCA",
      "airline_name": "Virtual CCA",
      "airline_membership_id": 1,
      "callsign": "CCA0002",
      "current_airport_icao": "ZBAA",
      "matched_routes": [
        {
          "id": 123,
          "source_route_id": 1740765,
          "departure_icao": "ZBAA",
          "arrival_icao": "ZSPD",
          "flight_number": "930",
          "callsign": "CCA930",
          "route_type": "scheduled",
          "flight_length": "02:10",
          "flight_distance_nm": 580,
          "fleet_source_ids": [8855]
        }
      ]
    }
  ],
  "matched_routes": [],
  "count": {
    "matched_routes": 1,
    "airline_options": 1
  }
}
```

当前限制：

- 现有航线表还没有 `airline_id`，所以当前版本会把 Core 内的既有航线视为 CCA 航线。
- 只有当前账号拥有 CCA membership 时，才返回 `Dispatch with Virtual CCA`。
- 后续 routes/fleet/aircraft 多航司化后，这个接口会按真实 `route.airline_id` 分组返回多个航司选项。

客户端建议：

- 如果只返回 `OFFLINE`，只显示离线签派按钮。
- 如果返回 `AIRLINE`，显示 `Dispatch with <airline_name>`。
- 用户确认航司签派后，再调用 `POST /api/dispatch/current`，传入 `dispatch_scope: "AIRLINE"` 和 `airline_membership_id`。
- 用户确认离线签派后，传入 `dispatch_scope: "OFFLINE"`，不要带航司字段。

---

**3. 获取当前签派**

```http
GET /api/dispatch/current
```

可选查询参数：

| 参数 | 说明 |
|---|---|
| `scope` / `dispatchScope` / `dispatch_scope` | 按签派范围筛选 |
| `airlineId` / `airline_id` | 按航司筛选 |
| `airlineMembershipId` / `airline_membership_id` | 按航司身份筛选 |

示例：

```http
GET /api/dispatch/current?scope=AIRLINE
GET /api/dispatch/current?scope=OFFLINE
GET /api/dispatch/current?scope=AIRLINE&airlineMembershipId=1
```

响应：

```json
{
  "current_airport_icao": "ZBAA",
  "dispatch": {
    "id": 123,
    "pilot_id": 16,
    "account_id": 1,
    "dispatch_scope": "AIRLINE",
    "airline_id": 265,
    "airline_membership_id": 1,
    "status": "ACTIVE",
    "departure_icao": "ZBAA",
    "arrival_icao": "ZSPD",
    "flight_number": "930",
    "callsign": "CCA930",
    "operator_code": "CCA",
    "route_id": 1001,
    "fleet_id": 2001,
    "aircraft_id": 3001,
    "aircraft_type": "A320",
    "registration": "B-1234",
    "dispatch_payload": {},
    "created_at": "2026-04-30T00:00:00.000Z",
    "updated_at": "2026-04-30T00:00:00.000Z",
    "cleared_at": null
  }
}
```

无有效签派：

```json
{
  "current_airport_icao": "ZBAA",
  "dispatch": null
}
```

---

**4. 创建当前签派**

```http
POST /api/dispatch/current
```

用途：

- 旧主页：最后一步提交完整签派，默认创建 `ACTIVE`。
- home-v2：用户选择航班后立即创建远端草稿，传 `status: "DRAFT"`。
- 同一个 `account_id + dispatch_scope + airline_membership_id` 下，只保留一条 current 签派。
- current 状态包括：`DRAFT / ACTIVE / IN_PROGRESS`。
- 创建新 current 签派前，会把同 scope/membership 的旧 current 签派置为 `CANCELLED`。

状态说明：

| 状态 | 说明 |
|---|---|
| `DRAFT` | 草稿签派，允许字段不完整，适合 home-v2 持久化编辑中状态 |
| `ACTIVE` | 已完成签派但尚未进入 ACARS 执飞 |
| `IN_PROGRESS` | 已锁定并开始执行，客户端应禁止编辑 |
| `CLEARED` | PIREP 上传后已清理 |
| `CANCELLED` | 用户手动取消或被新 current 签派覆盖 |

离线签派最小请求：

```json
{
  "dispatch_scope": "OFFLINE",
  "status": "DRAFT",
  "departure_icao": "ZBAA",
  "arrival_icao": "ZSPD",
  "callsign": "TEST001",
  "account_aircraft_id": 12
}
```

航司签派推荐请求：

```json
{
  "dispatch_scope": "AIRLINE",
  "status": "DRAFT",
  "airline_id": 265,
  "airline_membership_id": 1,
  "departure_icao": "RJAA",
  "arrival_icao": "ZSPD",
  "flight_number": "930",
  "callsign": "CCA930",
  "operator_code": "CCA",
  "route_id": 1001,
  "fleet_id": 2001,
  "aircraft_id": 3001,
  "account_aircraft_id": null,
  "aircraft_type": "A320",
  "registration": "B-605U",
  "form": {
    "remarks": "client dispatch form payload"
  }
}
```

行为：

- 不传 `status` 时默认创建 `ACTIVE`，兼容旧主页。
- 传 `status: "DRAFT"` 时创建草稿，后续用 `PATCH /api/dispatch/current` 更新同一条记录。
- 更新旧兼容字段 `pilots.current_airport_icao = departure_icao`。
- 非 `OFFLINE` 签派会同步更新对应 `airline_memberships.current_airport_icao = departure_icao`。
- 请求体完整保存到 `dispatch_payload`，方便以后扩展签派表单。
- 如果传 `account_aircraft_id`，服务端会校验这架飞机属于当前账号，并用个人飞机资产的 `registration / aircraft_type_icao` 覆盖签派展示字段。

响应：

```json
{
  "ok": true,
  "current_airport_icao": "RJAA",
  "dispatch": {
    "id": 123,
    "dispatch_scope": "AIRLINE",
    "account_id": 1,
    "airline_membership_id": 1
  }
}
```

---

**5. 更新当前签派**

```http
PATCH /api/dispatch/current
```

用途：

- 更新同一条 current dispatch，不会取消旧记录、不会改变 `dispatch_id`。
- 适合 home-v2 在用户编辑航班号、飞机、航路、SID/STAR、表单 payload 时调用。
- 可以传 `dispatch_id / dispatchId / id` 精确更新；不传时按当前账号 + scope + membership 找最新 current 签派。

推荐请求：

```json
{
  "dispatch_id": 123,
  "dispatch_scope": "AIRLINE",
  "airline_membership_id": 1,
  "flight_number": "930",
  "callsign": "CCA930",
  "aircraft_type": "A320",
  "registration": "B-605U",
  "route": "ZSPD LAM82D LAMEN A593 SADLI ...",
  "procedures": {
    "sid": {
      "name": "LAM82D",
      "transitionName": "LAMEN",
      "runwayIdent": "16L",
      "variantKey": "V000"
    },
    "star": {
      "name": "RUTASG",
      "transitionName": "RUTAS",
      "runwayIdent": null,
      "variantKey": "V000"
    }
  },
  "form": {
    "cruise_altitude_ft": 33000,
    "remarks": "home-v2 draft payload"
  }
}
```

可更新字段：

| 字段 | 说明 |
|---|---|
| `dispatch_id` / `dispatchId` / `id` | 推荐传，用于精确更新 |
| `dispatch_scope` / `dispatchScope` / `scope` | 签派范围 |
| `airline_id` / `airlineId` | 航司 ID |
| `airline_membership_id` / `airlineMembershipId` | 航司身份 ID |
| `account_aircraft_id` / `accountAircraftId` | 个人飞机资产 ID |
| `departure_icao` / `departureIcao` | 起飞机场 |
| `arrival_icao` / `arrivalIcao` | 到达机场 |
| `flight_number` / `flightNumber` | 航班号 |
| `callsign` | 呼号 |
| `operator_code` / `operatorCode` | 航司代码 |
| `route_id` / `routeId` | 航线 ID |
| `fleet_id` / `fleetId` | 机队 ID |
| `aircraft_id` / `aircraftId` | 航司机库飞机 ID |
| `aircraft_type` / `aircraftType` | 机型 ICAO |
| `registration` | 注册号 |
| `status` | 只允许 `DRAFT / ACTIVE / IN_PROGRESS` |
| `replace_dispatch_payload` / `replaceDispatchPayload` | `true` 时替换 payload，否则与旧 payload 浅合并 |

行为：

- `DRAFT` 和 `ACTIVE` 可以更新字段。
- `IN_PROGRESS` 视为锁定态，后续 PATCH 编辑字段会返回 `409`。
- 如果传 `account_aircraft_id`，服务端会校验所有权，并使用个人飞机资产的注册号/机型覆盖展示字段。
- 请求体会合并进 `dispatch_payload`，便于保存 home-v2 草稿表单。

响应：

```json
{
  "ok": true,
  "current_airport_icao": "RJAA",
  "dispatch": {
    "id": 123,
    "status": "DRAFT",
    "dispatch_scope": "AIRLINE",
    "flight_number": "930",
    "callsign": "CCA930"
  }
}
```

---

**6. 锁定当前签派**

```http
POST /api/dispatch/current/lock
```

用途：

- 客户端确认满足进入 ACARS 条件后调用。
- 服务端把当前签派状态置为 `IN_PROGRESS`。
- 锁定后客户端 UI 应禁止继续编辑航班号、飞机、航路、机场等字段。

请求：

```json
{
  "dispatch_id": 123,
  "dispatch_scope": "AIRLINE",
  "airline_membership_id": 1
}
```

响应：

```json
{
  "ok": true,
  "dispatch": {
    "id": 123,
    "status": "IN_PROGRESS"
  }
}
```

---

**7. 删除当前签派**

```http
DELETE /api/dispatch/current
```

支持与 GET 相同的筛选参数：

```http
DELETE /api/dispatch/current?scope=OFFLINE
DELETE /api/dispatch/current?scope=AIRLINE&airlineMembershipId=1
```

行为：

- 将匹配到的最新 `DRAFT/ACTIVE/IN_PROGRESS` 签派置为 `CANCELLED`。
- 如果没有有效签派，返回 `dispatch: null`。

响应：

```json
{
  "ok": true,
  "dispatch": {
    "id": 123,
    "status": "CANCELLED"
  }
}
```

---

**8. 与 PIREP 的联动**

```http
POST /api/pireps
```

上传 PIREP 成功后，服务端会在同一事务里处理签派联动。

离线 PIREP：

```json
{
  "flight_scope": "OFFLINE",
  "source_system": "client",
  "client_flight_id": "local-uuid-001",
  "departure_icao": "ZBAA",
  "arrival_icao": "ZSPD"
}
```

行为：

- 写入全局个人 PIREP。
- 不清理航司签派。
- 更新旧兼容字段 `pilots.current_airport_icao = arrival_icao`。

航司 PIREP：

```json
{
  "flight_scope": "AIRLINE",
  "source_system": "client",
  "client_flight_id": "local-uuid-002",
  "airline_id": 265,
  "airline_membership_id": 1,
  "dispatch_id": 123,
  "flight_number": "930",
  "departure_icao": "RJAA",
  "arrival_icao": "ZSPD"
}
```

行为：

- 写入全局个人 PIREP。
- 优先按 `dispatch_id + account/scope/membership` 清理 current 签派。
- 没有 `dispatch_id` 时回退按 `flight_number + departure + arrival + account/scope/membership` 匹配。
- 匹配到的 `DRAFT/ACTIVE/IN_PROGRESS` 签派会置为 `CLEARED`。
- 更新 `pilots.current_airport_icao = arrival_icao`。
- 更新对应 `airline_memberships.current_airport_icao = arrival_icao`。

---

**9. home-v2 推荐链路**

1. 用户选择航线后，调用 `GET /api/dispatch/options` 判断是否存在航司签派选项。
2. 用户确认离线或航司签派后，立即 `POST /api/dispatch/current` 创建 `DRAFT`，保存返回的 `dispatch.id`。
3. 用户修改航班号、飞机、航路、SID/STAR、巡航高等表单字段时，调用 `PATCH /api/dispatch/current`，始终带同一个 `dispatch_id`。
4. 满足进入 ACARS 条件后，调用 `POST /api/dispatch/current/lock`，服务端置为 `IN_PROGRESS`。
5. 飞行结束上传 PIREP 时带 `dispatch_id`，后端自动把签派置为 `CLEARED`。
6. 用户手动放弃签派时，调用 `DELETE /api/dispatch/current`，后端置为 `CANCELLED`。

---

**10. 客户端建议**

客户端创建签派时应明确区分：

```ts
type DispatchScope = 'OFFLINE' | 'AIRLINE' | 'CHARTER' | 'TRAINING' | 'FREE_FLIGHT';
```

推荐：

- 自由飞行/本地签派：传 `dispatch_scope: 'OFFLINE'`
- 航司航班：传 `dispatch_scope: 'AIRLINE'`，并带 `airline_id` 或 `airline_membership_id`
- 离线签派选择个人飞机：传 `account_aircraft_id`
- 首页默认可以请求 `GET /api/dispatch/current` 获取最新有效签派
- 航司页面应请求 `GET /api/dispatch/current?scope=AIRLINE&airlineMembershipId=<id>`
- 离线飞行页面应请求 `GET /api/dispatch/current?scope=OFFLINE`
- home-v2 编辑草稿时不要反复 `POST`，应使用 `PATCH` 更新同一条 `dispatch_id`

---

**11. 状态码**

- `200`：成功
- `400`：请求参数错误
- `401`：未授权 / token 无效
- `404`：资源不存在
- `409`：冲突
- `500`：服务内部错误
