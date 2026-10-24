**主页实时 ACARS 交通与航迹展示技术方案**

本文档描述如何在 Phoenix ACARS 主页地图上展示所有正在使用 ACARS 执飞用户的实时位置，并支持点击其他飞机查看其本次执飞航迹。

目标范围：

- 客户端进入 ACARS 执飞态后，每 5 秒上传一次最新飞行数据。
- 主页地图每 5 秒刷新所有活跃 ACARS 飞机位置。
- 用户点击地图上的其他飞机后，展示该飞机本次执飞的已上传航迹。
- 长途飞行下控制航迹点数量、接口流量和前端渲染成本。

---

**1. 现状与设计判断**

现有客户端已经具备本机 ACARS 飞行状态和主页地图渲染能力：

- 本机飞行状态：`src/stores/flight.ts`
- SimConnect 数据流：`src/stores/simconnect.ts`
- 主页容器：`src/pages/HomeV2Page.tsx`
- 主页地图：`src/features/maps/components/AirlineOperationsMap.tsx`
- 地图飞机图标：`src/features/maps/lib/leafletIcons.ts`

现有服务端已经具备：

- JWT Bearer 鉴权：`server/lib/auth.ts`
- PIREP 鉴权上下文：`server/app/api/pireps/_auth.ts`
- 当前签派锁定：`server/lib/dispatch.ts`
- PIREP 完成后上传：`server/app/api/pireps/route.ts`

因此本功能不应复用 PIREP 历史表承载实时状态。实时在线地图需要的是短生命周期、高频更新、按需读取的数据，应独立建模。

推荐模型：

- `active_acars_flights`：每个活跃航班一行，保存最新位置和展示信息。
- `active_acars_track_points`：保存当前活跃航班的降采样航迹点。
- PIREP `position_reports` 继续作为最终历史记录来源，不与实时在线状态耦合。

---

**2. 总体架构**

```mermaid
flowchart LR
  Sim["SimConnect 数据流"] --> Client["Phoenix ACARS 客户端"]
  Client -->|每 5 秒 POST 最新位置| LiveApi["/api/acars/live"]
  LiveApi --> Active["active_acars_flights 最新状态"]
  LiveApi --> Track["active_acars_track_points 实时航迹"]
  Map["主页地图"] -->|每 5 秒 GET 在线飞机| LiveList["/api/acars/live"]
  LiveList --> Active
  Map -->|点击飞机后按需 GET 航迹| TrackApi["/api/acars/live/:publicId/track"]
  TrackApi --> Track
```

核心策略：

- 最新位置始终 5 秒更新一次。
- 航迹点不按 5 秒完整保存，而是服务端降采样写入。
- 地图列表接口只返回最新状态，不返回航迹数组。
- 点击飞机后才加载航迹。
- 选中飞机后每 5 秒只增量拉取新航迹点。

---

**3. 数据库设计**

**3.1 active_acars_flights**

用于保存每个正在执飞 ACARS 航班的最新状态。每个客户端航班只保留一行。

建议迁移文件：

```text
server/db/migrations/023_create_active_acars_flights.sql
```

建议表结构：

