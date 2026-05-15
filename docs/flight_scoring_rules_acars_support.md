# Flight Scoring Rules and ACARS Support

本文档记录 Phoenix ACARS 航班质量评分规则 v0.1，以及当前 ACARS 监测点对各项规则的支持情况。

目标：

- 正常、规范、无明显超限的飞行得到 100 分。
- 分数基于 ACARS 记录的数据、事件和轨迹自动计算。
- 出现超限、违规或不符合运行规范的操作时，根据严重程度扣分。
- 最低分为 20 分。
- 评分结果应可被大模型根据结构化规则和结构化 ACARS 数据稳定计算。

## 1. 总体评分模型

基础分为 100 分。

```text
score = max(20, 100 - total_deductions)
```

数据不足时，不应臆测扣分。评分输出需要标记缺失字段或低置信度判断。

建议等级：

| 分数 | 等级 | 含义 |
| ---: | --- | --- |
| 95-100 | S | 优秀飞行 |
| 85-94 | A | 良好飞行 |
| 70-84 | B | 有轻微问题 |
| 55-69 | C | 存在明显违规或操纵问题 |
| 40-54 | D | 严重超限或运行质量较差 |
| 20-39 | E | 高风险飞行 |

## 2. 严重程度与扣分

| 严重程度 | 说明 | 单项扣分 |
| --- | --- | ---: |
| minor | 短时间、轻微偏差、风险较低 | 1-3 |
| moderate | 明显偏差，但仍可控 | 4-8 |
| major | 严重超限或明显影响运行安全 | 9-18 |
| critical | 高风险事件，例如跑道外着陆、未放起落架、严重失速 | 19-50 |

建议类别上限：

| 类别 | 上限 |
| --- | ---: |
| 地面运行 | 25 |
| 起飞 | 30 |
| 飞行包线 | 40 |
| 航路/高度/速度规范 | 25 |
| 进近 | 35 |
| 着陆 | 50 |
| 舒适性 | 15 |

## 3. 当前 ACARS 数据能力

当前后端通过 SimConnect 采样并保存的主要数据：

- `AircraftData` 实时数据：经纬度、高度、无线电高度、IAS、地速、航向、垂直速度、on ground、bank、pitch、燃油、襟翼、发动机 N1、灯光、起落架、扰流板、反推、sim rate、G force、slew mode。
- `PositionReport` 航迹点：时间、阶段、经纬度、高度、IAS、地速、垂直速度、航向、燃油、on ground。
- `FlightEvent` 事件：阶段变化、发动机启动/关车、离地、接地、弹跳、落地完成、最终进近 callout、复飞、暂停、崩溃、灯光、起落架、襟翼、扰流板、反推、sim rate 变化、中途加油等。
- 500 ft RA 以下会记录 `landing_telemetry`，用于更准确估算接地率和落地状态。

当前明显缺口：

- `PositionReport` 没有保存 bank、pitch、radio altitude、G force、gear、flaps、sim rate 等完整状态。
- 未记录 stall warning、overspeed warning、flap speed exceeded、gear speed damage 等直接超限信号。
- 未记录 `ON ANY RUNWAY`、`SURFACE TYPE`，跑道内起降和冲出跑道需要额外判断。
- 进近稳定性目前主要依赖固定高度 callout 和 500 ft 以下落地遥测，缺少 1000/1500 ft 以下连续进近遥测。
- 航路偏离、指定跑道、跑道外接地、Vref 合理性等需要导航数据、机场跑道几何或机型性能规则辅助。

## 4. 评分规则与支持情况

支持状态：

- 已支持：当前 ACARS 日志基本可以直接评分。
- 部分支持：当前有部分数据，但精度或上下文不足，评分需要保守处理。
- 需新增：当前 ACARS 没有足够日志，需要新增采样字段或事件。
- 需外部数据：SimConnect 数据之外，还需要机场、航路、机型或签派数据辅助。

### 4.1 地面运行

