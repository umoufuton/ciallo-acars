# CialloACARS：X-Plane 11 / 12 ACARS 监测技术方案

版本：v1.0（设计稿）  
日期：2026-09-06  
依据：当前工作区代码与 X-Plane 官方 SDK / DataRef 文档；尚未进行 X-Plane 实机验证。本文只提出方案，不代表功能已经实现。

## 1. 技术决策

建议采用 **Rust X-Plane 采集插件 + 本机通信 + Rust 统一事件引擎**。保留 MSFS 的 SimConnect 接入，将两种模拟器的数据转换成一致的内部遥测，再交给现有 `FlightTracker`、`PhaseDetector` 判定事件。

交付两个组件：

1. CialloACARS 桌面客户端：继续使用 Tauri + Rust，新增 X-Plane 数据源、数据质量控制和机型映射。
2. CialloBridge 插件：Rust `cdylib`，通过 XPLM 的 C ABI 读取模拟器数据，编译为 `.xpl`。仅负责采集与传输；事件判定、航班记录和上传留在客户端。

“事件定义不变”的约束具体为：现有 **56 个 `EventKind`、`EventPayload` 字段与序列化名称、11 个 `FlightPhase`、事件撤回/更新结构保持兼容**；不增加 `XPlaneTouchdown` 等平行事件，不为 X-Plane 单独复制一套评分规则。允许调整内部输入、有效性校验和测量来源，使相同规则能够接收不同模拟器的数据。

需要区分“事件协议全部保留”和“任何机型都能准确产生全部事件”。后者取决于机型提供的数据。无法取得可靠输入时，保留事件类型并标记监测能力不足，不以假值补齐，也不把缺失事件理解为该项合格。

一期按现有桌面项目优先支持 Windows x64；建议验收基线为 X-Plane 11.55 和选定的 X-Plane 12 稳定版本。协议和核心库保留跨平台能力，macOS / Linux 客户端及插件发行属于后续独立工作。

## 2. 当前代码评估

| 现有位置 | 已有能力 | 需要的调整 |
|---|---|---|
| `src-tauri/src/models/aircraft_data.rs` | 模拟器遥测公共结构 | 保留对外兼容结构，增加内部字段质量和来源上下文 |
| `src-tauri/src/models/flight_event.rs` | 56 类事件、载荷、撤回、着陆测量来源 | 冻结协议；使用已有 `LandingRateEstimate.source` 表示新测量来源 |
| `src-tauri/src/models/flight_phase.rs` | 11 个飞行阶段 | 复用 |
| `src-tauri/src/flight/tracker.rs` | 大部分事件、着陆记录、复飞撤回、轨迹 | 解除触地速度和暂停标志对 SimConnect 的局部依赖；按字段有效性启用规则 |
| `src-tauri/src/flight/phase_detector.rs` | 阶段状态机 | 复用，增加可注入时钟和数据中断处理 |
| `src-tauri/src/simconnect/poller.rs` | 连接、变量读取、采样切换、事件广播、备降判定 | 将通用处理、备降判定和广播迁入公共运行器 |
| `src-tauri/src/lib.rs` | 连接命令、开始/结束航班 | 从 SimConnect 专用命令扩展到通用模拟器连接 |
| `src/stores/simconnect.ts` | 前端连接、遥测监听、自动重连 | 改为通用模拟器状态；区分连接心跳与遥测新鲜度 |
| `src/features/pireps/lib/vamsysPayload.ts` | 航班环境和事件上传映射 | 核对 X-Plane 名称、来源字符串与后端校验；防止未监测项被当成合格 |

代码中有几项对本方案有直接影响的事实：

- `AircraftData.altitude` 注释为 MSL，但 SimConnect 实际读取 `INDICATED ALTITUDE`，即按气压设置修正的座舱指示高度。X-Plane 必须对齐这个实际口径。
- `gear_down` 当前读取 `GEAR HANDLE POSITION`，事件描述也是“selected down/up”。不能在 X-Plane 中静默改为“全部起落架放下锁定”。实际伸出位置可作为内部补充信息。
- 着陆率目前只接收 `touchdown_normal_velocity_fps`，缺失时输出待更新状态；没有通用的历史垂直速度估算后备路径。`source` 也明确写成 SimConnect 来源。
- 暂停和坠毁通过 SimConnect 系统事件单独输入；普通 `AircraftData` 不足以覆盖全部事件。
- 正常遥测请求为每秒一次；进近阶段无线电高度低于 500 ft 且未接地时切到 `SIM_FRAME`。100 ms 的消息轮询间隔不等于 10 Hz 的模拟器采样率。前端高频数据约按 200 ms 节流。
- `FlightTracker` 使用 `Utc::now()`，阶段检测还使用 `Instant`。直接批量回放缓存帧会改变持续时间判定，必须先抽象时钟。
- 当前扰流板数据请求使用 `Percent Over 100`，而事件描述及 `> 1.0` 阈值按百分数使用，存在需要实录核验的单位疑点。迁移前建立契约测试；如需修正现有 MSFS 行为，单独记录和验收。

## 3. 接入方式比较

