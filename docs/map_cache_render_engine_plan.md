# 地图瓦片缓存与高性能图形引擎建设方案

## 背景

当前客户端地图已经接入 MapTiler 底图、机场地面图层、VATSIM 管制扇区和席位等信息。下一步地图会继续接入更高密度的 VATSIM 飞机、计划航路、ACARS 实时航迹和更多静态航空数据。继续把高频、高数量的元素交给 Leaflet DOM/Canvas 图层会遇到明显瓶颈：

- 同屏几千架飞机和几千个航迹点时，缩放和移动已经出现卡顿风险。
- 未来目标是同屏十万架飞机和 10 条长途实时航迹仍能保持平滑交互。
- 地图瓦片现在主要在移动过程中按需加载，用户会看到空白瓦片或迟滞加载。
- 机场、扇区、飞机、航迹、计划航路等图层需要统一相机同步，避免缩放时错位。

本方案把后续迭代拆成两条主线：

1. 自研高性能地图图形引擎，用 WebGL2 承担大规模动态图层渲染。
2. 本地地图瓦片缓存服务，用 Tauri 后端异步缓存和代理瓦片请求。

## 总体目标

- 交互目标：地图拖动和缩放过程中，高数量图层不产生明显延迟、漂移、错位。
- 渲染目标：同屏 100000 架飞机和 10 条长途实时航迹仍可流畅缩放和移动。
- 数据完整性：飞机和航迹点不因为性能原因被省略。标签可以单独做显示策略，但图形对象本身必须完整绘制。
- 加载体验：常用区域、上次视野、航路走廊和重点机场周边瓦片尽量从本地命中。
- 合规性：对 MapTiler 或其他瓦片源，只缓存用户合理使用范围和授权范围内的数据，不做无限制批量抓取。

## 一、自研地图图形引擎方案

### 1. 渲染边界

底图仍由现有地图 SDK 负责，例如 Leaflet/MapTiler。高密度业务图层由一个独立 WebGL2 Canvas 覆盖在底图之上：

- React 只负责 UI、开关、筛选、选择状态，不为每架飞机创建组件。
- Leaflet 不再承载大规模飞机 marker 和长 polyline。
- WebGL Canvas 与底图共享相机状态：中心点、缩放级别、容器尺寸、设备像素比。
- 每一帧只通过 uniform 更新相机矩阵，避免在缩放和拖动时 CPU 重新计算所有屏幕坐标。

### 2. 核心模块

建议新增前端内部包：

```text
src/features/maps/rendering/
  engine/
    MapRenderHost.ts
    MapCamera.ts
    WebMercator.ts
    WebGlProgram.ts
    RenderScheduler.ts
  layers/
    AircraftLayer.ts
    TrackLayer.ts
    PlannedRouteLayer.ts
    SectorLayer.ts
    AirportGroundLayer.ts
  workers/
    mapDataWorker.ts
  picking/
    ColorPicking.ts
    SpatialIndex.ts
```

职责划分：

- `MapRenderHost`：创建 Canvas、管理 WebGL 上下文、处理 resize、devicePixelRatio、图层生命周期。
- `MapCamera`：把地图 SDK 的相机状态转换为 WebGL uniform，统一 WebMercator 投影。
- `RenderScheduler`：用 `requestAnimationFrame` 合并相机变化和数据变化，只有 dirty 时渲染。
- `AircraftLayer`：负责大规模飞机实例化渲染。
- `TrackLayer`：负责实时航迹 polyline 渲染。
- `PlannedRouteLayer`：负责 VATSIM 计划航路和本地航路解析结果渲染。
- `SectorLayer`：后续可接管 VATSIM 扇区边界和 hover picking。
- `AirportGroundLayer`：后续可接管机场跑道、滑行道、停机位等静态几何。
- `mapDataWorker`：后台解析、归一化、投影和打包数据，主线程只接收 typed arrays。

### 3. 相机同步