| 规则 | 判定标准 | 扣分 | 当前支持 | SimConnect 可行性 | 备注 |
| --- | --- | ---: | --- | --- | --- |
| 滑行超速 | 地面速度 > 30 kt | 3-8 | 已支持 | 已采样 `GROUND VELOCITY`、`SIM ON GROUND` | 10 秒航迹间隔可能漏掉短时峰值，建议增加摘要 max taxi GS |
| 严重滑行超速 | 地面速度 > 40 kt | 10-15 | 已支持 | 已采样 | 建议生成专门 `TAXI_OVERSPEED` 事件 |
| 未在跑道起飞 | 起飞点不在跑道附近 | 15-25 | 部分支持 | 可新增 `ON ANY RUNWAY` | 严谨判断需要跑道几何 |
| 未在跑道着陆 | 接地点偏离跑道 | 20-35 | 部分支持 | 可新增 `ON ANY RUNWAY` | 已有 touchdown 坐标，但缺跑道判定 |
| 地面冲出/偏离跑道 | 高速离开跑道或落地后偏离 | 10-25 | 需新增 | 可新增 `ON ANY RUNWAY`、`SURFACE TYPE` | 需要落地滑跑阶段连续状态 |

### 4.2 起飞

| 规则 | 判定标准 | 扣分 | 当前支持 | SimConnect 可行性 | 备注 |
| --- | --- | ---: | --- | --- | --- |
| 抬轮过猛 | 起飞后 pitch 过大，例如 > 20 deg | 5-10 | 部分支持 | 已采样 pitch | Liftoff payload 当前没有 pitch，需补到事件或起飞段遥测 |
| 起飞后下沉/二次接地 | 离地后短时间重新接地或明显下沉 | 8-15 | 部分支持 | 已采样 RA、VS、on ground | 目前可能表现为 Touchdown/Bounce，但需要专门事件 |
| 起飞失速 | 起飞阶段 stall warning | 10-25 | 需新增 | 可新增 `STALL WARNING` | 推荐记录 stall 持续时间 |

### 4.3 飞行包线

| 规则 | 判定标准 | 扣分 | 当前支持 | SimConnect 可行性 | 备注 |
| --- | --- | ---: | --- | --- | --- |
| 超速 | IAS 超过限制 5-15 kt，持续 5 秒以上 | 3-6 | 部分支持 | 可新增 `OVERSPEED WARNING`、VMO/MMO | 当前只有 IAS，缺限制速度 |
| 严重超速 | IAS 超限 15-30 kt 或持续 30 秒以上 | 8-15 | 部分支持 | 可新增 | 建议记录 overspeed seconds 和 max excess |
| 极严重超速 | IAS 超限 30 kt 以上 | 20 | 部分支持 | 可新增 | 同上 |
| 失速 | stall warning 或明显低速失速状态 | 10-20 | 需新增 | 可新增 `STALL WARNING` | 也可加入 AoA/alpha 做辅助 |
| 过载 | G > 2.5 或 G < -0.5 | 8-20 | 部分支持 | 已采样 `G FORCE` | 当前完整保存不足，建议记录 max/min G 和超限事件 |
| 坡度过大 | 正常航线飞行中 bank > 35 deg | 3-8 | 部分支持 | 已采样 bank | position_reports 未保存 bank，需补摘要或事件 |
| 极端坡度 | bank > 60 deg | 15-25 | 部分支持 | 已采样 bank | 同上 |
| 俯仰异常 | 起降外 pitch > 20 deg 或 < -10 deg | 5-15 | 部分支持 | 已采样 pitch | position_reports 未保存 pitch，需补摘要或事件 |

### 4.4 爬升、巡航、下降

| 规则 | 判定标准 | 扣分 | 当前支持 | SimConnect 可行性 | 备注 |
| --- | --- | ---: | --- | --- | --- |
| 10000 ft 以下超 250 kt | IAS > 250 kt，容差 10 kt，持续 10 秒以上 | 3-10 | 已支持 | 已采样 IAS/高度 | 可基于 position_reports 判断，建议增加连续秒数摘要 |
| 10000 ft 以下未打开着陆灯、Strobe light | 高度层 < FL100, 任一时间点 Strobe/Landing Light OFF | 5 | 已支持 | 已支持 LANDING LIGHT、STROBE LIGHT 检测 |
| 垂直速度过大 | 非起降阶段绝对值 > 4000 fpm | 5-12 | 已支持 | 已采样 VS | 可基于 position_reports 判断 |

### 4.5 进近

