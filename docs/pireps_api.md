**Ciallo Core Server API 文档（账号 / PIREP / 迁移版）**

Base URL：

```text
https://api.virtualcca.org/api
```

认证方式：

```http
Authorization: Bearer <token>
Content-Type: application/json
```

当前后端处于从“单航司 pilot 模型”迁移到“中心账号 account + 多航司 membership 模型”的兼容阶段。

兼容原则：

- 旧客户端仍然可以继续读取 `pilot` 字段。
- 新响应会额外返回 `account` 和 `memberships`。
- JWT 当前仍保持 `sub = legacy pilot_id`，但新 token 会额外包含 `account_id`。
- 旧 token 不含 `account_id` 时，后端会通过 `pilot_id` 自动解析 account。
- PIREP 查询优先按 `account_id`，并 fallback 到旧 `pilot_id`。

---

**1. 健康检查**

```http
GET /api/health
```

响应：

```json
{
  "ok": true,
  "service": "phoenix-api"
}
```

---

**2. 登录与账号上下文**

**2.1 登录**

```http
POST /api/auth/login
```

请求：

```json
{
  "username": "CCA0002",
  "password": "your_password"
}
```

也支持用邮箱登录：

```json
{
  "email": "pilot@example.com",
  "password": "your_password"
}
```

响应：

```json
{
  "token": "...",
  "expiresInSeconds": 604800,
  "account": {
    "id": 1,
    "username": "CCA0002",
    "email": "pilot@example.com",
    "email_verified_at": "2026-04-30T00:00:00.000Z",
    "display_name": "Yechi",
    "avatar_url": null,
    "created_at": "2026-04-30T00:00:00.000Z",
    "updated_at": "2026-04-30T00:00:00.000Z"
  },
  "memberships": [
    {
      "id": 1,
      "account_id": 1,
      "airline_id": 265,
      "legacy_pilot_id": 16,
      "airline_pilot_id": "116100",
      "callsign": "CCA0002",
      "rank_id": 2697,
      "hub_id": 306,
      "current_airport_icao": "ZBAA",
      "status": "ACTIVE",
      "airline": {
        "id": 265,
        "code": "CCA",
        "name": "Virtual CCA",
        "status": "ACTIVE",
        "capabilities": {
          "dispatch": true,
          "routes": true,
          "fleet": true,
          "pirepSubmission": true
        }
      }
    }
  ],
  "pilot": {
    "id": 16,
    "username": "CCA0002"
  }
}
```

说明：

- `account` 是中心账号。
- `memberships` 是该账号关联的航司身份。
- `pilot` 是旧客户端兼容字段，后续会逐步迁移为 `legacyPilot`。

**2.2 当前账号上下文**

```http
GET /api/me
```

用途：获取当前中心账号、航司绑定列表、旧 pilot 兼容信息。

响应：

```json
{
  "account": { "...": "..." },
  "memberships": [],
  "legacyPilot": { "...": "..." },
  "pilot": { "...": "..." }
}
```

**2.3 旧兼容接口**

```http
GET /api/auth/me
```

用途：旧客户端获取当前登录 pilot。现在也会额外返回 `account` 和 `memberships`。

**2.4 当前账号的航司身份**

```http
GET /api/me/airline-memberships
```

响应：

```json
{
  "account_id": 1,
  "data": [],
  "count": 0
}
```

**2.5 航司列表**

```http
GET /api/airlines
GET /api/airlines?includeDisabled=true
```

响应：

```json
{
  "data": [
    {
      "id": 265,
      "code": "CCA",
      "name": "Virtual CCA",
      "status": "ACTIVE",
      "capabilities": {}
    }
  ],
  "count": 1
}
```

---

**3. 浏览器 OAuth / 首次初始化**

```http
POST /api/auth/external/start
```

请求：

```json
{
  "username": "CCA0002"
}
```

响应：

```json
{
  "state": "...",
  "authorizeUrl": "https://...",
  "expiresInSeconds": 600
}
```

浏览器完成授权后轮询：

```http
POST /api/auth/external/poll
```

请求：

```json
{
  "username": "CCA0002",
  "state": "..."
}
```

成功响应：

```json
{
  "status": "verified",
  "bootstrapToken": "...",
  "expiresInSeconds": 600
}
```

首次设置密码：

```http
POST /api/auth/set-password
```

请求：

```json
{
  "username": "CCA0002",
  "password": "new_password",
  "bootstrapToken": "..."
}
```

响应结构与 `/api/auth/login` 一致，会返回 `token / account / memberships / pilot`。

---

**4. 基础数据查询**

机场：

```http
GET /api/airports
GET /api/airports/:code
GET /api/airports/map-index
GET /api/airports/map?bbox=minLon,minLat,maxLon,maxLat&zoom=5&limit=500
```

机队：

```http
GET /api/fleets
GET /api/fleets/:identifier
```

飞机：

```http
GET /api/aircraft
GET /api/aircraft/:identifier
```

航线：

```http
GET /api/routes
GET /api/routes/:identifier
```

Rank：

```http
GET /api/ranks
GET /api/ranks/:identifier
```

---

**5. PIREP / Flight Records**

PIREP 当前是全局个人飞行记录，归属中心账号 `account_id`，可选关联航司身份。

关键字段：