地图漂移和缩放错位的根源通常是图层没有使用同一个相机时刻。后续 WebGL 图层必须遵循：

- 监听底图的 `move`、`zoom`、`zoomstart`、`zoomend`、`resize` 等事件。
- 不在每个事件里立即重绘，统一写入相机状态，再由下一帧 rAF 渲染。
- 数据点预先转换为 WebMercator world coordinate，渲染时只用当前 camera uniform 转屏幕坐标。
- 缩放动画期间使用地图 SDK 暴露的当前 animated zoom/center，而不是只使用 zoomend 后的稳定值。
- Canvas 尺寸和 CSS 尺寸分离，渲染尺寸始终乘以 devicePixelRatio。

### 4. 飞机渲染

100000 架飞机不能使用 DOM marker，也不能使用 Leaflet marker。推荐方案：

- 使用 WebGL2 instanced rendering。
- 每架飞机一条 instance 数据，包含 worldX、worldY、heading、状态 flags、颜色索引、尺寸索引。
- 所有飞机图标使用一个 atlas texture，按状态选择 UV。
- 每个样式桶尽量一次 draw call。普通、选中、告警、VATSIM、ACARS 可以拆成少量 draw call。
- 图标旋转在 vertex shader 中完成。
- callsign、航班号、标签另做 label layer。飞机图标本身不省略，标签可以按缩放、选择、高亮、碰撞策略单独控制。

推荐数据结构使用 SoA，而不是对象数组：

```ts
type AircraftRenderBuffer = {
  ids: Uint32Array;
  worldX: Float32Array;
  worldY: Float32Array;
  heading: Float32Array;
  altitude: Float32Array;
  speed: Float32Array;
  flags: Uint32Array;
  style: Uint16Array;
};
```

VATSIM/ACARS 数据进入 worker 后生成双缓冲 typed arrays，通过 transferable ArrayBuffer 交给主线程，避免大量对象分配和 GC。

### 5. 航迹渲染

实时航迹不能用 Leaflet polyline。推荐使用 GPU polyline：

- 航迹点完整保留，不做抽稀。
- 每个线段生成屏幕空间 quad，在 shader 或预处理阶段计算线宽。
- 支持像素固定线宽，缩放时线条宽度不随地图比例膨胀。
- 长航迹按 chunk 管理 GPU buffer，追加点时只更新尾部 chunk。
- 10 条长途航迹可以按航班拆成 10 个 buffer，也可以按全局 segment buffer 合批。
- 选择某条航迹时只更新 style buffer，不重建几何。

对于跨越 180 度经线的航迹，要在 worker 中拆段或做 world wrap 处理，避免线段横跨整个世界。

### 6. 计划航路渲染

VATSIM 飞机的 flight plan 通常包含 route 字段，可以绘制计划航路：

- 先从 VATSIM feed 获取 `flight_plan.route`。
- 用本地 navdata resolver 解析 waypoint、airway、SID/STAR 可用部分。
- 无法解析的段落用 great-circle fallback 连接，UI 上可标记为估算段。
- 计划航路按需绘制：默认只绘制选中飞机，或只绘制 hover/详情面板中的飞机。
- 计划航路使用与实时航迹同一套 line renderer。

不做 Volanta 那种历史航迹回溯，除非后续我们自己建设后端历史数据服务。

### 7. Hover 和点击

高密度对象不能用 DOM hover。推荐两种 picking 方案并存：

- 飞机 picking：使用离屏 framebuffer color picking。每架飞机写入唯一颜色 ID，鼠标移动时读取 1 个像素。
- 航迹和扇区 picking：使用 worker 内空间索引做粗筛，再主线程精确距离判断。

这样可以保持 hover 信息、点击详情、选中高亮，同时避免给每个对象绑定 DOM 事件。

### 8. 渲染调度

主线程渲染策略：

