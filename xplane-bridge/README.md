# CialloBridge — X-Plane 11 / 12

Rust 只读遥测插件，当前提供 Windows x64 构建。客户端已接入共享事件监控管线，沿用现有 56 种事件定义；部分事件受可用数据限制，并不代表全部事件已支持。尚未在真实 X-Plane 11 / 12 中验证，不可将该插件视为完整 ACARS 发布版。

## 构建

从 phoenix 目录运行：

```powershell
cargo test --manifest-path crates/simulator-protocol/Cargo.toml --locked
cargo test --manifest-path xplane-bridge/Cargo.toml --locked
powershell -File scripts/package-xplane-bridge.ps1
```

产物位于 `xplane-bridge/package/CialloBridge/64/win.xpl`，附带 SHA-256 校验文件。没有引入或重新分发 X-Plane SDK 二进制：Windows 插件只从宿主已经加载的 XPLM_64.dll 解析所需只读接口。

## 安装与数据检查

退出 X-Plane，将整个 CialloBridge 文件夹复制到目标模拟器的 `Resources/plugins/`，确保最终路径是 `Resources/plugins/CialloBridge/64/win.xpl`。启动后在插件管理器检查是否启用，在 X-Plane `Log.txt` 查看 `[CialloBridge]` 日志。停用插件会关闭监听端口并回收线程。

```powershell
cargo run --manifest-path xplane-bridge/Cargo.toml --example inspect --locked
```

检查程序只读取 120 个快照，显示版本、序号、连续性、字段数量、坐标和接地状态，不向模拟器写入任何指令。只有实际装有 X-Plane 并加载飞机时才能验证真正的 SDK 数据；通信单元测试不能代替该步骤。

需要保留原始样本供排查时，可指定数量和新的 JSONL 文件：

```powershell
cargo run --manifest-path xplane-bridge/Cargo.toml --example inspect --locked -- --frames 600 --output "flight-samples.jsonl"
```

文件逐行保存完整协议快照，不覆盖已有文件；中断时保留已写入的完整行。样本包括机型、坐标和安装目录。首帧会列出未提供的 DataRef，其中部分属于版本差异，不直接等同于插件故障。采集成功只说明遥测可读取，不代表事件判定或机模兼容性通过验证。

检查程序与 ACARS 客户端共用单客户端连接：运行检查程序前请停止客户端监控，检查结束后重新连接。客户端会自动发现有效的插件数据流；只启动 X-Plane 进程但未加载插件时无法获得遥测。未开始航班时可在连接丢失后重新选择来源，航班开始后锁定来源，避免混入另一模拟器的数据。

## 协议及生命周期

- 仅监听本机 `127.0.0.1:49079`，单个客户端；端口被占用时插件启用失败并写日志。
- 每帧是 4 字节大端长度 + UTF-8 JSON；最大 256 KiB，协议版本 1。
- 快照携带插件版本、模拟器版本、会话、机型代次、安装目录和可读字段；没有模拟器控制命令。安装目录仅用于客户端读取本机机场数据，不构成身份认证。
- 采用 XPLM 飞行模型后回调，采样上限约 67 Hz，实际频率受模拟器帧率限制；SDK 不提供所有物理子步。
- 256 帧有界队列；队列溢出造成可识别的序号缺口。当前不会重传历史帧，消费方必须明确处理 Gap。
- 网络线程丢弃在应用队列中等待超过 250 ms 的快照；这不保证操作系统 TCP 缓冲区中的数据延迟也小于 250 ms。
- 机型加载增加 generation；机场重置增加 discontinuity_count；宿主坠毁通知增加 crash_count。
- 网络仅由后台线程处理；所有 DataRef 查找与读取均在宿主回调线程。缺失字段不会替换为零。
- 暂停是否继续获得回调必须实机验证；没有采样时不会伪造新鲜遥测或用网络线程心跳冒充宿主响应。

## 客户端能力与限制

事件判定在 Rust 客户端执行，插件只采集原始数据。客户端报告各事件的数据覆盖情况；缺失输入不会作为零值或关闭状态处理，航班保留监控中断和能力缺口记录。

客户端支持可选的机型配置文件，用于明确提供速度限制和襟翼档位映射，格式见源码仓库 `phoenix/docs/xplane_aircraft_profiles.md`。目前没有随包提供经过实机验证的机型配置，也不支持读取任意第三方机模自定义 DataRef。

客户端根据安装目录异步读取 scenery_packs.ini 与 apt.dat，按机场覆盖顺序构建跑道几何和机场位置索引，用于有限的跑道偏出和备降判定。加载失败、位置覆盖不足或机场标识不明确时，相应能力会受限；不使用其他模拟器机场数据补齐。真实安装目录布局及机场数据兼容性仍待验证。

目前为本机开发通道，尚未增加配对认证、多实例端口选择和自动安装更新。它不是防篡改遥测方案。详细实现进度与待验证项见源码仓库 `phoenix/docs/xplane_implementation_progress.md`。

ABI 依据：[XPLMDataAccess](https://developer.x-plane.com/sdk/XPLMDataAccess/)、[XPLMProcessing](https://developer.x-plane.com/sdk/XPLMProcessing/)、[XPLM 生命周期通知](https://developer.x-plane.com/sdk/XPLMPlugin/)。