```sql
CREATE TABLE IF NOT EXISTS active_acars_flights (
  id BIGSERIAL PRIMARY KEY,
  public_id UUID NOT NULL DEFAULT gen_random_uuid(),

  client_flight_id TEXT NOT NULL,
  pilot_id BIGINT NOT NULL REFERENCES pilots(id) ON DELETE CASCADE,
  account_id BIGINT REFERENCES accounts(id) ON DELETE CASCADE,

  dispatch_id BIGINT REFERENCES pilot_dispatches(id) ON DELETE SET NULL,
  airline_id BIGINT REFERENCES airlines(id) ON DELETE SET NULL,
  airline_membership_id BIGINT REFERENCES airline_memberships(id) ON DELETE SET NULL,
  account_aircraft_id BIGINT REFERENCES account_aircraft(id) ON DELETE SET NULL,

  flight_scope VARCHAR(24) NOT NULL DEFAULT 'OFFLINE',
  callsign VARCHAR(32),
  flight_number VARCHAR(32),
  departure_icao VARCHAR(4),
  arrival_icao VARCHAR(4),
  aircraft_type VARCHAR(32),
  aircraft_registration VARCHAR(32),

  phase VARCHAR(32),
  latitude DOUBLE PRECISION NOT NULL,
  longitude DOUBLE PRECISION NOT NULL,
  altitude_ft DOUBLE PRECISION,
  ground_speed_kts DOUBLE PRECISION,
  indicated_airspeed_kts DOUBLE PRECISION,
  heading_deg DOUBLE PRECISION,
  vertical_speed_fpm DOUBLE PRECISION,
  fuel_on_board_lbs DOUBLE PRECISION,
  on_ground BOOLEAN,

  sampled_at TIMESTAMPTZ,
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  status VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
  ended_at TIMESTAMPTZ,

  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT chk_active_acars_flights_status CHECK (status IN ('ACTIVE', 'ENDED')),
  CONSTRAINT chk_active_acars_flights_scope CHECK (
    flight_scope IN ('AIRLINE', 'OFFLINE', 'CHARTER', 'TRAINING', 'FREE_FLIGHT')
  ),
  CONSTRAINT chk_active_acars_flights_latitude CHECK (latitude BETWEEN -90 AND 90),
  CONSTRAINT chk_active_acars_flights_longitude CHECK (longitude BETWEEN -180 AND 180)
);

CREATE UNIQUE INDEX IF NOT EXISTS ux_active_acars_flights_public_id
ON active_acars_flights (public_id);

CREATE UNIQUE INDEX IF NOT EXISTS ux_active_acars_flights_account_client_flight
ON active_acars_flights (account_id, client_flight_id)
WHERE account_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS ux_active_acars_flights_legacy_pilot_client_flight
ON active_acars_flights (pilot_id, client_flight_id)
WHERE account_id IS NULL;

CREATE INDEX IF NOT EXISTS idx_active_acars_flights_status_seen
ON active_acars_flights (status, last_seen_at DESC);

CREATE INDEX IF NOT EXISTS idx_active_acars_flights_bbox
ON active_acars_flights (latitude, longitude)
WHERE status = 'ACTIVE';
```

注意：如果生产库未启用 `gen_random_uuid()`，需要先启用 `pgcrypto`：

```sql
CREATE EXTENSION IF NOT EXISTS pgcrypto;
```

**3.2 active_acars_track_points**

用于保存当前活跃航班的实时航迹点。此表只服务在线地图，不作为永久历史。

```sql
CREATE TABLE IF NOT EXISTS active_acars_track_points (
  id BIGSERIAL PRIMARY KEY,
  active_flight_id BIGINT NOT NULL REFERENCES active_acars_flights(id) ON DELETE CASCADE,

  sampled_at TIMESTAMPTZ NOT NULL,
  phase VARCHAR(32),
  latitude DOUBLE PRECISION NOT NULL,
  longitude DOUBLE PRECISION NOT NULL,
  altitude_ft DOUBLE PRECISION,
  ground_speed_kts DOUBLE PRECISION,
  indicated_airspeed_kts DOUBLE PRECISION,
  heading_deg DOUBLE PRECISION,
  vertical_speed_fpm DOUBLE PRECISION,
  fuel_on_board_lbs DOUBLE PRECISION,
  on_ground BOOLEAN,

  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT chk_active_acars_track_latitude CHECK (latitude BETWEEN -90 AND 90),
  CONSTRAINT chk_active_acars_track_longitude CHECK (longitude BETWEEN -180 AND 180)
);

CREATE INDEX IF NOT EXISTS idx_active_acars_track_flight_sampled
ON active_acars_track_points (active_flight_id, sampled_at ASC, id ASC);

CREATE INDEX IF NOT EXISTS idx_active_acars_track_created_at
ON active_acars_track_points (created_at);
```

---

**4. 服务端 API**

所有写接口必须要求鉴权：

```http
Authorization: Bearer <token>
Content-Type: application/json
```

鉴权建议复用 `readPirepAuthPayload()` 的账号兼容逻辑：新 token 走 `account_id`，旧 token 通过 `pilot_id` 解析 account。

**4.1 上传最新位置**

```http
POST /api/acars/live
```

用途：

- 客户端进入 ACARS 执飞态后，每 5 秒调用。
- 服务端 upsert `active_acars_flights`。
- 服务端按采样规则决定是否追加一条 `active_acars_track_points`。

请求示例：

