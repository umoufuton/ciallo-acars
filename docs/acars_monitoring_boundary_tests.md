# ACARS Monitoring Boundary Test Plan

本文档用于把飞行评分相关的 ACARS 监测点拆成可回放、可断言的边界条件。测试原则是直接构造 `AircraftData` 帧喂给 `FlightTracker`，不依赖模拟器人工飞行。

## 通用边界

| 边界 | 需要覆盖 |
| --- | --- |
| 等于阈值 | 规则中使用 `>` 或 `<` 的点，等于阈值不应触发；使用 `>=` 或 `<=` 的点，等于阈值应触发 |
| 阈值内外极小差值 | 例如 `260.0` 与 `260.1` kt、`500.0` 与 `500.1` ft、`-1000.0` 与 `-1000.1` fpm |
| 连续时间 | 有持续时间要求的规则要测 `未达到持续时间`、`刚好达到持续时间`、`恢复后重新触发` |
| 去重 | 同一超限连续存在时只应记录一次，恢复正常后再次超限可再次记录 |
| 阶段过滤 | 起飞、巡航、下降、进近、着陆滑跑等阶段边界，避免在错误阶段误报 |
| 无效/缺省数据 | runway/surface、Vmo/Mmo、襟翼/起落架限速等数据缺失时不应误报 |

## 4.4 爬升、巡航、下降

| 监测点 | 边界条件 |
| --- | --- |
| 10000 ft 以下超 250 kt | `ALT = 10000` 不触发；`ALT < 10000` 才参与判断 |
| 10000 ft 以下超 250 kt | 当前按 10 kt 容差实现：`IAS = 260.0` 不触发，`IAS > 260.0` 触发 |
| 10000 ft 以下超 250 kt | `持续 9s` 不触发，`持续 10s` 触发 |
| 10000 ft 以下超 250 kt | 连续 30s 只触发一次；速度恢复到阈值内后再次超限可触发第二次 |
| 10000 ft 以下灯光 | `ALT = 10000` 不触发；`ALT < 10000` 且 landing/strobe 任一关闭触发 |
| 10000 ft 以下灯光 | landing light 关闭、strobe 关闭、两者同时关闭都应覆盖 |
| 垂直速度过大 | `VS = +4000/-4000` 不触发；`abs(VS) > 4000` 触发 |
| 垂直速度过大 | 仅在爬升/巡航/step climb/下降等空中包线阶段判断，避免起飞和着陆阶段误报 |

## 4.5 进近

| 监测点 | 边界条件 |
| --- | --- |
| 不稳定进近 | `RA = 1000` 参与判断；`RA > 1000` 不触发 |
| 不稳定进近 | 1000 ft 以下 gear 未放、flaps 为 0、stall/overspeed warning 任一出现应触发 |
| 不稳定进近 | 10s 窗口内 IAS 变化 `25.0 kt` 不触发，`>25.0 kt` 触发 |
| 不稳定进近 | 10s 窗口内大下降率连续 `5s` 触发，低于 5s 不触发 |
| 不稳定进近 | 10s 窗口内 bank/pitch 异常连续 `3s` 触发，低于 3s 不触发 |
| 不稳定进近 | 500 ft 以下 `VS < -1200` 或 `bank > 25` 作为更严格低空不稳定条件 |
| 低空大下降率 | `RA = 500` 参与判断，`RA > 500` 不触发；`VS = -1000` 不触发，`VS < -1000` 触发 |
| 低空大坡度 | `RA = 500` 参与判断，`RA > 500` 不触发；`bank = 30` 不触发，`abs(bank) > 30` 触发 |
| 进近速度过快 | `RA = 1000` 参与判断，`RA > 1000` 不触发；`IAS = 160` 不触发，`IAS > 160` 触发 |

## 4.6 着陆