| 规则 | 判定标准 | 扣分 | 当前支持 | SimConnect 可行性 | 备注 |
| --- | --- | ---: | --- | --- | --- |
| 不稳定进近 | 1000 ft AGL 以下速度、高度、下降率明显不稳定 | 8-18 | 部分支持 | 可通过连续 RA/VS/IAS/bank/pitch 判断 | 当前有 callout 和 500 ft 以下 telemetry，建议记录 1500 ft 以下连续进近遥测 |
| 低空大下降率 | 500 ft AGL 以下 VS < -1000 fpm | 8-20 | 已支持 | 已采样 | landing_telemetry 可判定 |
| 低空大坡度 | 500 ft AGL 以下 bank > 30 deg | 8-18 | 已支持 | 已采样 | landing_telemetry 可判定 |
| 进近速度过快 | 接地前 IAS > 160kts | 5-15 | 已支持 | 已采样 | 根据GS超速比例扣分 |
| 未放起落架 | 着陆时 gear 未放下 | 30-50 | 已支持 | 已采样 gear | Touchdown payload 已包含 `gear_down` |
| 襟翼构型异常 | 着陆构型明显不合理 | 5-20 | 部分支持 | 已采样 flaps | 缺机型/航司 SOP，当前只能粗略判断 flaps 0/非 0 |

### 4.6 着陆

| 规则 | 判定标准 | 扣分 | 当前支持 | SimConnect 可行性 | 备注 |
| --- | --- | ---: | --- | --- | --- |
| 优秀接地 | touchdown rate -100 到 -300 fpm | 0 | 已支持 | 已采样 VS/landing telemetry | 当前已有 landing rate estimate |
| 偏重接地 | -300 到 -500 fpm | 2-6 | 已支持 | 已采样 | 同上 |
| 重着陆 | -500 到 -900 fpm | 8-18 | 已支持 | 已采样 | 同上 |
| 严重重着陆 | 小于 -900 fpm | 20-35 | 已支持 | 已采样 | 同上 |
| 过轻着陆 | 0 到 -100 fpm | 2-6 | 已支持 | 已采样 | 同上 |
| 接地速度过大 | touchdown speed 明显偏高 | 5-15 | 部分支持 | 已采样 IAS/GS | Vref 仅读取插件机的数值，如果读不到，不做该项的日志记录 |
| 接地姿态异常 | touchdown pitch/roll 异常 | 5-20 | 已支持 | 已采样 pitch/bank | Touchdown payload 已包含 |
| 跑道外接地 | 接地点不在跑道区域 | 25-40 | 部分支持 | 可新增 `ON ANY RUNWAY` | 严谨判断需要跑道 polygon |
| 低速未收反推 | 着陆滑跑中 GS < 30 kt 时反推仍未关闭 | 3-8 | 已支持 | 已采样反推百分比和地速 | 推荐生成 `REVERSE_NOT_STOWED_LOW_SPEED` 事件 |

### 4.7 异常操作

| 规则 | 判定标准 | 扣分 | 当前支持 | SimConnect 可行性 | 备注 |
| --- | --- | ---: | --- | --- | --- |
| 加速/瞬移 | 飞行中 sim rate、slew | 3-30 | 已支持 | 已采样/订阅事件 | 当前已有 SimRateChange、SlewMode |
| 空中加油/燃油异常增加 | 空中 fuel 增加 | 10-25 | 已支持 | 已采样 fuel | 当前已有 MidAirRefueling 事件 |

## 5. 推荐新增 SimConnect 监测点

第一优先级：

| SimVar / 事件 | 用途 |
| --- | --- |
| `STALL WARNING` | 失速、低速进近、起飞失速 |
| `OVERSPEED WARNING` | 全程超速直接判定 |
| `FLAP SPEED EXCEEDED` | 襟翼超速 |
| `FLAPS CURRENT SPEED LIMITATION` | 当前襟翼速度限制 |
| `GEAR DAMAGE BY SPEED` | 起落架超速/损坏 |
| `REFERENCE SPEED MAX IAS` | 机型最大 IAS 辅助判断 |
| `MACH MAX OPERATE` | 高空 MMO 辅助判断 |
| `ON ANY RUNWAY` | 跑道内起飞、着陆、滑跑 |
| `SURFACE TYPE` | 草地/水面/跑道/滑行道等地表判断 |
| `SURFACE INFO VALID` | surface 信息有效性 |
| `MAX G FORCE` / `MIN G FORCE` | 全程过载摘要 |

第二优先级：