- 相机变化 dirty：下一帧只更新 camera uniform 并重绘。
- 数据变化 dirty：上传变更 buffer 后重绘。
- 鼠标 hover dirty：只更新 hover/selection uniform 或小型 style buffer。
- 页面不可见时暂停动画，降低后台资源占用。

worker 策略：

- 解析 VATSIM feed、ACARS feed、本地航迹。
- 维护 id 到 buffer index 的映射。
- 做增量更新，避免每次全量重建。
- 做 viewport 粗筛只用于 picking 或标签策略，不用于省略飞机图形。

### 9. 首批落地范围

第一阶段不要一次性迁移所有地图图层。建议顺序：

1. 新建 WebGL overlay，先渲染 debug grid，验证拖动和缩放完全贴合底图。
2. 用 synthetic benchmark 渲染 100000 个飞机点，建立 FPS 和内存基线。
3. 把 VATSIM 飞机和 ACARS 飞机迁到 `AircraftLayer`。
4. 把 ACARS 实时航迹迁到 `TrackLayer`。
5. 把选中飞机的 VATSIM 计划航路迁到 `PlannedRouteLayer`。
6. 再考虑机场地面线、VATSIM 扇区等静态/半静态图层是否迁移到 WebGL。

### 10. 验收指标

- 100000 架 synthetic aircraft 同屏显示，拖动和滚轮缩放无明显卡顿。
- 10 条长途 synthetic tracks，每条至少 10000 个点，所有点参与绘制。
- 地图缩放动画中 WebGL 图层不漂移，不飞出视野，不在 zoomend 后才补位。
- 常规数据刷新期间无明显 GC 卡顿。
- React DevTools 中不出现每架飞机对应的组件或状态更新。

## 二、地图瓦片缓存方案

### 1. 重要约束

瓦片缓存必须先满足授权和服务条款：

- 不对 MapTiler 公共服务做无限制批量下载。
- 默认只缓存用户看过的瓦片，以及启动后小范围、低并发、可取消的预热瓦片。
- 如果要大规模离线包，应该使用正式授权的 PMTiles、MBTiles、自托管瓦片服务或商业离线许可。
- 缓存 key 中不要明文暴露 API key。需要对 URL 做规范化和 hash。

### 2. 总体架构

建议在 Tauri 后端新增 `TileCacheService`：

```text
src-tauri/src/map_cache/
  mod.rs
  provider.rs
  cache_store.rs
  http_client.rs
  tile_proxy.rs
  prewarm.rs
  metrics.rs
```

核心职责：

- 接收前端地图 SDK 的瓦片请求。
- 先查内存缓存，再查磁盘缓存。
- 缓存命中且新鲜时直接返回。
- 缓存过期但可用时先返回 stale tile，同时后台 revalidate。
- 未命中时请求上游瓦片源，保存响应和 metadata。
- 控制并发、限速、磁盘容量和淘汰策略。

### 3. 代理方式

优先考虑两种实现：

1. Tauri 自定义协议，例如 `map-cache://maptiler/raster/{z}/{x}/{y}`。
2. 本地 loopback HTTP 代理，例如 `http://127.0.0.1:{port}/tiles/maptiler/{z}/{x}/{y}`。

如果 MapTiler SDK、Leaflet 或 MapLibre 对自定义协议支持不稳定，优先使用 loopback HTTP 代理。它更接近普通 tile URL，CORS、图片解码、vector tile 加载和 glyph/sprite 加载更容易兼容。

前端只需要把 tile URL template 指向代理，不直接访问远程瓦片：

```text
https://api.maptiler.com/maps/{style}/{z}/{x}/{y}.png?key=...
```

变为：

```text
http://127.0.0.1:{port}/tiles/maptiler/{style}/{z}/{x}/{y}.png
```

真实上游 URL 由后端 provider registry 生成，API key 只在后端配置里使用。

### 4. 磁盘缓存

缓存目录放在 Tauri app data：