```json
{
  "client_flight_id": "c1f9d6d2-0c89-49a8-8e46-5eaa8a4f9101",
  "dispatch_id": 123,
  "dispatch_scope": "AIRLINE",
  "airline_id": 265,
  "airline_membership_id": 45,
  "account_aircraft_id": 88,
  "callsign": "CCA1234",
  "flight_number": "CCA1234",
  "departure_icao": "ZBAA",
  "arrival_icao": "ZSPD",
  "aircraft_type": "A320",
  "aircraft_registration": "B-1234",
  "sampled_at": "2026-05-14T12:00:00.000Z",
  "phase": "CRUISING",
  "latitude": 35.123456,
  "longitude": 118.123456,
  "altitude_ft": 35000,
  "ground_speed_kts": 452,
  "indicated_airspeed_kts": 281,
  "heading_deg": 102,
  "vertical_speed_fpm": 0,
  "fuel_on_board_lbs": 12800,
  "on_ground": false
}
```

响应示例：

```json
{
  "ok": true,
  "flight": {
    "public_id": "36e9b7ea-93d5-48f3-bc0c-e21740cb8db5",
    "client_flight_id": "c1f9d6d2-0c89-49a8-8e46-5eaa8a4f9101",
    "last_seen_at": "2026-05-14T12:00:00.100Z"
  },
  "track_point_inserted": true
}
```

服务端校验：

- `client_flight_id` 必填。
- 坐标必须有限，纬度 `[-90, 90]`，经度 `[-180, 180]`。
- `departure_icao` / `arrival_icao` 如传入，必须为 4 位 ICAO。
- `dispatch_id` 如传入，必须属于当前 pilot/account 且当前状态可见。
- 同一个用户同一个 `client_flight_id` 只允许更新自己的 active flight。
- 建议限制同一 active flight 的实际写入频率，例如小于 3 秒的重复心跳可以只返回成功不写入，防止异常客户端刷库。

**4.2 查询在线飞机**

```http
GET /api/acars/live
GET /api/acars/live?bbox=south,west,north,east
```

用途：

- 主页地图每 5 秒调用一次。
- 返回当前仍活跃的 ACARS 飞机最新位置。
- 不返回完整航迹。

活跃判定：

```sql
status = 'ACTIVE'
AND last_seen_at > NOW() - INTERVAL '20 seconds'
```

响应示例：

```json
{
  "data": [
    {
      "public_id": "36e9b7ea-93d5-48f3-bc0c-e21740cb8db5",
      "client_flight_id": "c1f9d6d2-0c89-49a8-8e46-5eaa8a4f9101",
      "callsign": "CCA1234",
      "flight_number": "CCA1234",
      "departure_icao": "ZBAA",
      "arrival_icao": "ZSPD",
      "aircraft_type": "A320",
      "aircraft_registration": "B-1234",
      "phase": "CRUISING",
      "latitude": 35.123456,
      "longitude": 118.123456,
      "altitude_ft": 35000,
      "ground_speed_kts": 452,
      "heading_deg": 102,
      "vertical_speed_fpm": 0,
      "on_ground": false,
      "sampled_at": "2026-05-14T12:00:00.000Z",
      "last_seen_at": "2026-05-14T12:00:00.100Z"
    }
  ],
  "count": 1,
  "stale_after_seconds": 20
}
```

隐私要求：

- 列表中只返回地图展示字段。
- 不返回邮箱、账号 ID、pilot ID、raw profile 等敏感信息。
- `public_id` 用于外部查询航迹，避免直接暴露数据库主键。

**4.3 查询某架飞机航迹**

```http
GET /api/acars/live/:publicId/track
GET /api/acars/live/:publicId/track?since=2026-05-14T12:00:00.000Z
GET /api/acars/live/:publicId/track?zoom=4
GET /api/acars/live/:publicId/track?since=...&zoom=...
```

用途：

- 用户点击地图上的其他飞机后调用。
- 第一次点击拉取该 active flight 当前完整航迹。
- 选中状态下每 5 秒使用 `since` 增量拉取新增点。

响应示例：