| 方式 | XP11 / XP12 覆盖 | 优点 | 局限 | 决策 |
|---|---|---|---|---|
| 内置 UDP / RREF | 两代均有 UDP 接口，详细协议以随模拟器提供的规范核验 | 无需安装自研插件，验证基本遥测较快 | 数据类型、快照一致性、时序、丢包和机型能力发现需要额外解决；不能假设订阅频率等于实际采样频率 | 可用于早期探测工具，不作为正式着陆监测的唯一通道 |
| 内置 REST / WebSocket | 官方从 XP12.1.1 开始提供 | 标准协议、无自研插件部署 | 不覆盖 XP11 和早期 XP12；仍需解决机型语义及着陆采样验证 | 后续可选适配器 |
| 自研 XPLM 插件 | 可按兼容 API 基线覆盖 XP11 / XP12 | 有类型的数据访问、双精度坐标、同一回调采集、机型扩展、可控时序 | 需要安装插件，并承担进程内代码稳定性和版本维护 | **推荐正式方案** |

Web API 版本边界来自 [X-Plane local Web API](https://developer.x-plane.com/article/x-plane-web-api/)。UDP 的协议材料由官方答复指向安装目录中的 `Sending Data to X-Plane` 规范，实施前应保存目标版本文档，不依赖网上示例推断包结构。[官方 UDP 文档指引](https://questions.x-plane.com/6880/where-can-find-the-complete-protocol-specification-dataref?show=6885)

插件采用所需的最小 XPLM API 集合。官方说明 API 2.1 可运行于 XP10 及以后，API 3.0 的最低版本是 XP11.10；因此如需兼容 XP11.00，应使用 2.1 基线及相应打包布局。建议一期使用兼容基线、实际认证 XP11.55；不得静态依赖 XP12 专属符号。DataRef 仍需逐项按运行时版本探测，API 兼容不等于所有字段都存在。[插件构建与安装](https://developer.x-plane.com/article/building-and-installing-plugins/)

## 4. 整体架构

```mermaid
flowchart LR
    MSFS[MSFS 2020 / 2024] --> SC[SimConnect Rust 适配器]
    XP[X-Plane 11 / 12] --> PL[XPLM Rust 采集插件]
    PL --> IPC[本机 TCP 通道]
    IPC --> XA[X-Plane Rust 适配器]
    XA --> MAP[机型映射与单位转换]
    SC --> FRAME[标准遥测帧与系统状态]
    MAP --> FRAME
    FRAME --> GATE[能力与时序检查]
    GATE --> CORE[FlightTracker / PhaseDetector]
    CORE --> EVT[现有 FlightEvent / FlightEventUpdate]
    EVT --> UI[React 日志与飞行页面]
    EVT --> SAVE[航班持久化与 PIREP]
    FRAME --> DIAG[遥测证据与诊断]
```

建议新增以下职责边界，先在现有 Rust 项目内完成拆分，无需一开始重构整个仓库：

```text
src-tauri/src/simulator/
    mod.rs                 # SimulatorKind、通用连接命令
    frame.rs               # 内部标准帧、质量、采样时钟
    runtime.rs             # 单一活动数据源、事件广播、持久化衔接
    capabilities.rs        # 字段与事件能力、就绪检查
    xplane/
        transport.rs       # 握手、帧解析、心跳、恢复
        normalize.rs       # 单位、符号和标准字段转换
        profiles.rs        # 机型及版本映射
        landing.rs         # X-Plane 着陆测量来源
src-tauri/src/flight/
    clock.rs               # 实时与回放共用的可注入时钟
    diversion.rs           # 从 SimConnect poller 抽出的备降检测
    tracker.rs             # 共用事件引擎
    phase_detector.rs      # 共用阶段检测
xplane-bridge/
    Cargo.toml             # 独立 cdylib，无 Tauri 依赖
    src/ffi.rs             # 经审查的 XPLM C ABI 边界
    src/datarefs.rs         # 类型校验、句柄缓存、能力发现
    src/sampling.rs        # 快照采集、有界缓冲
    src/transport.rs        # 后台本机传输
```

协议 DTO 可以抽成小型共享 Rust crate。客户端保持 Tokio；插件使用轻量线程和有界队列即可。可使用审计后的 Rust XPLM 封装，或针对所需 API 生成最小 FFI，依赖版本在 PoC 后锁定，不把第三方 Rust crate 的更新速度作为兼容性前提。

## 5. 内部数据契约与连接协议

### 5.1 标准帧

在 `AircraftData` 外增加内部 `TelemetryFrame`。现有前端与 PIREP 载荷保持兼容，不把 X-Plane 原始字段直接传入事件引擎。

```text
TelemetryFrame
  simulator_kind / instance_id / session_id / sequence
  aircraft_generation / profile_id / profile_version
  captured_utc_ms / source_monotonic_ns / sim_time_seconds
  received_monotonic_ns
  aircraft_data                  # 已归一化数据
  field_quality                  # 每字段：valid / unavailable / stale / invalid
  field_source                   # native / profile / derived
  system_state                   # pause、replay、loading、crashed 等
  landing_observation            # 可选：本次接地序号、测量来源、值、可信度
```

区分三层状态：传输已连接、模拟器仍在响应、当前飞机数据可用于监测。`0`、`false`、`None` 不能承担“有效”和“不可用”两种相反意义。规则入口需要按依赖字段检查有效性：例如 Beacon 缺失只暂停依赖 Beacon 的判定；经纬度、速度或地空状态失效则暂停阶段推进及运动推导。

仅增加适配器外层检查不足以支持部分字段缺失：现有 tracker 内部规则也必须接收有效性上下文。不能把未知襟翼传成 0 后照常运行 `LandingFlapsAbnormal`，也不能在恢复时将未知灯光假值与新帧比较，生成伪切换事件。

### 5.2 本机传输

首版选用 **TCP loopback + 长度前缀 JSON**。插件后台线程连接客户端监听端口，目标只绑定 `127.0.0.1`。端口可配置，冲突时明确提示，不扫描或接入不相关服务。JSON 易于记录与排错；每秒几十个快照的实际开销先测量，再决定是否改 MessagePack。

协议至少包含 `Hello`、`Welcome`、`Capabilities`、`TelemetryBatch`、`Heartbeat`、`Gap`、`Ack`、`Goodbye`。握手交换协议主/次版本、插件版本、模拟器版本、机型标识和会话标识；不兼容的主版本拒绝接入，兼容的次版本忽略未知可选字段。连接使用安装时配对的随机令牌；该机制防止误连接，不宣称可以抵御同机用户伪造遥测。

帧长度建议上限 256 KiB，并限制批次条数、字符串长度、数组长度及非有限浮点数。一个批次可以携带多帧，但每帧保留自己的采样时间和序号，不把批次到达时刻当成所有帧的采样时刻。

建议心跳 1 Hz，连续 3 秒无有效心跳转为可疑，5 秒转为断连。是否暂停由明确的模拟器状态决定；数据不动不能当作暂停。网络线程的存活心跳必须同时携带最近一次主线程采集时间，避免网络线程仍活着掩盖模拟器主线程卡死。

TCP 保证连接内的字节顺序，但不能代替应用层恢复：用 `(session_id, sequence)` 去重，Ack 确认已接收的连续序号。设置短期、有字节上限的帧缓冲；溢出或无法续传时发送 Gap，重建边沿基线，清除需要连续观测的候选计时，不跨缺口推断燃油增加、弹跳或位移。若缺口覆盖接地，必须标记着陆证据不足。

同一航班只绑定一个模拟器实例及机型代次。连接恢复不得自动切到另一款模拟器或另一架飞机。飞机重载、回放退出、位置跳变后重新验证就绪状态；更换实例或机型时暂停监测并要求重新建立航班关联。

## 6. X-Plane 插件采集设计

插件导出 `XPluginStart`、`XPluginStop`、`XPluginEnable`、`XPluginDisable`、`XPluginReceiveMessage`。启用阶段初始化资源并解析基础 DataRef；对第三方飞机的数据延迟发现，机型加载后重新探测和发布能力变化。

XPLM 调用只能在模拟器允许的回调线程进行；后台线程只做序列化、通信、缓存和文件操作。读取第三方 DataRef 可能调用另一个插件的代码，同样不能搬到后台线程。[XPLM 线程约束](https://developer.x-plane.com/2019/02/the-plugin-sdk-is-not-even-remotely-thread-safe/)

采用飞行模型计算后的回调读取关键动力学量；回调内只做已初始化的数据读取、轻量转换和非阻塞入队。资源创建、机型配置加载、网络等待和目录扫描不放在该回调。所有 DataRef 都需经过名称查找、类型匹配、数组长度校验后缓存；失效的插件 DataRef 可能返回零，因此还需机型代次、提供者状态和动态有效性检查。[XPLMProcessing](https://developer.x-plane.com/sdk/XPLMProcessing/)、[XPLMDataAccess](https://developer.x-plane.com/sdk/XPLMDataAccess/)

采样分三层设计：

| 层次 | 建议策略 | 用途 |
|---|---|---|
| 插件原始采集 | 普通阶段目标 10 Hz；起降及低空关键窗口每 flight loop 采集；元数据按需更新 | 留存真实原始变化和着陆证据 |
| 事件引擎输入 | 首次接入先复现现有正常 1 Hz、进近 500 ft 以下逐帧策略 | 避免迁移同时改变依赖相邻样本的规则行为 |
| 前端刷新 | 最多约 5 Hz；事件及时发送 | 控制 Tauri 消息和渲染开销 |

独立保留低于 1,500 ft 的着陆原始帧窗口，并在接地后继续保留 30 秒；不能首次接地就立刻停掉高频证据，否则可能漏掉弹跳。原始帧窗口与现有 1,500 条 `landing_telemetry` 缓冲分开管理：例如按时间和 8 MiB 双重上限存储原始证据，导出曲线时抽样并保留接地点及极值。将高频接地边沿用于公共状态机的进一步改进另行回归验收。

上述频率是目标，不是保证。XPLM 的 flight-loop 回调不是物理子步接口；一帧内部多次物理积分对插件不可见。低 FPS、加载和卡顿会降低有效采样密度，必须记录实际帧间隔，不能用插值伪造“真实 100 Hz”。[Flight-loop 时序与限制](https://developer.x-plane.com/sdk/XPLMProcessing/)

稳定性要求：FFI 边界不允许 Rust panic 向宿主传播；可捕获错误后停用采集并记录原因。回调无阻塞锁和无限队列。停用时先注销回调，再停止并回收工作线程，禁止卸载后线程继续执行插件代码。内存安全错误或 `panic=abort` 不能靠 `catch_unwind` 隔离，插件测试和最小化 unsafe 仍是必要条件。

## 7. 关键字段映射

下表已依据官方在线 DataRef 目录核对名称、类型或版本说明；**它是标准机型映射基线，仍需用目标 XP11/XP12 安装目录的 `DataRefs.txt` 和实机值验证**。第三方机型可能绕过标准系统，查到字段不代表该字段反映真实座舱状态。[官方 DataRef 目录](https://developer.x-plane.com/datarefs/)、[目录数据文件](https://developer.x-plane.com/wp-content/plugins/datarefs-app/datarefs.json)

| Ciallo 字段 | X-Plane 标准来源 | 转换与注意事项 |
|---|---|---|
| latitude / longitude | `sim/flightmodel/position/latitude`、`longitude` | `double`，角度；保持 f64 |
| altitude | `sim/cockpit2/gauges/indicators/altitude_ft_pilot` | ft，按机长气压设置修正；几何高度另存内部证据 |
| radio_altitude | `sim/cockpit2/gauges/indicators/radio_altimeter_height_ft_pilot` | ft；检查设备失效、断电和机型实现，几何 AGL 不能无标识替代 |
| indicated_airspeed | `sim/cockpit2/gauges/indicators/airspeed_kts_pilot` | kt，与机长仪表语义对齐 |
| mach | `sim/cockpit2/gauges/indicators/mach_pilot` | 自 XP11.20 提供；更早版本可评估 `sim/flightmodel/misc/machno`，记录口径差异 |
| ground_speed | `sim/flightmodel/position/groundspeed` | m/s × 1.943844492 → kt |
| heading | `sim/flightmodel/position/psi` | 真航向；归一化到 [0, 360)，不能使用航迹角 hpath |
| vertical_speed | `sim/flightmodel/position/vh_ind_fpm` | fpm；单独保留 `local_vy` 原始速度用于着陆估算 |
| pitch_angle / bank_angle | `sim/flightmodel/position/theta`、`phi` | 用抬头、左右转弯实测确认符号；不要复制 SimConnect 的俯仰取反 |
| on_ground | `sim/flightmodel/failures/onground_any` | 总体接地状态；轮胎压缩等只作辅助校验，不能把任意接地改成全部轮接地 |
| fuel_on_board | `sim/flightmodel/weight/m_fuel_total` | kg × 2.204622622 → lb |
| engine_count / engine_n1 | `sim/aircraft/engine/acf_num_engines`、`sim/flightmodel/engine/ENGN_N1_` | N1 为百分数；标准数组可能超过现有 4 槽，正式支持范围限定最多 4 台，不能静默截断后声称完整支持 |
| engines_running | 当前按有效 N1 > 10% 统计 | 保持现有引擎事件语义；`ENGN_running` 可辅助诊断，不能伪造活塞发动机 N1 |
| landing_lights | `sim/cockpit2/switches/landing_lights_switch` | 多灯开关数组按经验证的规则聚合；`landing_lights_on` 只影响第一盏灯，不宜当成全部灯 |
| strobe_lights / beacon_lights | `sim/cockpit2/switches/strobe_lights_on`、`beacon_on` | 布尔；复杂机型按 profile 覆盖 |
| gear_down | `sim/cockpit2/controls/gear_handle_down` | 对齐现有手柄语义；放下锁定信息另存内部字段 |
| flaps_index | XP11：`sim/cockpit2/controls/flap_ratio`；XP12：`flap_handle_request_ratio` | XP12 新字段自 12.0 提供；通过机型挡位表映射整数 index；禁止统一假设 0–4 挡 |
| spoilers_armed | `sim/cockpit2/controls/speedbrake_ratio` | 官方标准值 -0.5 表示 armed；使用容差及机型覆盖 |
| spoilers position | 手柄 `sim/cockpit2/controls/speedbrake_ratio`；实际表面 `sim/flightmodel2/controls/speedbrake_ratio` | 标准表面为 0–1 比例；统一契约后转换。无独立左右值时，不能把同一个总量伪装成两侧独立实测 |
| reverse_nozzle_percent | `sim/flightmodel2/engines/thrust_reverser_deploy_ratio` | 部署行程 0–1 → 0–100%；与 MSFS 字段物理含义的等效性需要机型验证，不能用负油门代替 |
| g_force | `sim/flightmodel/forces/g_nrml` | 实测地面与平飞约 1 G，并校验轴向；不要拿加速度差分直接当载荷因数 |
| max_g_force / min_g_force | 当前航班有效帧聚合 | 记录为派生；核对现有 MSFS 最大最小值的统计区间，避免混用整段模拟器会话与当前航班 |
| stall_warning | `sim/cockpit2/annunciators/stall_warning` | 标准布尔警告，复杂机型可能有自定义来源 |
| sim_rate | `sim/time/sim_speed` | 使用用户请求的倍率，暂停由单独状态处理；`sim_speed_actual` 仅作诊断，低 FPS 不应产生用户改倍率事件 |
| pause | `sim/time/paused` | 转换为通用暂停状态 |
| crash | `sim/flightmodel2/misc/has_crashed` | 官方自 XP11.32 提供；更早版本无可信来源时标为不支持；模拟器程序退出不等于飞机坠毁 |
| replay | `sim/operation/prefs/replay_mode` | 内部运行状态，用于屏蔽重复采集，不能直接转换成 SlewMode |
| is_slew_active | 没有在本方案中确认通用等价来源 | `override_planepath[0]` 只是位置更新被接管，也可能来自合法飞机插件；不能直接当作弊/移动模式 |
| reference speed limits | 机型 profile 优先；标准 `acf_Vne`、`acf_Mmo` 等作经过验证的来源 | Vne / Vno / Vmo 不可混同；`acf_Vfe` 只描述全襟翼限制，不能当作所有挡位的 Vfe；Vle 字段单位需实机核验 |
| touchdown_normal_velocity_fps | 无已确认的通用等价 DataRef | 保持 None；采用独立的 landing_observation，不伪造为 SimConnect 原生触地速度 |
| on_any_runway / surface_type | 地景机场与跑道几何派生 | 见第 9 节；不同模拟器的表面枚举不能直接复用数字 |

换算常量统一放在 Rust 归一化模块：m→ft 为 3.280839895；m/s→ft/min 为 196.850393701。所有派生值记录原值、转换来源和 profile 版本，便于核对阈值附近的误差。

## 8. 着陆与系统事件的专门处理

### 8.1 着陆率

现有 SimConnect 提供的是上次触地的法向速度；X-Plane 通用实时垂直速度不是它的完全等价物。必须把“本次接地已识别”和“本次着陆率测量已就绪”分开。

建议新增内部 `LandingObservation`，携带 contact sequence、测量时刻、来源、样本数、有效性和不确定性。MSFS 适配器继续使用其原生触地值及现有延迟更新流程；X-Plane 则按以下优先级产生测量：

1. 经过认证的机型提供可靠的本次触地测量时，使用机型来源，并核对单位、符号及接地序号。
2. 通用方案：在第一次地空转换前保存原始垂直速度；从接地前约 100–200 ms 的有效帧做稳健局部估算，并保留最近空中帧。拒绝使用接地后已经归零的座舱 V/S 作为冲击速度。
3. 无有效窗口、存在回放/重置、采样间隔过大时，记录接地事实，着陆率保持未确认，停止相应质量判定。

通用估算可使用 `local_vy × 196.850393701`，但这是局部坐标的竖直速度；坡度跑道、机身转动及起落架接触点运动都会使它不同于接触法向速度。更精确的法向估算涉及接触点速度和地面法线，应作为后续可验证算法，不能在 v1 中宣称与 MSFS 误差为零。

复用已有 `LandingRateEstimate`：通用来源可命名 `xplane_precontact_vertical_velocity`，`touchdown_normal_velocity_fps=None`，`sample_count` 为实际使用帧数，`observed_vertical_speed_fpm` 为选定来源的观测值。消费者需允许新来源字符串。接地值尚未就绪时保留 pending 语义，前端不能把占位 0 显示为真实 0 fpm，更不能触发 `TooLightLanding`。

着陆测量就绪后仍使用当前 -500 / -900 fpm 硬着陆边界和 -100 fpm 过轻边界，更新原事件 ID，复用 `FlightEventUpdate`；不重复新增 Touchdown。弹跳必须关联独立 contact sequence，避免后一次接地覆盖第一次着陆率。若估算误差足以跨越阈值，该项暂不自动评分，并在监测质量中说明原因。

这需要调整当前“触地值必须相对上次改变才算就绪”的判定：两次真实触地可能恰好有相同速度，不能仅以数值差识别新测量。对于 MSFS 沿用已验证的刷新路径；X-Plane 用接地序号和测量时间关联。

### 8.2 暂停、倍率和时钟

内部使用通用 Pause 状态，SimConnect 的 Pause EX1 位掩码只在自己的适配器解析。外部仍输出 `Pause` / `Unpause`，沿用目前飞行前不记录、短于 5 秒不记录、恢复后成对生成的行为。

区分采样单调时钟、模拟器飞行时间和 UTC 日志时间。第一阶段保持现有持续时间规则的实时时间口径，不在 X-Plane 中自动改成按 sim rate 加速计时。源单调时间转换为客户端统一时间轴，记录握手偏差；读取缓存或录制回放时按原始时间推进可注入时钟。

暂停不等于连接中断，也不等于倍率变为 0。暂停期间继续报告状态与最后有效采样时间，暂停物理变化判定；恢复后只在连续性可信时续接。飞行时间回退、加载航班或回放切换作为数据代次/连续性变化处理，不能通过重置时间掩盖缺口。

### 8.3 Slew 与 Crash

`Crash` 使用经版本验证的 crashed 状态做边沿输入，复用 `handle_crash`。插件/程序崩溃只产生连接诊断。

`SlewMode` 保留，但 v1 通用 profile 在没有可信等价信号时声明 unavailable。位置突变可以导致连续性失效和暂停监测，不能仅凭突变给出 SlewMode 事件。特定机型或工具有可验证状态时，通过 profile 映射到现有事件。

## 9. 机场、跑道与机型覆盖

### 9.1 跑道判定

现有 `RunwayExcursion` 依赖 `surface_info_valid`、`on_any_runway`、接地后阶段和大于 35 kt 地速。X-Plane 侧建议解析 **实际启用地景**中的 `apt.dat`，建立跑道端点、宽度和表面类型索引，再计算飞机是否在跑道区域。

需要覆盖 XP11 的 apt.dat 1100、XP12 的 1200 及实际遇到的兼容记录，按 `scenery_packs.ini` 的启用状态和优先级解决重复机场；不能直接拿 MSFS BGL 索引或航图阈值点代替正在加载的 X-Plane 跑道。官方格式定义了机场和跑道记录，地景优先级则由模拟器的加载规则决定。[apt.dat 1100 规范](https://developer.x-plane.com/wp-content/uploads/2019/04/XP-APT-1100-Spec_revised_04-11-2019.pdf)、[apt.dat 1200 规范](https://developer.x-plane.com/article/airport-data-apt-dat-12-00-file-format-specification/)、[地景优先级](https://www.x-plane.com/kb/prioritization-scenery-packs/)

以跑道物理端点和宽度构造区域，正确处理 displaced threshold；加入与坐标精度匹配的边界容差，避免边界抖动。未知机场、地景未完成索引或坐标不连续时设为无效。表面类型显式转换到当前载荷使用的枚举口径；未确认值不伪造为柏油。若只能判断跑道区域、不能确认飞机当前表面，先限制相关能力，不把 `surface_info_valid=true` 泛化为所有表面信息都已确认。

复用当前备降判定的距离与目标机场规则，把机场查询改为可选数据源。X-Plane 的本地机场索引服务于跑道判定和备降查找，不自动扩展为完整导航数据库导入工程。

### 9.2 机型 profile

profile 用声明式配置管理，字段包括匹配条件、模拟器/机型版本、DataRef 名称与类型、数组范围、单位、布尔规则、襟翼挡位、限制速度、有效条件及实测状态。配置不允许任意脚本，也不包含 XPLM 写操作。

查找顺序为：精确机型及版本映射 → 经认证的机型系列 → 标准通用映射。优先精确标识和可用数据特征，避免仅凭 ICAO 相同就误套另一开发商的机模。插件根据 profile 采集允许的字段，客户端完成归一化与事件判定。

第一轮选择两代模拟器中的标准喷气机验证通路，再按用户机队选择复杂插件机。最多四发动机、N1 有实际意义的固定翼喷气机作为正式范围；活塞机、直升机、无襟翼飞机需要检查当前阶段和发动机规则的适用性，不能为通过现有规则编造 N1 或襟翼挡位。

profile 覆盖优先级：高度/速度/接地 → 发动机 → 灯光/襟翼/起落架 → 扰流板/反推 → Vfe/Vle/Vmo/Mmo → 特殊系统。每个 profile 都带回归录制和能力矩阵，不以“能连接”作为“完整支持”的标准。

## 10. 全部事件的接入覆盖矩阵

状态为设计目标：A = 标准输入经验证后复用；B = 需要机型、地景或测量专项验证；C = 通用方案暂缺可信等价来源；D = 客户端自身产生。它们均不表示已完成实机认证。

| 现有 EventKind | 类别 | X-Plane 输入及处理 |
|---|---|---|
| `PhaseChange` | A | 标准遥测进入同一 PhaseDetector |
| `EngineStart` | B | 有效 N1 跨越当前阈值 |
| `EngineShutdown` | B | 有效 N1 回落；失联不得解释为关车 |
| `ExcessiveBankAngle` | A | 归一化横滚 |
| `ExcessivePitchAngle` | A | 归一化俯仰 |
| `TaxiOverspeed` | A | 当前阶段、GS、持续时间及起飞滑跑抑制规则 |
| `LowAltitudeSpeedExceeded` | A | 指示高度、IAS 和当前持续时间规则 |
| `LightsBelow10000` | B | 标准/机型灯光；保留代码当前 9,000 ft 触发门槛 |
| `VerticalSpeedExceeded` | A | V/S 与阶段 |
| `Overspeed` | B | 验证的 IAS / Mach 限制；缺失原生警告不妨碍独立限制分支，但必须标明来源 |
| `StallWarning` | B | 标准或自定义失速警告 |
| `GForceExceeded` | A | 法向 G，检查最大最小值统计区间 |
| `FlapOverspeed` | B | 每挡 Vfe；禁止用全襟翼 Vfe 覆盖所有挡位 |
| `GearOverspeed` | B | 当前手柄语义和经验证的限制；缺失损伤信号时只开放有完整依据的分支 |
| `RunwayExcursion` | B | 有效地景跑道/表面映射 |
| `TakeoffRecontact` | A | 起飞后接地边沿，保留当前窗口 |
| `UnstableApproach` | B | RA、速度、姿态、构型及历史窗口；按子条件依赖屏蔽未知项 |
| `LowAltitudeHighDescentRate` | A | RA + V/S |
| `LowAltitudeHighBankAngle` | A | RA + bank |
| `ApproachHighSpeed` | A | 当前 IAS / GS / RA 规则 |
| `LandingGearNotDown` | B | 保留现有手柄语义，不升级为锁定状态规则 |
| `LandingFlapsAbnormal` | B | 映射的挡位；保持当前规则，不自行改成机型推荐着陆挡位检查 |
| `HardLanding` | B | 经验证着陆测量就绪后使用原阈值 |
| `TooLightLanding` | B | 同上；未知/占位 0 不触发 |
| `TouchdownAttitudeAbnormal` | A | 接地帧姿态 |
| `Touchdown` | B | 接地事实 + 独立测量就绪状态 + 遥测窗口 |
| `Liftoff` | A | on_ground 下降沿与现有判定 |
| `Bounce` | B | 独立接地序号和现有 10 秒窗口 |
| `Landed` | A | 同一落地滑跑完成规则、燃油与距离 |
| `FinalApproach` | A | 相同 RA 呼叫高度序列 |
| `GoAround` | A | 相同阶段恢复规则；复用不稳定进近撤回 |
| `Diverted` | B | 抽取公共判定，使用 X-Plane 机场索引 |
| `SlewMode` | C | 只有经验证的专门信号才能启用 |
| `MidAirRefueling` | A | lb 燃油变化；保持当前相邻样本增加 >50 lb 的口径 |
| `Pause` | A | 明确 paused 状态，复用 5 秒过滤及飞行前排除 |
| `Unpause` | A | 明确恢复状态与同一时钟口径 |
| `SimRateChange` | A | 请求倍率；不把 FPS 降速或暂停当改倍率 |
| `Crash` | B | XP11.32+ 标准 crashed 状态及边沿 |
| `PushbackBeaconLight` | B | 复用当前 PushingBack 与 10 秒延迟；不新增 BetterPushback 依赖 |
| `LandingLightsOn` | B | 经过验证的多灯聚合/机型状态 |
| `LandingLightsOff` | B | 同上 |
| `StrobeOn` | B | 标准或机型状态 |
| `StrobeOff` | B | 同上 |
| `BeaconOn` | B | 标准或机型状态 |
| `BeaconOff` | B | 同上 |
| `GearDown` | A | 起落架手柄下降选择 |
| `GearUp` | A | 起落架手柄上升选择 |
| `FlapsChanged` | B | 真实挡位映射，避免连续比例生成大量事件 |
| `SpoilersArmed` | B | 标准 armed 值或机型状态 |
| `SpoilersDisarmed` | B | 同上 |
| `SpoilersDeployed` | B | 百分比口径及实际表面信息验证 |
| `SpoilersRetracted` | B | 同上 |
| `ReverseDeployed` | B | 各发动机反推部署比例 |
| `ReverseStowed` | B | 同上 |
| `ReverseNotStowedLowSpeed` | B | 原反推阈值及 30 kt 低速条件 |
| `PlannedCruiseAltitudeChanged` | D | 继续由客户端命令产生 |

## 11. 前端、存储和安装

新增 `SimulatorKind::{Msfs, XPlane}` 及通用连接命令 `connect_simulator`、`disconnect_simulator`、`get_simulator_status`，迁移前端 store 到通用命名；过渡阶段保留原命令作为 MSFS 包装器。`aircraft-data`、`flight-event`、`flight-event-update` 继续作为兼容业务通道。连接状态通道可以新增模拟器类型、实例、插件版本和能力摘要。

UI 提供模拟器选择、检测到的实例、插件安装状态、连接状态和“完整监测/部分监测/暂不可监测”。自动连接在多个模拟器同时运行时使用明确选择或上次选择，不抢占进行中的航班。监测能力详情可以显示“该机型暂不支持自动识别移动模式”等具体限制。

`SimEnvironment` 已有 simulator、version、aircraft_type、aircraft_title、addon 等字段，可直接记录 XP11/XP12。新增 profile 版本、能力缺失、Gap 和测量可信度存入独立诊断/监测质量记录，不改写现有 56 类事件载荷。

如果服务端会把“无违规事件”作为该项合格，发布正式评分功能前必须打通独立的监测质量元数据或后端评分资格标识。若后端尚不支持，此类部分监测航班先作为测试/记录用途，不宣传跨模拟器公平评分。事件结构不变与增加独立质量元数据并不冲突。

插件可按兼容布局部署到 `X-Plane/Resources/plugins/CialloBridge/64/win.xpl`，附带版本、校验值及配置。客户端检测用户指定的安装目录并安装/升级自己的插件目录；运行中的插件升级延迟到模拟器退出。只更新 CialloBridge 文件，保留可回滚版本，不修改飞机文件或其他插件。发布时验证 XP11/XP12 安装、启停、更新、回滚和卸载。

## 12. 测试与验收

### 12.1 代码与协议回归

- 为现有 MSFS 采样保存基线，抽取公共运行器后比较事件种类、顺序、载荷、阶段、撤回及航班汇总。UUID 与实际 UTC 使用固定测试依赖或比较时归一化。
- 对同一份标准帧，用两个适配器产生等价输入后比较事件输出；这证明规则复用，不代表两种模拟器物理引擎会给出相同轨迹。
- 对 56 个 EventKind 建立覆盖表，测试事件结构和序列化兼容；运行现有 tracker / phase_detector 测试及前端构建。
- 原始 X-Plane 录制 → 转换 → 可注入时钟 → 事件回放，验证批量缓存不会把十秒压缩成一瞬间。
- 协议测试覆盖分包/粘包、无效长度、NaN、重复序号、重连、Gap、版本不兼容、机型重载及未知字段。
- 所有单位和符号测试必须有明确物理输入：抬头 10°、GS 100 m/s、燃油 1,000 kg、标准和非标准 QNH、实际襟翼挡位及多灯状态。

### 12.2 实机矩阵

| 维度 | 必测场景 |
|---|---|
| 模拟器 | XP11.55；选定 XP12 稳定版本；如承诺更早版本，逐个补充验证 |
| 机型 | 两代标准喷气机；至少一个实际计划支持的复杂插件机；不匹配 profile 的机型 |
| 飞行 | 冷舱→推离→滑行→起飞→巡航→下降→进近→着陆→滑入 |
| 着陆 | 正常、重着陆、过轻、弹跳、复飞、起飞后重新接地、坡度跑道 |
| 系统 | 暂停 <5 s / ≥5 s、1x/2x/4x、回放、地图移动、加载存档、重载飞机 |
| 数据质量 | 插件禁用、断连、IPC 阻塞、缓冲溢出、缺失 DataRef、机型插件延迟加载 |
| 场景与性能 | 低 FPS 与卡顿；多跑道机场；自定义地景覆盖；边界滑跑 |
| 兼容 | MSFS 2020/2024 原有连接、事件、着陆率更新、撤回和 PIREP |

### 12.3 建议验收指标

以下是项目目标，须在 PoC 后按实测调整，不是 SDK 保证：

- 原 MSFS 有效录制经过重构后，事件和撤回结果一致；对已知单位问题的修复单独批准基线变化。
- 已认证机型中，事件门控所需字段均有明确来源；缺失字段不得触发伪违规或伪恢复。
- 正常运行中主线程采集开销目标 P95 <0.5 ms/回调，关键窗口遥测端到端延迟目标 P95 <200 ms；记录测试硬件、FPS 和机型。
- 关键窗口目标相邻有效采样间隔 ≤50 ms；不满足时自动降低该次着陆测量可信度，仍可记录能确认的事实。
- 着陆率估算以独立验证依据、机型原生触地测量（若存在）及受控测试交叉核验，目标误差可先设为 ≤50 fpm 或 10% 中较大者；没有可靠参考值则不得宣布达标。
- 误差区间跨越当前着陆质量阈值时，不自动给出确定评分；不通过修改阈值掩盖测量差异。
- 连续完成至少 10 个覆盖起降和异常状态的测试航段，无插件导致的崩溃、无限内存增长、重复 Touchdown 或断连伪燃油增加。

## 13. 实施阶段与工作量

估算前提：一名熟悉现有项目的 Rust 开发者，可持续使用 XP11/XP12 实机，另有机型测试支持。第三方飞机授权、文档缺失及服务端改造排期不在估算保证内。

| 阶段 | 工作 | 建议投入 | 出口 |
|---|---|---|---|
| P0：技术验证 | XP11/XP12 插件最小加载、字段清单、类型探测、着陆原始录制 | 3–5 人日 | 明确版本基线、单位契约、着陆测量可行性及缺失项 |
| P1：公共接入层 | 抽取 runtime、通用状态、时钟、MSFS 适配器回归 | 4–6 人日 | MSFS 行为基线通过，X-Plane 接口可接入 |
| P2：标准机型监测 | IPC、基础字段、系统状态、阶段与日志、安装流程 | 5–7 人日 | XP11/XP12 标准机型完成全航段基础监测 |
| P3：着陆与能力闭环 | 着陆测量、Gap 恢复、质量门控、profile、跑道索引 | 7–10 人日 | 明确每项可用性，具备可审核的着陆证据 |
| P4：验证与发布 | 双模拟器回归、复杂机型首批适配、打包、说明及回滚 | 5–8 人日 | 发布有明确机型及事件覆盖范围的测试版 |

总计约 **24–36 人日，即单开发者约 5–8 周**。P2 可先发布内部测试版；“全部机型全部事件可评分”不属于这个工期承诺。每新增一个复杂机型应单独评估 profile、数据质量与回归成本。

首个里程碑应当是：**用同一套 Rust 事件引擎完成 XP11/XP12 标准喷气机的一次完整航班，产出原有事件格式和可解释的着陆测量，同时确保 MSFS 回归通过。** 随后按机队逐步提升事件覆盖率。

## 14. 开工前需要落实的边界

1. 版本与机队：是否正式以 XP11.55 为 XP11 基线，以及首批需要认证的插件机清单。
2. 产品方式：接受随客户端安装一个只读采集插件；本方案以此为正式路线。
3. 评分口径：接收“事件协议不变，但无可靠输入时该项未监测”的机制；服务端可识别监测质量。
4. 着陆可信度：PoC 验证通用估算是否满足阈值用途；若不满足，先提供事实记录和已认证机型测量，不虚报全覆盖。

这些是实施计划的范围条件，不妨碍先开展只读数据采集 PoC。实际开工时按确认的范围形成任务清单。
