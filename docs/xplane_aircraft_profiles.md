# X-Plane 机型限制配置（开发版）

客户端从 Tauri 应用配置目录读取 `xplane-aircraft-profiles.json`，在 Windows 通常位于 `%APPDATA%\com.thebf.ciallo\`。不存在文件时使用标准 DataRef；不自动创建真实机型的限速数据。

配置在监控工作线程启动时读取，该线程内的断线重连复用同一份配置。请在没有活动航班时修改，然后重启客户端。当前没有配置编辑界面；非法文件整体拒绝并在客户端诊断输出记录错误，监控退回标准数据的覆盖能力。

最小合法配置：

```json
{"schema_version": 1, "profiles": []}
```

下面仅为**虚构测试机型**示例，数值不可直接用于任何真实机模：

```json
{
  "schema_version": 1,
  "profiles": [{
    "id": "synthetic-test-only",
    "source": "虚构自动化测试数据，非机型手册",
    "simulator_version": 12000,
    "aircraft_icao": "TEST",
    "aircraft_title": "Test model",
    "vmo_kts": 310,
    "gear_limit_kts": 210,
    "mmo": 0.8,
    "flap_detents": [
      {"ratio": 0},
      {"ratio": 0.3, "limit_kts": 200},
      {"ratio": 1, "limit_kts": 160}
    ]
  }]
}
```

- `simulator_version` 是插件收到的完整 SDK 整数版本，必须精确匹配；例如 12000 不匹配 12001 或 11550。
- `aircraft_icao`、`aircraft_title` 分别匹配标准 `acf_ICAO`、`acf_descrip` 归一化后的文本，区分大小写，不进行 ICAO 单字段回退。相同版本、ICAO、名称的多个配置会导致整个文件被拒绝。
- `id` 唯一；`source` 必填，应记录实际机模版本、手册及核验依据。填写该字段并不代表已验证或已认证。
- `vmo_kts`、`gear_limit_kts` 单位为节；`mmo` 为马赫数。可省略或设为 null，不提供时不杜撰限制；未覆盖的 Mmo 和 Vle 继续使用标准 DataRef。Vne 始终独立，不替代 Vmo。

标准 Vle 使用 `sim/aircraft/overflow/acf_Vle`。[官方目录](https://developer.x-plane.com/datarefs/)的单位栏为空，但公开读取表达式为 `veh[p0].Vle_kts`，据此按节处理；有效范围为 1–1000 kt，缺失或越界保持未知。机型配置提供非空 `gear_limit_kts` 时优先覆盖。该字段映射及实际机模限速仍需实机核验。

共享 GearOverspeed 规则原有的最低有效限速为 80 kt；低于此值即使能读取，也不会启用该规则，覆盖提示为不可用。缺失或无效限速不会被当作已解除此前告警，恢复时不会重复触发同一次持续超速。
- `flap_detents` 可省略，此时保留标准襟翼映射。提供时，按手柄位置递增排列，包含 ratio=0 的收起位及 ratio=1 的全放位，共 2–10 项。收起位没有限速，其余每挡必须提供正限速。匹配容差为 ratio ±0.002；两挡距离必须大于 0.004。
- 挡位索引取数组下标。处于两挡之间、ratio 缺失或无效时，挡位和该挡限速均为未知，不插值、不沿用上一挡。未知襟翼不再拒绝整帧，接地等独立规则继续检测；依赖挡位的告警停用或降低覆盖等级。恢复后的首个已知挡位建立新基线，不补造未知期间的挡位变化事件。

配置在生产运行循环中先于覆盖分类和公共事件引擎应用，复用原有 Overspeed、GearOverspeed、FlapOverspeed 事件与阈值规则。配置不提供第三方自定义 DataRef，不改变起落架规则的既有语义，也不补齐跑道偏离或 Slew 能力。

当前身份匹配仍不能区分使用相同 ICAO 和名称的不同机模构建版本，后续需补充模型文件身份与版本核验。机型配置来源尚未单独写入航班证据；覆盖记录只反映当时可用事件输入。未安装 X-Plane 的开发环境只完成合成数据测试，真实插件加载、机模字段、限速准确性均需独立实机验证。
