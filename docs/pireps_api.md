**Ciallo Server API 文档（v1）**

Base URL：
- 生产环境：`https://api.virtualcca.org`
- 所有接口前缀：`/api`

认证方式：
- 需要登录的接口使用请求头：`Authorization: Bearer <token>`
- `Content-Type: application/json`

---

**1. 健康检查**

`GET /api/health`  
用途：服务存活检查。

响应示例：
```json
{
  "ok": true,
  "service": "phoenix-api"
}
```

---

**2. 认证与飞行员登录**

`POST /api/auth/precheck`  
用途：检查用户名是否存在、是否已设置密码。  
请求：
```json
{"username":"CCA0002"}
```

`POST /api/auth/login`  
用途：用户名+密码登录。  
请求：
```json
{"username":"CCA0002","password":"your_password"}
```
响应（成功）：
```json
{"token":"...","expiresInSeconds":604800,"pilot":{}}
```

`GET /api/auth/me`  
用途：获取当前登录飞行员信息（需 Bearer Token）。

`POST /api/auth/set-password`  
用途：首次设置密码（需要 bootstrapToken）。  
请求：
```json
{"username":"CCA0002","password":"new_password","bootstrapToken":"..."}
```

---

**3. 浏览器 OAuth 自动鉴权（无密码链路）**

`POST /api/auth/external/start`  
用途：发起 OAuth，会返回授权链接。  
请求：
```json
{"username":"CCA0002"}
```
响应：
```json
{"state":"...","authorizeUrl":"https://...","expiresInSeconds":600}
```

用户在浏览器打开 `authorizeUrl` 完成授权后：

`POST /api/auth/external/poll`  
用途：轮询授权结果并获取可直接调用 API 的 token。  
请求：
```json
{"username":"CCA0002","state":"..."}
```
响应（成功）：
```json
{
  "status":"verified",
  "bootstrapToken":"...",
  "expiresInSeconds":600,
  "token":"...",
  "tokenExpiresInSeconds":604800
}
```

---

**4. 基础数据查询**

`GET /api/airports`  
参数：`q`, `limit`  
`GET /api/airports/{code}`

`GET /api/fleets`  
参数：`q`, `typeCode`, `hidden`, `limit`  
`GET /api/fleets/{identifier}`

`GET /api/aircraft`  
参数：`q`, `fleetId`, `sourceFleetId`, `typeCode`, `limit`  
`GET /api/aircraft/{identifier}`

`GET /api/routes`  
参数：`q`, `departure`, `arrival`, `flightNumber`, `callsign`, `hidden`, `sourceFleetId`, `limit`  
`GET /api/routes/{identifier}`

---

**5. PIREP（飞行日志）**

`POST /api/pireps`（需 Bearer Token）  
用途：上传/更新当前飞行员 PIREP 原始日志。  
请求体支持：
- `{"data": {...vamsys pirep...}}`
- 或扁平 `{...}`

`GET /api/pireps`（需 Bearer Token）  
用途：查询当前飞行员 PIREP 列表。  
参数：`status`, `limit`, `offset`

`GET /api/pireps/stats`（需 Bearer Token）  
用途：查询当前飞行员统计信息。  
参数：`days`（可选，例如 `30`）

响应中的统计字段包含：
- `total_flights`
- `total_flight_seconds`
- `total_distance_nm`
- `average_landing_rate`
- `average_landing_g`
- `total_points`
- `last_flight_time`

---

**6. 常见状态码**

- `200`：成功
- `400`：请求参数错误
- `401`：未登录或 token 无效
- `404`：资源不存在
- `409`：冲突（如重复/归属冲突）
- `500`：服务内部错误
- `503`：外部平台不可用