```json
{
  "flight": {
    "public_id": "36e9b7ea-93d5-48f3-bc0c-e21740cb8db5",
    "callsign": "CCA1234",
    "departure_icao": "ZBAA",
    "arrival_icao": "ZSPD",
    "aircraft_type": "A320",
    "aircraft_registration": "B-1234",
    "phase": "CRUISING",
    "last_seen_at": "2026-05-14T12:00:00.100Z"
  },
  "data": [
    {
      "sampled_at": "2026-05-14T11:30:00.000Z",
      "phase": "CLIMBING",
      "latitude": 40.123456,
      "longitude": 116.123456,
      "altitude_ft": 12000,
      "ground_speed_kts": 310,
      "heading_deg": 128
    }
  ],
  "count": 1,
  "next_since": "2026-05-14T11:30:00.000Z",
  "simplified": false
}
```

**4.4 结束在线航班**

```http
DELETE /api/acars/live/:clientFlightId
```

用途：

- 用户取消航班、停止 ACARS、PIREP 上传完成后调用。
- 服务端将该用户自己的 active flight 标记为 `ENDED`。
- 可保留航迹 15-30 分钟供地图自然过渡，之后清理。

---

**5. 航迹采样与性能控制**

风险点不在最新位置更新，而在长途航班完整航迹的存储、传输和前端重绘。

粗略估算：

| 采样频率 | 每小时点数 | 10 小时 | 15 小时 |
|---|---:|---:|---:|
| 5 秒 | 720 | 7200 | 10800 |
| 10 秒 | 360 | 3600 | 5400 |
| 30 秒 | 120 | 1200 | 1800 |

如果 15 小时长途按 5 秒完整入库，一个航班约 10800 点。数据库可以承受，但点击后全量传输和浏览器绘制会逐渐变重。推荐将“最新位置”和“航迹存储”分离：

- `active_acars_flights`：每 5 秒更新，保证地图飞机实时。
- `active_acars_track_points`：服务端降采样，保证航迹轻量。

推荐采样规则：

| 阶段 | 最小时间间隔 | 额外条件 |
|---|---:|---|
| `PREFLIGHT` / 静止地面 | 30 秒 | 距上一点小于 0.05nm 可跳过 |
| `TAXIING_OUT` / `TAXIING_IN` | 20-30 秒 | 距上一点小于 0.05nm 可跳过 |
| `TAKING_OFF` | 10 秒 | 总是保留关键爬升段 |
| `CLIMBING` / `CRUISING` / `DESCENDING` | 30 秒 | 距上一点小于 0.2nm 且高度变化小于 300ft 可跳过 |
| `APPROACHING` | 10 秒 | 低空进近需要更平滑 |
| `ARRIVING` / `ARRIVED` | 20-30 秒 | 结束后停止追加 |

补充规则：

- phase 变化时强制插入一个点。
- 起飞、接地、复飞、异常事件附近可以强制插入点。
- 如果上一点与当前点跨越国际日期变更线，前端渲染时沿用现有 `shiftCoordinates` / `unwrapRouteCoordinates` 思路处理。

采用上述策略后，15 小时长途通常约 1800-2500 点，前端 Leaflet polyline 渲染和接口传输都比较健康。

---

**6. 航迹读取与前端渲染策略**

点击飞机后的推荐交互：

1. 地图默认只显示所有飞机 marker。
2. 用户点击某架远端飞机 marker。
3. 前端调用 `/api/acars/live/:publicId/track` 拉取完整航迹。
4. 地图绘制该飞机航迹 polyline，并高亮选中 marker。
5. 选中状态下每 5 秒调用 `/track?since=<lastSampledAt>` 只追加新增点。
6. 用户点击另一架飞机时，清空当前航迹，加载新飞机航迹。
7. 同一时间只展示一架被选中的远端飞机航迹。

前端避免性能问题：

- 不要每 5 秒全量重绘所有远端航迹。
- 不要默认展示所有在线飞机航迹。
- 远端航迹使用独立 `LayerGroup`，与本机 ACARS 轨迹分离。
- 增量点 append 到本地数组后重绘选中航迹即可。
- 对低 zoom 地图可以请求简化结果。

服务端可按 zoom 简化：

| zoom | 建议最大返回点数 |
|---:|---:|
| `<= 4` | 300-500 |
| `5-7` | 800-1000 |
| `>= 8` | 完整或最多 3000 |

不引入 PostGIS 的情况下，可以先用应用层简化：

- 小规模：按点数步进抽样，保留首尾点。
- 中期优化：实现 Douglas-Peucker 简化。
- 高规模后再考虑 Redis / PostGIS / 矢量瓦片。

---

**7. 前端改造点**