| SimVar | 用途 |
| --- | --- |
| `AIRSPEED MACH` | MMO 超限 |
| `AIRSPEED TRUE` | 高空速度辅助 |
| `INCIDENCE ALPHA` 或等价 AoA 变量 | 失速边界辅助 |
| `AILERON POSITION` | 操纵粗暴 |
| `ELEVATOR POSITION` | 操纵粗暴 |
| `RUDDER POSITION` | 操纵粗暴 |
| `ROTATION VELOCITY BODY X/Y/Z` | 姿态变化率 |
| `ACCELERATION BODY X/Y/Z` | 乘坐舒适性 |
| `AUTOPILOT MASTER` | 可选，用于解释操纵/航路偏差 |

## 6. 推荐扩展 ACARS 日志结构

### 6.1 扩展 PositionReport

建议新增字段：

```text
radio_altitude
bank_angle
pitch_angle
g_force
flaps_index
gear_down
sim_rate
on_any_runway
surface_type
stall_warning
overspeed_warning
```

这样大模型可以根据全程轨迹判断超限，而不是只依赖事件和落地遥测。

### 6.2 新增评分摘要 FlightScoringSummary

建议在航班结束时生成一份结构化摘要，供大模型评分：

```json
{
  "max_ias_kts": 318,
  "max_mach": 0.79,
  "below_10000_max_ias_kts": 268,
  "taxi_max_ground_speed_kts": 34,
  "max_bank_degrees": 42,
  "max_pitch_degrees": 18,
  "max_g": 2.1,
  "min_g": 0.7,
  "max_descent_rate_fpm": -4200,
  "stall_warning_seconds": 0,
  "overspeed_warning_seconds": 12,
  "flap_overspeed_seconds": 0,
  "gear_overspeed_seconds": 0,
  "takeoff_on_runway": true,
  "landing_on_runway": true,
  "touchdown_rate_fpm": -520,
  "touchdown_g": 1.42,
  "touchdown_ias_kts": 142,
  "touchdown_flaps_index": 5,
  "touchdown_gear_down": true,
  "approach_unstable": false,
  "runway_excursion": false
}
```

### 6.3 新增超限事件

建议新增事件类型：

```text
TAXI_OVERSPEED
OVERSPEED
STALL_WARNING
G_FORCE_EXCEEDED
BANK_ANGLE_EXCEEDED
PITCH_ANGLE_EXCEEDED
FLAP_OVERSPEED
GEAR_OVERSPEED
TAKEOFF_OUTSIDE_RUNWAY
LANDING_OUTSIDE_RUNWAY
RUNWAY_EXCURSION
UNSTABLE_APPROACH
TAKEOFF_RECONTACT
```

当前 `EventKind` 已预留 `ExcessiveBankAngle` 和 `ExcessivePitchAngle`，但 tracker 里还没有实际生成这些事件。

## 7. 大模型评分输入建议

评分输入应包含：

```json
{
  "flight": {
    "flight_number": "CCA1234",
    "aircraft_type": "B738",
    "departure_icao": "ZBAA",
    "arrival_icao": "ZSSS",
    "planned_route": "...",
    "planned_cruise_altitude_ft": 35000
  },
  "summary": {},
  "events": [],
  "position_reports": [],
  "landing_telemetry": []
}
```

优先让大模型读取 `summary` 和 `events`；只有需要复核时再读取完整 `position_reports` 和 `landing_telemetry`。

## 8. 大模型评分输出建议

```json
{
  "score": 86,
  "grade": "A",
  "summary": "整体飞行质量良好，但下降阶段存在10000英尺以下超速，着陆略重。",
  "deductions": [
    {
      "category": "speed",
      "phase": "descent",
      "reason": "10000英尺以下速度达到268 kt，超过250 kt限制并持续35秒。",
      "severity": "moderate",
      "points": 7
    }
  ],
  "data_quality": {
    "missing_fields": [],
    "confidence": "high"
  }
}
```

## 9. 实施建议

第一阶段建议先实现“规则评分可用版”：

1. 新增关键 SimConnect 字段：stall、overspeed、flap overspeed、gear speed、on runway、surface、max/min G。
2. 扩展 `PositionReport`，保存 pitch、bank、RA、G、gear、flaps、sim rate。
3. 在后端生成评分摘要，不让大模型直接扫描全部原始点。
4. 新增超限事件，让评分有明确证据。
5. 大模型只负责按规则解释和合成最终分数，基础指标由 ACARS 先算好。

第二阶段再引入机场跑道几何、航路偏离、Vref/机型限制表、进近程序偏差等高级判断。
