# Local MSFS Navigation Data Plan

本文档记录 Ciallo ACARS 的本地导航数据方案。

背景：我们曾尝试向 Navigraph 申请后端 API / Navigation Data API，但由于当前产品形态不符合其使用条款，不能由 Ciallo 后端集中获取、缓存或分发 AIRAC 导航数据。因此替代方案是：**客户端只读取用户本机已安装到 MSFS 2020 / MSFS 2024 的导航数据，用于本机地图航路显示和航路解析**。

该方案的核心边界：

- Core Server 不下载 AIRAC。
- Core Server 不存储 Navigraph AIRAC。
- Core Server 不向客户端分发导航数据。
- 客户端只读取用户本机已有的模拟器导航数据。
- 解析出的全量索引只保存在用户本机。
- 不上传用户本机 Navigraph 数据到 Ciallo 服务器。

---

## 1. 目标

客户端在本机读取 MSFS 2020 / MSFS 2024 已安装的导航数据，支持：

- 签派航路解析。
- ACARS 地图航路 overlay。
- PIREP 地图航路参考线。
- 航点、导航台、航路查询。
- 未来 SID / STAR / Approach 展示的基础能力。

第一阶段不追求完整航图能力，只做 enroute route overlay。

---

## 2. 总体架构

```text
MSFS Community / Official Packages
          ↓
Ciallo Client 本地扫描导航数据包
          ↓
识别 Navigraph / MSFS stock / third-party source
          ↓
解析可用导航数据
          ↓
生成本地 SQLite 轻量索引
          ↓
Tauri Rust commands 提供本地查询
          ↓
React 前端地图 / 签派 / PIREP 页面使用
```

建议模块结构：

```text
src-tauri/src/navdata/
  mod.rs
  scanner.rs       // 扫描 MSFS 安装路径和 Packages
  source.rs        // 识别 Navigraph / stock / third-party
  parser.rs        // 解析导航数据文件
  index.rs         // 构建 SQLite 本地索引
  query.rs         // 查询 airway / waypoint / navaid
  route.rs         // 解析 route string
  cache.rs         // 本地缓存和元数据
```

前端不直接读文件，只通过 Tauri commands：

```ts
invoke('navdata_status')
invoke('navdata_scan')
invoke('navdata_rebuild_index')
invoke('navdata_resolve_route', { route })
invoke('navdata_search_fix', { query, limit })
```

---

## 3. 数据来源

MSFS 导航数据来源通常有：

```text
Official\OneStore
Official\Steam
Community
```

Navigraph 通常安装在 Community 下，目录名可能类似：

```text
Community\navigraph-navdata
Community\navigraph-navdata-base
Community\navigraph-navdata-airports
```

目录名不能完全硬编码。推荐扫描：

- `manifest.json`
- `layout.json`
- package folder name
- manifest `title`
- manifest `creator`

识别规则：

```text
如果 folder / manifest.title / manifest.creator 包含 navigraph
  source = navigraph
否则如果是 Official 包
  source = msfs_stock
否则
  source = third_party
```

优先级：

```text
Navigraph > third-party navdata package > MSFS stock
```

如果用户安装了 Navigraph，优先使用 Navigraph。没有 Navigraph 时 fallback 到 MSFS stock。

---

## 4. MSFS 路径发现

自动发现目标：

- MS Store 版 MSFS 2020
- Steam 版 MSFS 2020
- MSFS 2024
- 用户自定义 Packages 路径

候选配置文件：

```text
%LOCALAPPDATA%\Packages\Microsoft.FlightSimulator_8wekyb3d8bbwe\LocalCache\UserCfg.opt
%APPDATA%\Microsoft Flight Simulator\UserCfg.opt
%LOCALAPPDATA%\Packages\Microsoft.Limitless_8wekyb3d8bbwe\LocalCache\UserCfg.opt
```

`UserCfg.opt` 中通常有：

```text
InstalledPackagesPath "D:\MSFS\Packages"
```

得到：

```text
{InstalledPackagesPath}\Community
{InstalledPackagesPath}\Official
```