**7.1 API 封装**

建议新增：

```text
src/features/acars/api/live.ts
```

函数：

```ts
uploadLiveAcarsPosition(token, payload)
fetchLiveAcarsFlights(token, bbox?)
fetchLiveAcarsTrack(token, publicId, params?)
endLiveAcarsFlight(token, clientFlightId)
```

**7.2 上传 Hook**

建议新增：

```text
src/features/acars/hooks/useLiveAcarsPositionSync.ts
```

职责：

- 监听 `token`、`isTracking`、`flightData?.id`、`aircraftData`、`dispatch`。
- 当 `isTracking && token && flightData?.id && aircraftData` 成立时，每 5 秒上传一次。
- 上传失败不打断本地 ACARS，只记录 debug 或低频提示。
- 停止/取消/完成上传 PIREP 时调用 `endLiveAcarsFlight()`。

接入位置：

```text
src/pages/HomeV2Page.tsx
```

**7.3 地图在线交通 Hook**

建议新增：

```text
src/features/maps/hooks/useLiveAcarsTraffic.ts
```

职责：

- 每 5 秒拉取 `/api/acars/live`。
- 可传当前地图 bbox，降低远期大规模返回量。
- 过滤本机 `client_flight_id === flightData.id`，避免自己显示两架飞机。
- 保留短暂旧数据，超过 stale 窗口后隐藏，避免网络抖动导致 marker 闪烁。

**7.4 地图组件**

修改：

```text
src/features/maps/components/AirlineOperationsMap.tsx
```

新增 props：

```ts
liveTraffic?: LiveAcarsFlight[];
selectedTrafficId?: string | null;
selectedTrafficTrack?: LiveAcarsTrackPoint[];
onTrafficSelect?: (flight: LiveAcarsFlight) => void;
```

新增图层：

- `remoteTrafficLayerRef`：远端飞机 marker。
- `selectedTrafficTrackLayerRef`：被选中远端飞机航迹。

图标：

- 本机 ACARS 继续使用当前红色飞机。
- 远端飞机建议用蓝白或琥珀色图标，避免与本机混淆。

Tooltip 建议显示：

```text
CCA1234
ZBAA -> ZSPD
A320 / B-1234
FL350 · GS 452kt
Updated 4s ago
```

---

**8. 服务端改造点**

建议新增：

```text
server/lib/live-acars.ts
server/app/api/acars/live/route.ts
server/app/api/acars/live/[publicId]/track/route.ts
server/app/api/acars/live/[clientFlightId]/route.ts
```

`server/lib/live-acars.ts` 建议函数：

```ts
upsertLiveAcarsPosition(auth, payload)
listLiveAcarsFlights(params)
getLiveAcarsTrack(publicId, params)
endLiveAcarsFlight(auth, clientFlightId)
cleanupStaleLiveAcarsFlights()
```

`upsertLiveAcarsPosition` 内部流程：

1. 校验 auth。
2. 校验 payload。
3. 如果传入 `dispatch_id`，验证该 dispatch 属于当前用户。
4. upsert `active_acars_flights`。
5. 根据采样规则读取上一条 track point，决定是否插入新点。
6. 返回 `public_id` 和是否插入航迹点。

---

**9. 清理策略**

实时状态是短生命周期数据，需要主动结束和被动清理两套机制。

主动结束：

- 用户取消当前 ACARS 会话。
- 用户停止飞行。
- PIREP 上传成功并清空本地会话。
- 用户退出登录。

被动过期：

- 地图查询只展示 `last_seen_at > NOW() - INTERVAL '20 seconds'`。
- 后台清理将长时间未心跳的 active flight 标记为 `ENDED`。
- 结束后的航迹保留 15-30 分钟。

清理 SQL 示例：

```sql
UPDATE active_acars_flights
SET status = 'ENDED', ended_at = COALESCE(ended_at, NOW())
WHERE status = 'ACTIVE'
  AND last_seen_at < NOW() - INTERVAL '2 minutes';

DELETE FROM active_acars_flights
WHERE status = 'ENDED'
  AND COALESCE(ended_at, last_seen_at) < NOW() - INTERVAL '30 minutes';
```

由于 `active_acars_track_points.active_flight_id` 使用 `ON DELETE CASCADE`，删除 ended flight 会自动删除实时航迹。