| 字段 | 说明 |
|---|---|
| `account_id` | 中心账号 ID |
| `pilot_id` | 旧 pilot ID，兼容字段 |
| `source_system` | `client / vamsys / manual / import` |
| `flight_scope` | `OFFLINE / AIRLINE / CHARTER / TRAINING / FREE_FLIGHT` |
| `client_flight_id` | 客户端本地飞行唯一 ID，用于幂等 |
| `airline_id` | 可选，航司 ID |
| `airline_membership_id` | 可选，该账号在某航司下的身份 |
| `account_aircraft_id` | 可选，个人飞机资产 ID |
| `dispatch_id` | 可选，关联签派 |
| `remote_pirep_id` | 可选，未来同步到航司服后的远端 PIREP ID |

**5.1 上传 PIREP**

```http
POST /api/pireps
```

请求体支持：

- 扁平对象：`{ ...pirepFields }`
- vAMSYS 风格：`{ "data": { ...pirepFields } }`

离线航班示例：

```json
{
  "source_system": "client",
  "flight_scope": "OFFLINE",
  "client_flight_id": "local-uuid-001",
  "account_aircraft_id": 12,
  "callsign": "TEST001",
  "departure_icao": "ZBAA",
  "arrival_icao": "ZSPD",
  "aircraft_type": "B738",
  "registration": "B-1234",
  "landing_rate": -180,
  "flight_distance": 580,
  "flight_length": 5400,
  "position_reports": [],
  "events": []
}
```

航司航班示例：

```json
{
  "source_system": "client",
  "flight_scope": "AIRLINE",
  "client_flight_id": "local-uuid-002",
  "airline_id": 265,
  "airline_membership_id": 1,
  "dispatch_id": 123,
  "callsign": "CCA930",
  "flight_number": "930",
  "operator_code": "CCA",
  "departure_icao": "RJAA",
  "arrival_icao": "ZSPD"
}
```

行为：

- 总是先写入 Core Server 的全局个人飞行记录。
- `OFFLINE` PIREP 不清理航司签派。
- 非 `OFFLINE` PIREP 会按 `account_id + flight_scope + airline_membership_id/dispatch_id` 精确清理对应签派。
- 成功后更新旧 `pilots.current_airport_icao`。
- 非 `OFFLINE` 且有 membership 上下文时，也更新 `airline_memberships.current_airport_icao`。

响应：

```json
{
  "ok": true,
  "pirep": {
    "id": 1,
    "account_id": 1,
    "pilot_id": 16,
    "source_system": "client",
    "flight_scope": "OFFLINE",
    "client_flight_id": "local-uuid-001"
  },
  "current_airport_icao": "ZSPD",
  "warning": null
}
```

**5.2 查询 PIREP 列表**

```http
GET /api/pireps
GET /api/pireps?limit=10&offset=0
GET /api/pireps?status=accepted
GET /api/pireps?scope=OFFLINE
GET /api/pireps?scope=AIRLINE
GET /api/pireps?sourceSystem=client
```

参数：

| 参数 | 说明 |
|---|---|
| `limit` | 每页数量，默认 `20`，最大 `200` |
| `offset` | 偏移 |
| `status` | 按状态筛选 |
| `scope` / `flightScope` / `flight_scope` | 按飞行范围筛选 |
| `sourceSystem` / `source_system` | 按来源筛选 |

响应：

```json
{
  "data": [
    {
      "id": 1,
      "source_pirep_id": null,
      "source_system": "client",
      "flight_scope": "OFFLINE",
      "client_flight_id": "local-uuid-001",
      "account_id": 1,
      "callsign": "TEST001",
      "flight_number": null,
      "status": "accepted",
      "aircraft_registration": "B-1234",
      "aircraft_type_code": "B738",
      "departure_airport_code": "ZBAA",
      "arrival_airport_code": "ZSPD",
      "operator_code": null,
      "landing_rate": -180,
      "source_created_at": null,
      "created_at": "2026-04-30T00:00:00.000Z"
    }
  ],
  "count": 1,
  "total": 1,
  "limit": 10,
  "offset": 0
}
```

**5.3 查询 PIREP 详情**

```http
GET /api/pireps/:identifier
GET /api/pireps/:identifier?part=summary
GET /api/pireps/:identifier?part=track
GET /api/pireps/:identifier?part=log
```

独立详情接口：

```http
GET /api/pireps/:identifier/summary
GET /api/pireps/:identifier/track
GET /api/pireps/:identifier/log
```

说明：

- `identifier` 可以是本地 `id` 或旧 `source_pirep_id`。
- 查询范围是当前 account，旧数据会 fallback 到 legacy pilot。
- 列表接口不返回大 JSON。航迹、日志、文本详情应在详情页异步加载。

**5.4 个人统计**

```http
GET /api/pireps/stats
GET /api/pireps/stats?days=30
GET /api/pireps/stats?scope=OFFLINE
GET /api/pireps/stats?scope=AIRLINE
GET /api/pireps/stats?sourceSystem=client
```

响应：

```json
{
  "pilotId": 16,
  "days": 30,
  "stats": {
    "total_flights": 12,
    "accepted_flights": 10,
    "rejected_flights": 2,
    "total_flight_seconds": 123456,
    "total_block_seconds": 124000,
    "total_credited_seconds": 120000,
    "total_distance_nm": 5600,
    "total_fuel_used": 32000,
    "average_landing_rate": -210.5,
    "average_landing_g": 1.31,
    "average_distance_nm": 466.7,
    "average_flight_seconds": 10288,
    "total_points": 890,
    "total_bonus_points": 120,
    "last_flight_time": "2026-04-30T00:00:00.000Z"
  }
}
```

---

**6. 常见状态码**

- `200`：成功
- `400`：请求参数错误
- `401`：未登录或 token 无效
- `404`：资源不存在
- `409`：冲突，例如 PIREP source id 归属冲突
- `500`：服务内部错误
- `503`：外部平台不可用