如果自动发现失败，UI 允许手动选择：

```text
Settings -> Navigation Data -> Choose MSFS Packages Folder
```

---

## 5. 本地索引

不要每次地图渲染都扫描 MSFS 文件。第一次扫描后生成本地 SQLite 索引。

推荐路径：

```text
app_data_dir/navdata/navdata.sqlite
app_data_dir/navdata/navdata_meta.json
```

### 5.1 navdata_meta

```sql
CREATE TABLE navdata_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
```

建议 key：

```text
source
cycle
packages_path
indexed_at
schema_version
source_package
```

### 5.2 airports

```sql
CREATE TABLE airports (
  icao TEXT PRIMARY KEY,
  name TEXT,
  lat REAL,
  lon REAL,
  source TEXT,
  cycle TEXT
);
```

### 5.3 waypoints

```sql
CREATE TABLE waypoints (
  id INTEGER PRIMARY KEY,
  ident TEXT NOT NULL,
  region TEXT,
  lat REAL NOT NULL,
  lon REAL NOT NULL,
  type TEXT NOT NULL,
  source TEXT NOT NULL,
  cycle TEXT,
  UNIQUE(ident, region, type, source)
);

CREATE INDEX idx_waypoints_ident ON waypoints(ident);
```

### 5.4 navaids

```sql
CREATE TABLE navaids (
  id INTEGER PRIMARY KEY,
  ident TEXT NOT NULL,
  name TEXT,
  type TEXT NOT NULL,
  frequency TEXT,
  lat REAL NOT NULL,
  lon REAL NOT NULL,
  source TEXT NOT NULL,
  cycle TEXT
);

CREATE INDEX idx_navaids_ident ON navaids(ident);
```

### 5.5 airways

```sql
CREATE TABLE airways (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  sequence INTEGER NOT NULL,
  fix_ident TEXT NOT NULL,
  fix_region TEXT,
  lat REAL NOT NULL,
  lon REAL NOT NULL,
  source TEXT NOT NULL,
  cycle TEXT
);

CREATE INDEX idx_airways_name_sequence ON airways(name, sequence);
```

### 5.6 airway_edges

MSFS / Navigraph BGL 中的 enroute airway 更接近“航点邻接边”结构，因此客户端本地索引额外维护 `airway_edges`。

```sql
CREATE TABLE airway_edges (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  from_ident TEXT NOT NULL,
  to_ident TEXT NOT NULL,
  from_lat REAL,
  from_lon REAL,
  source TEXT NOT NULL,
  cycle TEXT,
  UNIQUE(name, from_ident, to_ident, source)
);

CREATE INDEX idx_airway_edges_name_from ON airway_edges(name, from_ident);
CREATE INDEX idx_airway_edges_name_to ON airway_edges(name, to_ident);
```

`from_lat/from_lon` 用于解决全球重复 ident 带来的歧义。例如某些 airway 里存在 `SHR` 这类在不同地区重复的航点，resolver 会优先使用 airway edge 本身记录的本地坐标，而不是只按 ident 全局查询。

### 5.7 runways

```sql
CREATE TABLE runways (
  id INTEGER PRIMARY KEY,
  airport_icao TEXT NOT NULL,
  ident TEXT NOT NULL,
  lat REAL,
  lon REAL,
  heading REAL,
  length_ft REAL,
  source TEXT
);
```

---

## 6. 航路解析

输入示例：

```text
ZBAA DCT SADLI A461 LAMEN W66 SHL DCT ZSPD
```

解析流程：

1. 拆分 tokens。
2. 识别 token 类型：
   - Airport: `ZBAA`
   - Airway: `A461`
   - Waypoint / Navaid: `SADLI`
   - Direct marker: `DCT`
3. `DCT A B` 直接连接两个 fix。
4. `FIX AIRWAY FIX`：
   - 查询 airway 的点序列。
   - 找到 entry fix 和 exit fix。
   - 截取中间航路点。
   - 如果方向反向，则反转输出。
5. 输出 points / segments / warnings。

返回结构：

