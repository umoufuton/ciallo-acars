# Phoenix Professional Reputation Rules

本文档记录 Phoenix ACARS 专业声望体系 `Professional Reputation` 的产品规则 v0.1。

Professional Reputation 是用户当前飞行质量的滚动评级系统。它不记录终身累计投入，而是回答一个问题：

```text
这名飞行员最近一段样本内，是否仍然稳定、规范、可靠？
```

Professional Reputation 与 `Prestige` 共同构成双轨制：

| 体系 | 代表含义 | 是否下降 | 核心依据 |
| --- | --- | --- | --- |
| Prestige | 终身履历、投入、探索、参与 | 不下降 | 航段、活动、探索、有效小时 |
| Professional Reputation | 当前专业质量和稳定性 | 会下降 | 最近飞行评分和有效时长 |

Prestige 规则见 `docs/prestige_rules.md`。

## 1. 核心原则

- Professional Reputation 不是累计 XP。
- Professional Reputation 只由最近有效飞行样本计算。
- 飞行评分越高，声望越高。
- 有效飞行时长越长，该航班在样本中的权重越高，但单班权重有上限。
- 低分航班必须进入声望样本，不能简单忽略。
- 等级可以晋级，也可以降级。
- 降级需要保护期，避免一班异常直接导致身份崩塌。

## 2. 等级结构

| 等级 | 展示名 | 定位 |
| --- | --- | --- |
| R0 | Provisional | 样本不足，暂未形成正式评级 |
| R1 | Rated Pilot | 已具备基础稳定性 |
| R2 | Line Pilot | 常规航线飞行稳定 |
| R3 | Senior Line Pilot | 稳定性高于普通活跃用户 |
| R4 | Captain | 高质量、可靠的专业飞行员 |
| R5 | Senior Captain | 长期保持高分表现 |
| R6 | Training Captain | 接近教员级稳定性 |
| R7 | Fleet Captain | 最高专业声望，极高稳定性和样本量 |

公开资料卡展示建议：

```text
Prestige Granite III
R4 Captain · Stable
Reputation Score 89.4
```

## 3. 评级样本窗口

每次有效 PIREP 结算后，系统基于最近的可评分航班重新计算 Professional Reputation。

评级样本从最新航班向前取，直到触发以下任一上限：

| 上限 | 数值 |
| --- | ---: |
| 最大航班数 | 80 班 |
| 最大计分小时 | 160 小时 |

说明：

- 样本只包含已接受且生成飞行评分的航班。
- 拒绝、作弊、明显无效的航班不参与平均分，但可以触发人工复核或风控标记。
- 中止、返航、低质量但被接受的航班应参与样本。
- 单班最多按 8 小时计入评级小时，避免极少数超长途航班决定等级。

## 4. Reputation Score 计算

Professional Reputation 的核心值是 `Reputation Score`，范围为 0-100。

每个样本航班先计算计分小时：

```text
rating_hours = clamp(effective_block_minutes / 60, 0.33, 8.0)
```

再计算时长权重：

```text
duration_weight = clamp(sqrt(rating_hours), 0.70, 2.00)
```

最终声望分：

```text
reputation_score =
  sum(flight_score * duration_weight)
  /
  sum(duration_weight)
```

设计意图：

- 1 小时短途有足够权重，不会被忽略。
- 4-8 小时长途更有分量。
- 8 小时以上不继续放大权重。
- 低分航班会拉低滚动平均，形成真实降级压力。

## 5. 等级门槛

系统根据 `Reputation Score` 和当前样本量，计算用户可获得的最高等级。

| 等级 | 展示名 | Reputation Score | 样本要求 |
| --- | --- | ---: | --- |
| R0 | Provisional | - | 未达到 R1 样本要求 |
| R1 | Rated Pilot | 70.0+ | 5 班或 10 小时 |
| R2 | Line Pilot | 78.0+ | 10 班或 25 小时 |
| R3 | Senior Line Pilot | 84.0+ | 20 班或 40 小时 |
| R4 | Captain | 88.0+ | 30 班或 60 小时 |
| R5 | Senior Captain | 92.0+ | 40 班或 80 小时 |
| R6 | Training Captain | 95.0+ | 50 班或 110 小时 |
| R7 | Fleet Captain | 97.0+ | 60 班或 140 小时 |

样本要求中的“班数或小时”用于兼容短途和长途玩家：

- 高频短途玩家可以通过足够航班数形成可靠样本。
- 长途玩家可以通过足够有效时长形成可靠样本。
- 等级仍由评分决定，样本量只负责确认评级可信度。

## 6. 晋级规则

每次航班结算后，系统计算用户的候选等级：

```text
candidate_rank = highest rank where:
  reputation_score >= rank_score_threshold
  and sample_size_requirement is met
```