部署初期如没有独立 worker，可以在 `GET /api/acars/live` 或 `POST /api/acars/live` 中低频触发 best-effort cleanup，例如每 1-5 分钟一次。

---

**10. 权限与隐私**

建议 v1 要求已登录用户才能查看在线交通和航迹。

返回数据只包含：

- `public_id`
- 航班号 / 呼号
- 起降机场
- 机型 / 注册号
- phase
- 坐标和基础飞行参数
- 更新时间

不返回：

- email
- account id
- pilot id
- Discord id
- raw profile
- token
- PIREP raw payload

如果未来要公开展示在线地图，应增加单独的 public projection endpoint，并进一步匿名化用户身份。

---

**11. 性能评估**

假设 50 架飞机同时在线：

- 最新位置：50 架 * 12 次/分钟 = 600 次 upsert/分钟。
- 航迹采样 30 秒：50 架 * 2 点/分钟 = 100 次 insert/分钟。
- 进近阶段 10 秒采样只占少数航班，不会显著改变总量。

PostgreSQL 对此规模压力较低，因为：

- 最新状态每航班只更新一行。
- 航迹点是 append-only，索引简单。
- 查询在线列表只扫 `status + last_seen_at` 范围。
- 查询航迹只按 `active_flight_id + sampled_at`。

主要前端风险：

- 点击长途航班后一次性绘制过多点。
- 每 5 秒全量刷新航迹。
- 同时展示多架飞机完整航迹。

对应控制：

- 航迹降采样到 15 小时约 1800-2500 点。
- 增量拉取。
- 同时只显示一架选中飞机航迹。
- 低 zoom 返回简化点。

结论：

采用“最新位置 5 秒 upsert + 航迹服务端降采样 + 点击后按需加载 + 增量刷新 + 结束后清理”的方案，在当前规模下不会造成明显性能问题，并且保留了向 Redis、SSE/WebSocket 或更高级轨迹简化演进的空间。

---

**12. 实施顺序**

建议分 5 步落地：

1. 服务端数据层
   - 新增迁移 `023_create_active_acars_flights.sql`。
   - 新增 `server/lib/live-acars.ts`。
   - 实现 payload 校验、upsert、采样插入、结束与清理。

2. 服务端 API
   - `POST /api/acars/live`
   - `GET /api/acars/live`
   - `GET /api/acars/live/:publicId/track`
   - `DELETE /api/acars/live/:clientFlightId`

3. 客户端上传
   - 新增 `src/features/acars/api/live.ts`。
   - 新增 `useLiveAcarsPositionSync`。
   - 接入 `HomeV2Page`。
   - 在停止/取消/PIREP 上传成功后主动结束在线状态。

4. 地图展示
   - 新增 `useLiveAcarsTraffic`。
   - `AirlineOperationsMap` 增加远端飞机图层。
   - 点击 marker 加载并显示选中航迹。
   - 选中航迹使用 `since` 增量刷新。

5. 验证与调优
   - 单客户端：进入 ACARS 后在线列表出现，退出后消失。
   - 双客户端：A 能看到 B，点击 B 可看到航迹。
   - 长航线模拟：验证 2,000-3,000 点渲染流畅。
   - 网络异常：断开心跳后 20 秒地图隐藏，2 分钟后服务端标记 ended。
   - 隐私检查：接口不泄漏账号内部 ID 和敏感字段。

---

**13. v1 不建议做的事情**

- 不建议一开始引入 WebSocket。5 秒刷新需求用 HTTP 轮询更简单、更稳定。
- 不建议所有在线航迹默认展示，会拖慢地图且视觉噪音高。
- 不建议把实时航迹长期保存在 PIREP 表中，职责会混乱。
- 不建议前端自行上传其他用户航迹或点对点交换数据，所有实时状态应以服务端为准。
- 不建议每 5 秒全量拉取选中飞机完整航迹，应使用 `since` 增量。

---

**14. 后续演进**

当在线规模明显增长后，可考虑：

- Redis 保存 `active_acars_flights` 最新状态，PostgreSQL 只保留航迹点。
- SSE/WebSocket 推送在线飞机位置，减少轮询延迟。
- Douglas-Peucker 或按地图像素误差做航迹简化。
- 管理端实时监控在线航班、心跳延迟和异常客户端。
- 公开在线地图时加入匿名化、延迟显示或隐私开关。