```json
{
  "ok": true,
  "cycle": "2504",
  "source": "navigraph",
  "points": [
    {
      "ident": "ZBAA",
      "type": "AIRPORT",
      "lat": 40.0801,
      "lon": 116.5846
    },
    {
      "ident": "SADLI",
      "type": "WAYPOINT",
      "lat": 39.12,
      "lon": 117.22
    }
  ],
  "segments": [
    {
      "kind": "DCT",
      "from": "ZBAA",
      "to": "SADLI"
    },
    {
      "kind": "AIRWAY",
      "name": "A461",
      "from": "SADLI",
      "to": "LAMEN",
      "points": []
    }
  ],
  "warnings": []
}
```

缺失点时不要整体失败：

```json
{
  "warnings": [
    {
      "code": "FIX_NOT_FOUND",
      "token": "ABCDE"
    }
  ]
}
```

前端应尽量绘制已解析部分。

---

## 7. Tauri Commands

建议命令：

```rust
#[tauri::command]
async fn navdata_status() -> Result<NavdataStatus, String>;

#[tauri::command]
async fn navdata_scan() -> Result<NavdataScanResult, String>;

#[tauri::command]
async fn navdata_rebuild_index() -> Result<NavdataIndexResult, String>;

#[tauri::command]
async fn navdata_resolve_route(route: String) -> Result<ResolvedRoute, String>;

#[tauri::command]
async fn navdata_search_fix(query: String, limit: Option<u32>) -> Result<Vec<FixResult>, String>;
```

当前还包含两个辅助命令：

```rust
#[tauri::command]
async fn navdata_prefetch_backend_airports() -> Result<usize, String>;

#[tauri::command]
fn navdata_debug_airway(airway: String, fixes: Option<Vec<String>>) -> Result<AirwayDebugResult, String>;
```

状态类型：

```ts
type NavdataStatus = {
  available: boolean;
  source: 'navigraph' | 'msfs_stock' | 'third_party' | 'none';
  cycle?: string;
  packagesPath?: string;
  indexedAt?: string;
  databasePath?: string;
  warning?: string;
};
```

---

## 8. UI 设计

设置页新增：

```text
Navigation Data
```

显示内容：

```text
Source: Navigraph MSFS Navdata
Cycle: 2504
Status: Ready
Packages Path: D:\MSFS\Packages
Last indexed: 2026-05-03 12:30
```

操作：

- `Auto Detect`
- `Choose Folder`
- `Rebuild Index`
- `Open Diagnostics`

状态：

- `Ready`
- `Scanning`
- `Indexing`
- `No navdata found`
- `Unsupported package format`
- `Index failed`

无 Navigraph 但有 MSFS stock：

```text
No Navigraph navdata detected. Falling back to MSFS stock navdata.
```

完全不可用：

```text
Navigation data unavailable. Route overlay will be limited to airport-to-airport direct line.
```

合规提示：

```text
Ciallo ACARS 会读取你本机已安装的模拟器导航数据，用于本地航路显示。
这些导航数据不会上传到 Ciallo 服务器。
```

---

## 9. 失败兜底

导航数据不可用时，客户端仍然要可用。

兜底策略：

1. 如果只知道起降机场，画 DEP -> ARR 大圆航线。
2. 如果某些 fixes 解析失败，跳过 unresolved fix，保留 warning。
3. 如果 airway 无法解析，从 entry fix 直接连 exit fix。
4. 如果整条 route 都解析失败，画 DEP -> ARR direct line。
5. 地图 UI 显示 `Navdata unavailable` 或 `Partial route resolved`。

地图不能因为导航数据失败而白屏。

---

## 10. 与服务端边界

Core Server 不需要新增 AIRAC 表。

服务端继续负责：

- 账号。
- 航司航线。
- 签派。
- PIREP。
- 机场坐标。
- 个人飞机资产。

客户端负责：

- 本机导航数据扫描。
- 本机导航数据索引。
- 本机航路解析。
- 地图 overlay 绘制。

数据流：

```text
GET /api/routes/:id
        ↓
route.routing / dispatch route text
        ↓
navdata_resolve_route(route)
        ↓
map route overlay
```

