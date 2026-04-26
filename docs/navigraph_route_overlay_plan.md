# Navigraph 航路轨迹展示技术方案（签派单地图）

## 1. 目标

在签派单页面的地图区域，基于飞行员输入的航路字符串（如 `ZBAA SID FIX A1 FIX ... STAR ZSPD`），展示“可追溯的实际航迹线（polyline）”。

本阶段仅输出方案，不改动现有代码逻辑。

---

## 2. 结论（可行性）

可行。  
Navigraph Navigation Data API 主要用于**获取 AIRAC 数据包**，不直接提供“按航路字符串实时返回完整坐标线”的接口。  
推荐方案：下载 navdata（DFD v2 SQLite）后由我方服务端解析并对前端提供“已展开轨迹点”。

---

## 3. 总体架构

1. 客户端（Phoenix）
- 提交：起降 ICAO + 航路字符串 + AIRAC（可选）
- 获取：已展开轨迹点、未解析段、警告信息
- 渲染：OSM 地图 polyline（主线/降级线）

2. 我方后端（建议新增 navdata service）
- 管理 Navigraph OAuth token
- 定期拉取/更新 navdata package
- 维护本地 SQLite 索引（按 AIRAC cycle）
- 提供 route expand API 给前端

3. Navigraph
- OAuth 授权
- navdata package 列表与 signed URL 下载

---

## 4. 数据与解析来源

基于 DFD v2（SQLite）：

- `tbl_ea_enroute_waypoints`：航路点坐标与标识
- `tbl_er_enroute_airways`：航路（airway）与顺序点（seq）
- `tbl_pd_sids` / `tbl_pe_stars`：SID/STAR（第二阶段接入）
- 机场/跑道/程序关联表（第二阶段）

说明：第一阶段优先支持 Enroute（`DCT + AIRWAY`），SID/STAR 可先跳过或按直连降级。

---

## 5. 后端建议新增 API

## 5.1 展开航路（核心）

`POST /api/nav/route/expand`

请求示例：

```json
{
  "departureIcao": "ZBAA",
  "arrivalIcao": "ZSPD",
  "routeText": "B458 GULEK A470 HSN W40 DST",
  "airacCycle": "2504"
}
```

返回示例：

```json
{
  "ok": true,
  "airacCycle": "2504",
  "segments": [
    {
      "kind": "airway",
      "name": "A470",
      "from": "GULEK",
      "to": "HSN",
      "points": [
        { "ident": "GULEK", "lat": 31.123, "lon": 120.321 },
        { "ident": "XXXX", "lat": 31.555, "lon": 121.011 },
        { "ident": "HSN", "lat": 30.999, "lon": 121.777 }
      ]
    }
  ],
  "polyline": [
    { "lat": 31.123, "lon": 120.321 },
    { "lat": 31.555, "lon": 121.011 },
    { "lat": 30.999, "lon": 121.777 }
  ],
  "unresolvedTokens": [],
  "warnings": []
}
```

## 5.2 AIRAC 状态（可选）

`GET /api/nav/airac/status`

用于前端提示“当前签派使用的 AIRAC 版本”。

---

## 6. 航路解析算法（第一阶段）

输入：航路字符串 tokens（空格切分）  
目标：输出可绘制的连续点列（polyline）

1. 预处理
- 大写、去多余空格
- 识别并剔除装饰 token（如 `DCT`）
- 建立 token 流

2. 点识别
- 先在 waypoint 表按 `ident` 查点
- 存在重名点时按上下文约束选择：
  - 出发/到达 ICAO 区域优先
  - 与前后点距离最短优先
  - 命中 airway 连接关系优先

3. airway 展开
- 识别模式：`FIX AIRWAY FIX`
- 在 airway 表中找到该 airway 的有序点列
- 在 `fromFix -> toFix` 区间切片并加入 polyline
- 若方向反向，按逆序切片

4. 降级策略
- token 无法解析时记录 `unresolvedTokens`
- 若两端点可识别，允许直线连接并标记 `kind=dct_fallback`
- 整体不可解析则返回空并附错误描述

5. 输出结构
- `segments`：供 UI 做分段提示
- `polyline`：供地图直接渲染
- `warnings/unresolvedTokens`：供用户提示

---

## 7. 前端地图展示建议

签派单地图上：

1. 主轨迹线
- 已解析段：亮色实线（如 `#7dd3fc`）
- 降级段：低饱和虚线（如 `rgba(125,211,252,0.45)`）

2. 交互
- hover 段时显示：段类型、airway 名称、起止点、点数
- 右上角标签显示 `AIRAC 2504`

3. 异常提示
- 若有未解析 token，在地图下展示：`未解析：XXX, YYY`

---

## 8. 缓存与性能

1. 后端缓存
- 以 `routeText + dep + arr + cycle` 作为 key 缓存展开结果
- 命中后直接返回，避免重复 SQL 解析

2. 索引建议（SQLite）
- waypoint ident 索引
- airway name + seq 索引
- 常用组合（airway + fix）辅助索引

3. 前端
- 同一路由重复进入签派页可本地短缓存（session）

---

## 9. 风险与边界

1. 重名航路点歧义
- 必须做 disambiguation，否则会跳区错连

2. SID/STAR 文本
- 第一阶段可不展开程序段；展示为“程序段未展开”

3. AIRAC 差异
- 用户输入路线与当前周期不一致时会出现“查不到点/航路”
- 需要显式提示周期信息

4. 合规
- 遵守 Navigraph API 使用协议与展示限制

---

## 10. 分阶段实施建议

Phase 1（最小可用）
- 后端完成 navdata 下载与本地解析
- `POST /api/nav/route/expand`
- 前端签派地图渲染 polyline + 未解析提示
- 支持 `DCT + AIRWAY`

Phase 2（增强）
- SID/STAR 展开
- 更强 disambiguation（区域/航路拓扑）
- 分段可视化与错误定位

Phase 3（体验）
- 航路点详情 hover
- 与 SimBrief 路由对比高亮
- 一键修复建议（替换不可解析 token）

---

## 11. 需要后端补充项（最小清单）

1. Navigraph OAuth 与 token 存储  
2. Navdata package 下载与更新任务（按 AIRAC）  
3. 本地 SQLite 解析器（至少 waypoint + airway）  
4. `POST /api/nav/route/expand` API  
5. （可选）`GET /api/nav/airac/status` API  

---

## 12. 验收标准（Phase 1）

1. 输入可解析 enroute 航路时，地图显示连续轨迹线；  
2. 不可解析 token 会在 UI 明确提示；  
3. 同一路由二次进入响应明显更快（缓存命中）；  
4. 不影响现有签派主流程（失败时可降级为仅显示直连线）。