```text
{app_data}/map-cache/v1/
  objects/
  metadata.sqlite
```

metadata 建议使用 SQLite，字段包括：

- `cache_key`
- `provider`
- `resource_type`
- `z`
- `x`
- `y`
- `url_hash`
- `content_path`
- `content_type`
- `etag`
- `last_modified`
- `cache_control`
- `expires_at`
- `last_accessed_at`
- `created_at`
- `byte_size`
- `status_code`

瓦片文件可以按 hash 存储，也可以按 provider/type/z/x/y 分目录存储。hash 存储更容易处理同 URL 变体和 key 隐私，z/x/y 分目录更方便人工排查。

### 5. 缓存策略

请求流程：

1. 内存 LRU 命中，直接返回。
2. 磁盘命中且未过期，返回并刷新 `last_accessed_at`。
3. 磁盘命中但过期，立即返回 stale 内容，同时后台带 `ETag` / `If-Modified-Since` revalidate。
4. 未命中，进入请求队列。
5. 多个相同 tile 请求合并成一个上游请求。
6. 上游成功后写入对象文件和 metadata，再返回。
7. 上游失败且有 stale 内容，返回 stale。完全无内容时返回透明占位或错误。

淘汰策略：

- 默认容量上限建议 2GB 到 5GB，可在设置中调整。
- 按 `last_accessed_at` 做 LRU 淘汰。
- 对错误响应设置很短 TTL，避免失败请求风暴。
- 对 style JSON、sprite、glyph、vector tile、raster tile 分类型统计和淘汰。

### 6. 启动预热

启动客户端后后台异步预热，不阻塞 UI：

- 上次退出时的地图视野。
- 用户常用机场和基地机场周边。
- 当前签派航路走廊附近的低中 zoom 瓦片。
- 当前用户正在看的地图视野外一圈瓦片。
- 重点区域低 zoom 瓦片，避免刚打开地图时空白。

预热必须有边界：

- 低优先级任务，用户操作时让路。
- 并发 4 到 8，具体按网络情况动态调整。
- 每次启动最多预热固定数量或固定流量。
- 遵守 provider 的速率限制和授权范围。
- 用户切换网络、省电模式或关闭缓存时立即暂停。

### 7. 运行时预测加载

地图移动过程中可以做轻量预测：

- 当前 viewport 四周多预取一圈 tile。
- 缩放接近结束时预取目标 zoom 的当前 viewport。
- 飞行中根据飞机位置和航路方向预取前方区域。
- 不在用户快速滚轮缩放时狂刷所有中间 zoom，只保留最终稳定 zoom 和相邻一层。

### 8. Vector tile 和样式资源

如果底图使用 vector tiles，需要缓存的不只是 `{z}/{x}/{y}.pbf`：

- style JSON
- sprite JSON / PNG
- glyph PBF
- vector tile PBF
- terrain / hillshade / raster overlay，若后续使用

这些资源也进入同一套 metadata，只是 `resource_type` 不同。style 版本变化时，需要让 cache key 包含 style id/version，避免旧样式引用新资源或反过来。

### 9. 设置和可观测性

设置页建议增加：

- 地图缓存开关
- 最大缓存容量
- 当前缓存占用
- 清空缓存
- 允许启动预热
- 只在 Wi-Fi 或不限速网络预热
- 离线优先模式

内部指标：

- tile cache hit ratio
- stale hit ratio
- 上游请求数和失败数
- tile 平均等待时间
- 空白 tile 次数
- 缓存总大小
- 预热队列长度

这些指标可以先写日志，后续接入开发者面板。

### 10. 长期方向

如果需要真正离线和大范围快速加载，应该从公共在线瓦片缓存升级为可授权的离线包：

- PMTiles：单文件、HTTP range 友好，适合自托管和 CDN。
- MBTiles：成熟离线格式，适合本地包和导入。
- 自建 tile server：统一控制样式、数据更新和授权。