一句话边界：

```text
服务端负责业务航线，客户端本地负责导航数据解释。
```

---

## 11. 分阶段落地计划

### Phase 1: Path Discovery + Package Detection

目标：

- 自动发现 MSFS Packages 路径。
- 扫描 Community / Official。
- 识别 Navigraph package。
- 读取 manifest/layout。
- 设置页显示 source / cycle / status。

不解析航路。

### Phase 2: Local Index Skeleton

目标：

- 创建本地 SQLite。
- 创建 navdata schema。
- 写入 navdata_meta。
- 支持 rebuild index 的空流程。
- UI 可以显示 indexed_at / db path。

### Phase 3: Airports / Waypoints / Navaids

目标：

- 解析机场、航点、导航台。
- 支持 `navdata_search_fix`。
- 支持地图点击/搜索辅助。

如果 Navigraph 包内存在可读 XML/JSON/SQLite，优先使用。

如果只有 BGL，需要评估：

- Rust BGL parser 可行性。
- 第三方解析库许可证。
- 是否适合打包。

### Phase 4: Airways + Route Resolution

目标：

- 索引 airway sequence。
- 支持 `FIX AIRWAY FIX`。
- 支持 DCT。
- 支持 partial resolution warnings。
- 支持地图航路 overlay。

### Phase 5: SID / STAR / Approach

后续再做。

原因：

- 程序数据更复杂。
- 与机场、跑道、程序 transition 强相关。
- 第一期 enroute overlay 已经能覆盖大部分地图展示需求。

---

## 12. 风险与注意事项

### 12.1 数据格式风险

MSFS 导航数据可能是 BGL 或其他封装格式。直接解析 BGL 有复杂度。

应先实现路径扫描和包识别，再研究具体解析。

### 12.2 许可证风险

不能引入会导致我们重新分发 Navigraph 数据的机制。

本地索引必须只保留在用户本机。

### 12.3 性能风险

第一次索引可能比较慢。

建议：

- 后台任务。
- 显示进度。
- 支持取消。
- 索引完成后增量复用。

### 12.4 数据新鲜度

用户更新 Navigraph AIRAC 后，需要检测 package / manifest / file mtime 变化。

如果变化：

```text
Navdata package changed. Rebuild index recommended.
```

---

## 13. 推荐下一步

优先实现：

1. `navdata` Rust 模块骨架。
2. MSFS Packages 路径自动发现。
3. Community / Official 包扫描。
4. Navigraph 包识别。
5. 设置页 Navigation Data 状态卡片。

不要第一步就解析 BGL。先确认用户机器上能稳定找到数据来源，再进入解析阶段。

---

## 14. 当前客户端实现状态

已在 Tauri 侧新增本地 navdata 能力：

```text
src-tauri/src/navdata/mod.rs
```

已注册 commands：

```ts
invoke('navdata_status')
invoke('navdata_scan')
invoke('navdata_rebuild_index', { packagesPath?: string })
invoke('navdata_prefetch_backend_airports')
invoke('navdata_search_fix', { query: 'SADLI', limit: 20 })
invoke('navdata_debug_airway', { airway: 'W131', fixes: ['NXD', 'AKDIM'] })
invoke('navdata_resolve_route', { route: 'ZBAA DCT SADLI A461 LAMEN DCT ZSPD' })
```

本地数据库位置：

```text
app_data_dir/navdata/navdata.sqlite
```

当前索引表：

```text
navdata_meta
airports
waypoints
navaids
airways
airway_edges
runways
```

当前 parser 支持：

