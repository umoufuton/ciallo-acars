这份 `DESIGN.md` 文档专为开发 Agent 或 AI 编码助手设计，旨在通过结构化的语言和明确的代码规范，确保 CIALLO 虚拟航空运行平台（Virtual Aviation Platform）的视觉与交互一致性。

---

# DESIGN.md - CIALLO 虚拟航空运行平台

## 1. 核心设计策略 (Design Strategy)
- **行业背景**: 虚拟航空仿真 / 飞行调度与监控。
- **品牌风格**: **Modern Industrial Bento** (现代工业便当盒风格)。
- **核心情绪**: 极致理性 (Rational)、冷峻工业感 (Industrial Cold)、专业精密 (Precision)。
- **设计愿景**: 模拟航空精密仪器的质感，通过高密度、强秩序感的布局，满足飞行员高频操作的可用性。
- **目标优先级**: **信息密度 (Density)** > **品牌美学 (Aesthetic)** > **交互效率 (Efficiency)**。

## 2. 布局系统 (Layout System)
- **网格规范**: 采用 24 列栅格系统 (24-column grid)。
- **布局逻辑**: 
    - 模块化 Bento 盒子结构，所有组件必须收纳在极致对齐的矩形容器中。
    - 地图区域占据视觉中心（非对称流向）。
- **间距规则**:
    - **Gap (模块间距)**: 恒定 `12px`。
    - **Padding (内部边距)**: 恒定 `24px`，确保核心数据具有视觉张力。

## 3. 设计令牌 (Design Tokens)

### A. 颜色方案 (Industrial Dark)
| Token | Hex Code | 用途 |
| :--- | :--- | :--- |
| **Background** | `#0A0A0A` | 页面深底色 (叠加 SVG 噪点) |
| **Surface** | `#161616` | 模块/卡片背景色 |
| **Border** | `#2A2B2B` | 默认发丝边框色 (0.5px) |
| **Accent** | `#FF6363` | 珊瑚红：签派、告警、航线 (唯一信号色) |
| **Text-Primary**| `#FEFEFE` | 核心信息、标题 |
| **Text-Secondary**| `#888888` | 辅助说明、标签 |

### B. 排版规范 (Typography)
- **Display (标题/权威感)**: `Satoshi Bold` - 现代几何感。
- **Stats/Data (动态数据)**: `JetBrains Mono` - 等宽精密，用于坐标、ICAO 代码、生涯统计。
- **Body (正文)**: `Inter` - 易读性。
- **字号等级**:
    - **Statistic**: `32px` (巨量数字对比)
    - **Body**: `13px`
    - **Meta/Tag**: `10px` (Mono 字体)

### C. 形状与描边 (Shapes)
- **Radius**: `6px` (小圆角，维持硬朗工业感)。
- **Border**: `0.5px hairline` (发丝级线条)。

## 4. 视觉元素与细节 (Visual Details)

### 背景纹理 (Invisible Polish)
- 在 `#0A0A0A` 背景上必须叠加载一层极微弱的 **SVG Noise** 纹理，消除数字纯色的廉价感，模拟实体面板质感。

### 图标策略 (Iconography)
- **库**: [Phosphor Icons]
- **风格**: `Thin` (1px 描边)。
- **尺寸**: 固定 `20px`。
- **应用**: 侧边栏、统计标签、输入框前缀强制配置。

### 素材清单
- **飞行员头像**: 高对比度、低饱和度黑白肖像。
- **运行地图**: 深色模式全球航路图，仅保留发丝状经纬度与航路。

## 5. 交互状态 (Micro-interactions)

- **全局阴影**: `shadow-none` (禁止使用常规投影)。
- **悬停 (Hover)**:
    - 边框色从 `#2A2B2B` 渐变为亮灰色 (`#444`)。
    - 背景产生轻微 `backdrop-blur` 提升深度感。
    - 背景色微升至 `#1C1C1C`。
- **点击 (Active)**: `scale-[0.98]` (物理按压感)。
- **聚焦 (Focus)**: `#FF6363` 珊瑚红发丝细线环绕。
- **特殊状态**: 活动中的签派任务卡片允许使用弱呼吸感阴影：`shadow-[0_0_20px_rgba(255,99,99,0.1)]`。

## 6. 代码实现参考 (Code Implementation)

### Tailwind 配置参考
```javascript
module.exports = {
  theme: {
    extend: {
      colors: {
        background: '#0A0A0A',
        surface: '#161616',
        border: '#2A2B2B',
        accent: '#FF6363',
        primary: '#FEFEFE',
        secondary: '#888888',
      },
      fontFamily: {
        display: ['Satoshi', 'sans-serif'],
        mono: ['JetBrains Mono', 'monospace'],
        body: ['Inter', 'sans-serif'],
      },
      borderWidth: {
        'hairline': '0.5px',
      }
    }
  }
}
```

### 关键 UI 准则 (Agent 指令)
1. **排版即权威**: 统计数据必须使用 `JetBrains Mono` 并与 `Satoshi` 标题形成剧烈的尺度对比。
2. **绝对对齐**: 所有 Bento Box 必须严格对齐，模块间距严禁偏离 `12px`。
3. **信号色克制**: 严禁在除“操作、警告、航路”以外的地方使用 `#FF6363`。
4. **工业感**: 结构需严丝合缝，无任何装饰性色块，所有视觉张力来源于字体大小对比和极细的边框。

---
**END OF DESIGN.md**