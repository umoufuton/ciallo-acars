**Dispatch + PIREP 联动 API 说明**

Base URL: `https://api.virtualcca.org/api`  
鉴权：`Authorization: Bearer <token>`（除健康检查外都需要）

**1. 获取当前签派**
`GET /dispatch/current`

响应：
```json
{
  "current_airport_icao": "ZBAA",
  "dispatch": {
    "id": 123,
    "pilot_id": 1,
    "status": "ACTIVE",
    "departure_icao": "ZBAA",
    "arrival_icao": "ZSPD",
    "flight_number": "CCA1234",
    "callsign": "CCA1234",
    "operator_code": "CCA",
    "route_id": 1001,
    "fleet_id": 2001,
    "aircraft_id": 3001,
    "aircraft_type": "A320",
    "registration": "B-1234",
    "dispatch_payload": {},
    "created_at": "2026-04-19T08:00:00.000Z",
    "updated_at": "2026-04-19T08:00:00.000Z",
    "cleared_at": null
  }
}
```
无有效签派时：
```json
{
  "current_airport_icao": "ZBAA",
  "dispatch": null
}
```

**2. 创建/覆盖当前签派**
`POST /dispatch/current`

请求体（最小）：
```json
{
  "departure_icao": "ZBAA",
  "arrival_icao": "ZSPD"
}
```

请求体（推荐）：
```json
{
  "departure_icao": "ZBAA",
  "arrival_icao": "ZSPD",
  "flight_number": "CCA1234",
  "callsign": "CCA1234",
  "operator_code": "CCA",
  "route_id": 1001,
  "fleet_id": 2001,
  "aircraft_id": 3001,
  "aircraft_type": "A320",
  "registration": "B-1234",
  "form": {
    "simbrief_id": "abc",
    "remarks": "test dispatch payload"
  }
}
```

行为：
- 旧的 `ACTIVE/IN_PROGRESS` 签派会先置为 `CANCELLED`
- 新签派写入为 `ACTIVE`
- 同事务更新 `pilots.current_airport_icao = departure_icao`

响应：
```json
{
  "ok": true,
  "current_airport_icao": "ZBAA",
  "dispatch": { "...": "..." }
}
```

**3. 删除当前签派**
`DELETE /dispatch/current`

行为：
- 将当前 `ACTIVE/IN_PROGRESS` 签派置为 `CANCELLED`

响应：
```json
{
  "ok": true,
  "dispatch": { "...": "..." }
}
```
若原本没有有效签派：
```json
{
  "ok": true,
  "dispatch": null
}
```

**4. 上传 PIREP（已联动签派）**
`POST /pireps`

支持两种请求格式：
- 扁平对象：`{ ...pirepFields }`
- vamsys 风格：`{ "data": { ...pirepFields } }`

可选字段用于精确清签派：
- `dispatch_id`（优先匹配）
- `flight_number`
- `departure_icao` / `arrival_icao`
- 或 `departure_airport.icao` / `arrival_airport.icao`

行为（同一事务）：
1. 写入/更新 PIREP  
2. 清理当前签派为 `CLEARED`  
   - 先按 `dispatch_id + pilot_id + ACTIVE/IN_PROGRESS`
   - 无 `dispatch_id` 时回退用 `pilot_id + flight_number + dep/arr + ACTIVE/IN_PROGRESS`  
3. 更新 `pilots.current_airport_icao = arrival_icao`

响应：
```json
{
  "ok": true,
  "pirep": { "...": "..." },
  "current_airport_icao": "ZSPD"
}
```

**5. 查询 PIREP 列表**
`GET /pireps?limit=20&offset=0&status=accepted`

响应：
```json
{
  "data": [ { "...": "..." } ],
  "count": 1
}
```

**6. 查询飞行员统计**
`GET /pireps/stats`  
`GET /pireps/stats?days=30`

响应：
```json
{
  "pilotId": 1,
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
    "last_flight_time": "2026-04-19T07:30:00.000Z"
  }
}
```

**状态码约定**
- `200` 成功
- `400` 参数错误
- `401` 未授权/token 无效
- `404` 资源不存在
- `409` 冲突（如 PIREP source id 归属冲突）
- `500` 服务内部错误