| 监测点 | 边界条件 |
| --- | --- |
| 接地率 Excellent/Firm | `-300` 与 `-500` 是分类边界，事件只对扣分区间记录 |
| 重着陆 | `VS = -499.9` 不触发，`VS <= -500` 触发 hard landing |
| 严重重着陆 | `VS = -899.9` 为 hard，`VS <= -900` 为 severe hard |
| 接地过轻 | `VS = -100` 不触发，`-100 < VS <= 0` 触发 too light |
| 接地速度过快 | touchdown 时 `IAS = 160` 不触发，`IAS > 160` 触发 |
| 接地姿态异常 | `pitch = 15/-2`、`bank = 10` 不触发；超过边界触发 |
| 未放起落架 | touchdown 时 `gear_down = false` 触发，`true` 不触发 |
| 襟翼构型异常 | touchdown 时 `flaps_index = 0` 触发，`>=1` 不触发 |
| 跑道外接地 | surface 信息有效且 `on_any_runway = false` 触发；surface 信息无效不触发 |
| 低速未收反推 | touchdown 后 `GS = 30` 不触发，`GS < 30` 且反推仍部署触发 |
| 低速未收反推 | touchdown 前即使 GS < 30 且反推部署，也不应触发 |

## 4.7 异常操作

| 监测点 | 边界条件 |
| --- | --- |
| Slew | false -> true 触发启用事件，true -> false 触发关闭事件，状态不变不重复 |
| Sim rate | 与上一帧差值 `<= 0.01` 不触发，`> 0.01` 触发 |
| 空中加油 | 空中燃油增加 `<= 50 lb` 不触发，`> 50 lb` 触发 |
| Crash | crash handler 调用时必须记录 `CRASH` |

## 自动化覆盖矩阵

| 测试用例 | 覆盖事件 |
| --- | --- |
| `low_altitude_speed_uses_altitude_speed_and_duration_edges` | `LOW_ALTITUDE_SPEED_EXCEEDED` |
| `low_altitude_lights_and_vertical_speed_edges` | `LIGHTS_BELOW10000`, `VERTICAL_SPEED_EXCEEDED` |
| `taxi_and_airborne_envelope_monitoring_points_emit` | `TAXI_OVERSPEED`, `OVERSPEED`, `STALL_WARNING`, `G_FORCE_EXCEEDED`, `EXCESSIVE_BANK_ANGLE`, `EXCESSIVE_PITCH_ANGLE` |
| `configuration_overspeed_monitoring_points_emit` | `FLAP_OVERSPEED`, `GEAR_OVERSPEED` |
| `approach_low_altitude_descent_bank_and_speed_edges` | `LOW_ALTITUDE_HIGH_DESCENT_RATE`, `LOW_ALTITUDE_HIGH_BANK_ANGLE`, `APPROACH_HIGH_SPEED` |
| `unstable_approach_uses_ra_and_rolling_window_edges` | `UNSTABLE_APPROACH` |
| `touchdown_rate_boundaries_are_classified` | `HARD_LANDING`, `TOO_LIGHT_LANDING` |
| `touchdown_configuration_attitude_and_speed_edges` | `APPROACH_HIGH_SPEED`, `LANDING_GEAR_NOT_DOWN`, `LANDING_FLAPS_ABNORMAL`, `TOUCHDOWN_ATTITUDE_ABNORMAL` |
| `runway_takeoff_landing_and_recontact_monitoring_points_emit` | `TAKEOFF_OUTSIDE_RUNWAY`, `LIFTOFF`, `TAKEOFF_RECONTACT`, `LANDING_OUTSIDE_RUNWAY`, `RUNWAY_EXCURSION` |
| `reverse_low_speed_boundary_requires_touchdown_and_less_than_30_kts` | `REVERSE_NOT_STOWED_LOW_SPEED` |
| `abnormal_operation_boundaries_cover_slew_sim_rate_fuel_and_crash` | `SLEW_MODE`, `SIM_RATE_CHANGE`, `MID_AIR_REFUELING`, `CRASH` |
