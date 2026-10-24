**Account Context API**

基础地址：

```text
https://api.virtualcca.org/api
```

本文档描述迁移后的账号上下文模型。当前后端仍兼容旧 `pilot` 模型，但客户端新代码应优先使用 `account + memberships`。

---

**1. 数据模型**

旧模型：

```text
pilot = 一个航司里的飞行员身份
```

新模型：

```text
account = 中心账号
airline_membership = account 在某个航司下的飞行员身份
```

核心关系：

```text
account 1 -> N airline_memberships
airline_membership 1 -> 1 legacy pilot
pirep -> account_id 必填，airline_membership_id 可选
dispatch -> account_id 必填，airline_membership_id 可选
```

兼容规则：

- 登录 token 当前仍保留 `sub = legacy pilot_id`，避免旧客户端立刻失效。
- 新 token 会额外包含 `account_id` 和 `legacy_pilot_id`。
- 如果旧 token 没有 `account_id`，服务端会通过 `pilot_id` 自动解析中心账号。
- 响应里的 `pilot` 暂时保留，客户端不要删除旧字段读取逻辑。
- 新客户端应优先读取 `account` 和 `memberships`。

---

**2. 登录返回结构**

```http
POST /api/auth/login
```

请求：

```json
{
  "username": "CCA0006",
  "password": "your-password"
}
```

响应：

```json
{
  "token": "jwt-token",
  "account": {
    "id": 1,
    "username": "CCA0006",
    "display_name": "Jiaqi L.",
    "email": "user@example.com",
    "email_verified_at": "2026-04-23T10:00:00.000Z",
    "created_at": "2026-04-20T10:00:00.000Z",
    "updated_at": "2026-04-23T10:00:00.000Z"
  },
  "memberships": [
    {
      "id": 1,
      "account_id": 1,
      "airline_id": 265,
      "legacy_pilot_id": 16,
      "airline_pilot_id": "116100",
      "callsign": "CCA0006",
      "rank_id": 2697,
      "hub_id": 306,
      "current_airport_icao": "ZBAA",
      "status": "ACTIVE",
      "last_synced_at": "2026-04-23T10:00:00.000Z"
    }
  ],
  "pilot": {
    "id": 16,
    "username": "CCA0006",
    "rank_id": 2697,
    "current_airport_icao": "ZBAA"
  }
}
```

客户端建议：

- 用 `token` 保存登录态。
- 用 `account` 展示中心账号信息。
- 用 `memberships[0]` 作为当前默认航司身份。
- 如果 `memberships` 为空，说明这是纯中心账号/离线用户，仍可执行离线航班。

---

**3. 获取当前账号上下文**

```http
GET /api/me
Authorization: Bearer <token>
```

用途：

- 客户端启动恢复登录态。
- 获取中心账号和航司身份。
- 替代仅依赖 `/api/auth/me` 的旧逻辑。

成功响应：

```json
{
  "account": {
    "id": 1,
    "username": "CCA0006",
    "display_name": "Jiaqi L.",
    "email": "user@example.com"
  },
  "memberships": [
    {
      "id": 1,
      "airline_id": 265,
      "callsign": "CCA0006",
      "status": "ACTIVE",
      "current_airport_icao": "ZBAA"
    }
  ],
  "pilot": {
    "id": 16,
    "username": "CCA0006"
  }
}
```

未登录：

```json
{
  "error": "Unauthorized"
}
```

HTTP 状态码：`401`

---

**4. 旧当前用户接口**

```http
GET /api/auth/me
Authorization: Bearer <token>
```

用途：兼容旧客户端。

当前也会返回：

- `account`
- `memberships`
- `pilot`

新客户端可以继续调用这个接口，但推荐迁移到 `/api/me`，语义更清楚。

---

**5. 获取航司身份列表**

```http
GET /api/me/airline-memberships
Authorization: Bearer <token>
```

成功响应：

```json
{
  "data": [
    {
      "id": 1,
      "account_id": 1,
      "airline_id": 265,
      "legacy_pilot_id": 16,
      "airline_pilot_id": "116100",
      "callsign": "CCA0006",
      "rank_id": 2697,
      "hub_id": 306,
      "current_airport_icao": "ZBAA",
      "status": "ACTIVE"
    }
  ],
  "count": 1
}
```

客户端用途：

- 未来支持用户切换航司身份。
- 判断当前用户是否有航司身份。
- 获取航司内当前位置、rank、hub 等信息。

---

**6. 获取航司列表**

```http
GET /api/airlines
```

成功响应：

```json
{
  "data": [
    {
      "id": 265,
      "code": "CCA",
      "name": "Virtual CCA",
      "status": "ACTIVE"
    }
  ],
  "count": 1
}
```

用途：

- 展示支持的入驻航司。
- 注册/导入流程选择航司。
- 后续做多航司筛选。

---

**7. 和 PIREP / Dispatch 的关系**

离线航班：

```json
{
  "flight_scope": "OFFLINE",
  "source_system": "client",
  "airline_id": null,
  "airline_membership_id": null
}
```

航司航班：

```json
{
  "flight_scope": "AIRLINE",
  "source_system": "client",
  "airline_id": 265,
  "airline_membership_id": 1
}
```

重要行为：

- PIREP 列表和统计以 `account_id` 为主维度。
- 离线 PIREP 会进入个人总记录，但不归属任何航司。
- 航司 PIREP 会进入个人总记录，并可按航司身份过滤。
- 离线签派不会清理航司签派，也不会更新航司身份当前位置。
- 航司签派/航司 PIREP 会更新对应 membership 的当前位置。

---

**8. 客户端迁移建议**

登录后保存：

- `token`
- `account`
- `memberships`
- `pilot`，仅作为旧字段 fallback

首页展示：

- 用户名称优先 `account.display_name`
- 呼号优先当前 membership 的 `callsign`
- 当前位置优先当前 membership 的 `current_airport_icao`

飞行记录：

- 个人总列表：不传 scope，默认查当前 account 的全部 PIREP。
- 离线列表：`GET /api/pireps?scope=OFFLINE`
- 航司列表：`GET /api/pireps?scope=AIRLINE`

签派：

- 离线签派：`dispatch_scope: "OFFLINE"`
- 航司签派：`dispatch_scope: "AIRLINE"`，并带 `airline_id` 或 `airline_membership_id`