- MSFS `UserCfg.opt` 自动发现 `InstalledPackagesPath`。
- 如果 `InstalledPackagesPath` 已经指向 `Community`，会直接识别 `navigraph-navdata` / `navigraph-nav-base` 等包，不再全量扫描所有包。
- 如果 `InstalledPackagesPath` 指向 Packages 根目录，会扫描 `Community` / `Official` / `Official\OneStore` / `Official\Steam`。
- 识别 Navigraph / MSFS stock / third-party navdata package。
- 读取 `manifest.json` / `layout.json` 基础信息。
- 优先级：`Navigraph > third_party > msfs_stock`。
- 解析常见 CSV/JSON 导出的 airport / waypoint / navaid / airway 数据。
- 解析 X-Plane 风格 `earth_fix.dat` / `earth_nav.dat` / `earth_awy.dat`。
- 解析 MSFS / Navigraph BGL 中的 waypoint records。
- 从 BGL waypoint records 中解析 enroute airway 邻接边，写入 `airway_edges`。
- 机场坐标优先使用后端 `map-index`，如果后端访问失败，则 fallback 到 OurAirports 公共机场数据。

当前 route resolver 支持：

- `DCT` / `DIRECT`。
- 机场、航点、导航台 lookup。
- `FIX AIRWAY FIX` 航路截取。
- `AIRWAY FIX` 形式，即前序 token 已经解析为 fix 时，可继续解析后续 airway。
- `LAMEN/N0495F330` 这类 ICAO flight plan speed/level suffix，会按 `LAMEN` 处理。
- 如果指定 airway 名称和本机 AIRAC 不一致，但两个 fix 在本机 navdata 中存在其他 airway 直连，会使用同端点 direct airway edge 兜底，避免地图断线。
- 缺失点或航路段时返回 `warnings`，不让地图白屏。

当前暂不支持：

- SID / STAR / Approach 程序解析，例如 `LAM82D`、`RUTASG`、`NXD71D`、`OLPAB8`。
- Runway transition / procedure transition 展示。
- 索引进度事件和取消任务。

注意：`navdata_rebuild_index` 已放入 Tauri blocking worker 线程执行，避免重建索引时阻塞 Tauri 主调度线程。前端仍可 await 最终结果，但 UI 不应把页面整体锁死。

---

## 15. 前端调用说明

本地导航数据只能通过 Tauri commands 调用。React 前端不要直接读取 MSFS 文件，也不要直接访问本地 SQLite。

### 15.1 推荐初始化流程

应用启动或进入需要航路 overlay 的页面时：

```ts
import { invoke } from '@tauri-apps/api/core';

const status = await invoke<NavdataStatus>('navdata_status');

if (!status.available) {
  // 可以提示用户去 Settings -> Navigation Data 执行 Rebuild Index。
  // 地图层应 fallback 到 DEP -> ARR direct line。
}
```

`navdata_status` 是轻量查询，可以安全地在页面初始化时调用。

### 15.2 设置页扫描和重建索引

用户在 Settings 中调试或首次配置时：

```ts
const scan = await invoke<NavdataScanResult>('navdata_scan');
```

`navdata_scan` 只扫描包信息，不写数据库，适合展示检测结果。

重建索引：

```ts
const index = await invoke<NavdataIndexResult>('navdata_rebuild_index', {
  packagesPath: null,
});
```

`packagesPath`：

- `null`：自动检测 MSFS 2020 / 2024 的 `UserCfg.opt` 和 Navigraph package。
- `string`：用户手动选择的 Packages / Community / Navigraph package 路径。

重建完成后建议刷新状态：

```ts
const status = await invoke<NavdataStatus>('navdata_status');
```

如果需要机场坐标 fallback，可在 rebuild 后调用：

```ts
await invoke<number>('navdata_prefetch_backend_airports');
```

该命令会先尝试后端机场轻量索引，失败后 fallback 到 OurAirports，并把机场坐标写入本地 SQLite。

### 15.3 搜索航点 / 机场 / 导航台

```ts
const fixes = await invoke<NavdataFixResult[]>('navdata_search_fix', {
  query: 'LAMEN',
  limit: 20,
});
```

返回示例：

```json
[
  {
    "ident": "LAMEN",
    "kind": "WAYPOINT",
    "region": "ZH",
    "name": null,
    "lat": 31.609999872744083,
    "lon": 124.00000020861626,
    "source": "navigraph",
    "cycle": "2604"
  }
]
```

用途：

- 签派页 route token 辅助检查。
- 地图搜索定位。
- Debug 用户本机 navdata 是否可用。