正常晋级还需要满足近期保护条件：

```text
latest_5_average_score >= candidate_rank_threshold - 2
```

说明：

- `latest_5_average_score` 为最近 5 个可评分航班的简单平均分。
- 如果样本不足 5 班，只允许晋级到 R1。
- 该条件用于避免用户依赖较早高分样本，在最近明显下滑时继续晋级。
- 普通结算中建议单次最多晋升 1 个等级。
- 历史数据迁移或首次全量重算时，可以直接分配到计算出的候选等级。

## 7. 降级规则

降级采用保护期，不因单次失误立刻掉级。

每个等级有降级线：

```text
demotion_line = current_rank_threshold - demotion_buffer
```

| 当前等级 | 降级缓冲 |
| --- | ---: |
| R1-R4 | 3.0 |
| R5-R7 | 2.0 |

每次结算后：

```text
if reputation_score < demotion_line:
  demotion_strikes += 1
else if reputation_score >= current_rank_threshold:
  demotion_strikes = 0
```

当 `demotion_strikes >= 3` 时，用户降 1 个等级，并清空降级计数。

说明：

- 普通结算中建议单次最多降 1 个等级。
- 如果系统检测到作弊、严重异常或大量无效航班，可以进入人工复核，不受普通降级保护限制。
- 降级不影响 Prestige，也不删除历史荣誉记录。

## 8. Standing 状态

等级旁建议展示当前状态，让用户理解自己正在上升、稳定还是有降级风险。

| 状态 | 条件 |
| --- | --- |
| Provisional | 样本不足，暂无正式等级 |
| Rising | 距离下一等级门槛小于 1.0 分，且样本量满足下一等级要求 |
| Stable | 高于当前等级门槛 |
| At Risk | 低于当前等级门槛，但尚未触发 Review |
| Review | 已累计 2 次降级风险 |
| Demoted | 本次结算发生降级 |

展示示例：

```text
R5 Senior Captain · At Risk
Reputation Score 90.6
Demotion Review 1 / 3
```

## 9. 飞后结算展示

飞后结算应让用户看清本次航班如何影响声望。

推荐展示字段：

```text
Professional Reputation
R4 Captain · Stable
Reputation Score 89.4 -> 90.1
Flight Score 94
Rating Weight x1.73
Sample 42 flights · 96.5h
Next Rank R5 Senior Captain at 92.0
```

如果出现降级风险：

```text
R5 Senior Captain · Review
Reputation Score 89.6
Below demotion line 90.0
Demotion Review 2 / 3
```

## 10. 与飞行评分的关系

Professional Reputation 依赖飞行评分，但不替代飞行评分。

飞行评分负责评价单次航班：

```text
这趟飞得怎么样？
```

Professional Reputation 负责评价最近表现：

```text
这个飞行员最近是否持续可靠？
```

单次低分不一定导致降级，但会进入滚动样本并影响后续声望。单次高分也不应让用户立刻获得高级声望，必须通过样本量和连续表现验证。

## 11. 实现建议

### 11.1 用户聚合字段

```text
professional_rank
professional_reputation_score
professional_standing
professional_sample_flights
professional_sample_minutes
professional_demote_strikes
professional_rank_updated_at
professional_last_calculated_pirep_id
```

### 11.2 航班计分字段

```text
pirep_id
flight_score
score_confidence
effective_block_minutes
reputation_included
reputation_excluded_reason
rating_hours
duration_weight
```

### 11.3 声望快照字段

建议每次结算保存快照，便于解释升降级和回溯问题：

```text
id
user_id
pirep_id
rank_before
rank_after
score_before
score_after
standing_before
standing_after
demote_strikes_before
demote_strikes_after
sample_flights
sample_minutes
created_at
```

## 12. 历史数据迁移

迁移历史 PIREP 时建议：

1. 只使用已接受且有可靠飞行评分的航班。
2. 从最新航班向前构造评级样本。
3. 按本文档公式计算 `Reputation Score`。
4. 直接分配符合条件的初始等级，不执行单级晋升限制。
5. 初始化 `demotion_strikes = 0`。
6. 无可靠评分的用户显示为 `R0 Provisional`，直到新航班形成样本。

## 13. 调参原则

上线初期建议将阈值标记为 v0.1，并跟踪以下指标：

- R4 以上用户占活跃用户比例。
- R6/R7 是否足够稀缺。
- 高频短途和长途用户在等级分布上是否明显失衡。
- 降级触发是否过于频繁。
- 用户是否能理解 `Standing` 和降级保护。

如果成熟用户普遍稳定在 90 分以上，应优先微调 R5-R7 的门槛和降级缓冲，而不是降低低等级门槛。