客户端 TileCacheService 可以在后期同时支持在线代理缓存和本地 PMTiles/MBTiles provider。

## 三、迭代计划

### Phase 0：准备与基线

- 建立本文档。
- 建新分支承载地图缓存和图形引擎迭代。
- 记录当前地图在高负载下的 FPS、CPU、内存、GC、tile wait。
- 准备 synthetic 数据：100000 架飞机、10 条长途航迹、不同 zoom/viewport 场景。

### Phase 1：WebGL Overlay 原型

- 新建 WebGL Canvas overlay。
- 实现 WebMercator camera uniform。
- 渲染 debug grid 和点阵，验证缩放拖动与底图完全同步。
- 加入 Playwright 或浏览器截图验证，重点看缩放中是否漂移。

### Phase 2：飞机图层

- 实现 `AircraftLayer` instanced rendering。
- 接入 synthetic 100000 飞机测试。
- 接入 VATSIM/ACARS 飞机数据。
- 加入 hover/click picking。

### Phase 3：航迹和计划航路

- 实现 GPU polyline。
- 迁移 ACARS 实时航迹。
- 支持选中 VATSIM 飞机的计划航路绘制。
- 处理跨经线、长距离和高点数场景。

### Phase 4：瓦片缓存 MVP

- 实现 Tauri `TileCacheService`。
- 实现本地代理 URL。
- 支持当前 MapTiler raster/vector tile 的运行时缓存。
- 支持内存 LRU、磁盘 LRU、request coalescing、stale-while-revalidate。

首版实现记录：

- Tauri loopback 代理和本地磁盘缓存已回退，当前客户端仍直接从在线瓦片源加载。
- Home 地图和 ACARS 地图的主动周边瓦片预加载已回退：多次拖拽/缩放后会造成 WebView 图片请求和解码压力堆积，出现白屏或崩溃风险。
- Leaflet `keepBuffer` 已收回到保守范围，并保留关闭 tile fade animation，优先保证地图交互稳定。
- 如果后续重新引入预加载，需要先加更严格的预算控制、idle 调度、请求去重、可观测指标和熔断策略。
- 暂未实现本地持久化缓存、容量 LRU、启动全局预热、请求合并和设置页控制；这些需要重新评估后再进入下一批增量。

### Phase 5：启动预热和设置页

- 保存上次 viewport 和常用机场区域。
- 启动后异步预热低中 zoom 瓦片。
- 设置页增加缓存容量、清理和预热开关。
- 加入基础 metrics。

### Phase 6：静态航空图层迁移

- 视性能瓶颈决定是否迁移 VATSIM 扇区、机场地面线、跑道和滑行道。
- 如果迁移，静态几何进入 worker 预处理，主线程只上传合批 buffer。

## 四、风险和注意事项

- MapTiler 授权：必须确认当前 key 和套餐是否允许本地缓存与预热。没有授权时只做合理的浏览缓存。
- WebView2 兼容性：WebGL2、OffscreenCanvas、custom protocol 对不同环境可能有差异，首版不要依赖过多实验能力。
- CPU 和 GPU 分工：拖动缩放时必须靠 shader 相机变换，不要每帧 CPU 投影 100000 个点。
- React 边界：高频数据不要进入全局 React state，避免整页 re-render。
- 内存压力：typed arrays 双缓冲和 GPU buffer 要有明确生命周期。
- 瓦片代理安全：本地代理只监听 loopback，不暴露任意 URL fetch，provider 白名单生成上游 URL。
- 用户磁盘：缓存上限、清理策略和可见设置必须清楚。

## 五、优先建议

优先从 WebGL Overlay 原型开始。只要相机同步和 100000 点 synthetic benchmark 站住，后续飞机、航迹、计划航路都能平滑迁入。瓦片缓存可以并行做后端 MVP，但不要一开始就大规模预热，先把运行时 cache hit 和 stale-while-revalidate 做扎实。