### 15.4 解析航路字符串

```ts
const resolved = await invoke<NavdataResolvedRoute>('navdata_resolve_route', {
  route: 'ZSPD LAM82D LAMEN/N0495F330 A593 SADLI Y590 BEDAR Y591 FUE Y23 KASTE Y81 RUTAS RUTASG RJAA',
});
```

返回结构：

```ts
type NavdataResolvedRoute = {
  ok: boolean;
  source: 'navigraph' | 'msfs_stock' | 'third_party' | 'none';
  cycle?: string | null;
  points: Array<{
    ident: string;
    kind: string;
    lat: number;
    lon: number;
  }>;
  segments: Array<{
    kind: 'DCT' | 'AIRWAY' | string;
    name?: string | null;
    from: string;
    to: string;
    points: Array<{ ident: string; kind: string; lat: number; lon: number }>;
  }>;
  warnings: Array<{
    code: string;
    token?: string | null;
    message: string;
  }>;
};
```

前端地图推荐使用：

- `resolved.segments` 画分段线。
- `AIRWAY` 段可以用更亮的航路样式。
- `DCT` 段可以用虚线或弱化样式。
- `warnings` 只作为提示，不应阻断地图渲染。
- 如果 `resolved.ok === false`，fallback 到起飞机场和落地机场 direct line。

已兼容的 route token：

- `DCT` / `DIRECT`
- `FIX AIRWAY FIX`
- `AIRWAY FIX`，前一个 fix 来自上一段解析结果
- `LAMEN/N0495F330` 这类速度/高度修饰 token，实际按 `LAMEN` 查询

暂不支持：

- SID / STAR / Approach，例如 `LAM82D`、`RUTASG`
- 跑道 transition
- 航路限制高度 / 速度

### 15.5 Airway 调试

设置页或开发调试可以调用：

```ts
const debug = await invoke<NavdataAirwayDebugResult>('navdata_debug_airway', {
  airway: 'W131',
  fixes: ['NXD', 'AKDIM'],
});
```

返回：

```ts
type NavdataAirwayDebugResult = {
  name: string;
  edgeCount: number;
  relatedEdges: Array<{ from: string; to: string }>;
};
```

判断方式：

- `edgeCount = 0`：本地 navdata 没有解析到该 airway，或用户未重建索引。
- `edgeCount > 0` 但 `relatedEdges = []`：该 airway 存在，但不连接这些 fixes，可能是航路文本和当前 AIRAC 不一致。
- `relatedEdges` 有 `from/to`：该段边存在，resolver 理论上应能连通。

### 15.6 何时需要 Rebuild Index

需要重建：

- 用户首次安装客户端。
- Settings 显示 `available = false`。
- 用户更新了 Navigraph AIRAC。
- 用户更换 MSFS Packages / Community 路径。
- 本地 navdata schema 变更后。

不需要重建：

- 只是解析一条新航路。
- 只是前端页面刷新。
- 只是 resolver 逻辑升级且 SQLite 表结构没变。

### 15.7 前端降级策略

任何 navdata command 失败时，地图都不能白屏。

推荐降级：

```ts
try {
  const resolved = await invoke<NavdataResolvedRoute>('navdata_resolve_route', { route });
  if (resolved.ok) {
    drawResolvedRoute(resolved);
  } else {
    drawAirportDirectLine();
  }
} catch {
  drawAirportDirectLine();
}
```

UI 文案建议：

- `Local navdata unavailable. Showing direct route.`
- `Partial route resolved. Some procedures or airways are unavailable.`
- `SID/STAR procedure parsing is not supported yet.`

### 15.8 性能注意

- `navdata_status` / `navdata_search_fix` 是轻量调用。
- `navdata_resolve_route` 通常较快，但不要在地图拖动时频繁调用；同一 route string 应做前端缓存。
- `navdata_rebuild_index` 是重 IO / CPU 操作，已经放到后台 blocking worker，但仍建议只在 Settings 中由用户主动触发。
- 未来如需完全无感，可以把 rebuild 改为 `jobId + progress event + cancel` 模式。
