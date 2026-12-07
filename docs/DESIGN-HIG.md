# WorkBuddy 账户中枢 · 设计规范（对齐 Apple HIG）

> 依据：[Apple Human Interface Guidelines](https://developer.apple.com/design/human-interface-guidelines/)
> 适用范围：Tauri 2 桌面端（macOS 主目标，兼容 Windows/Linux）
> 版本：v0.7.17 起生效

---

## 一、三条基本原则

Apple HIG 的三大基石，对本项目的具体含义：

| 原则 | 原意 | 在本项目中的落地 |
|---|---|---|
| **Clarity（清晰）** | 文字在任何尺寸下都易读，图标精确，留白强调重点 | 账号名 / 额度 / 状态三者的视觉层级必须一眼可辨；数字用等宽字体对齐 |
| **Deference（服从）** | 界面为内容让路，不喧宾夺主 | 极光光晕是氛围层，**透明度上限 13%**，绝不压过正文；面板边框不超过 1px |
| **Depth（层次）** | 用层级和动效传达空间关系 | 侧栏（导航）< 主区（内容）< 浮层（弹窗/toast）三级阴影，逐级加深 |

**判断标准**：任何一个像素，如果删掉不影响理解，就该考虑删掉。

---

## 二、字体规范

### 2.1 字体栈（必须修改）

```css
font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display",
             "Segoe UI Variable Display", "Segoe UI",
             "PingFang SC", "Microsoft YaHei UI", sans-serif;
```

**为什么改**：当前实现把 `"Segoe UI"` 放在首位，macOS 上会先匹配到 Windows 字体（若安装了 Office 等），
导致系统字体不统一。**`-apple-system` 必须在最前**——它由系统解析为当前 macOS 版本的 SF Pro，
是 HIG 明确的推荐做法。

| 平台 | 实际渲染字体 |
|---|---|
| macOS | SF Pro Text / SF Pro Display（系统自动切换） |
| Windows | Segoe UI Variable |
| Linux | 系统默认 sans-serif |

### 2.2 字号层级

macOS 的字号比 iOS 更紧凑。本项目采用的层级（单位 px，等价 pt）：

| 语义 | 字号 | 字重 | 用途 |
|---|---|---|---|
| Title 2 | 17 | 600 | 面板标题（`h2`） |
| Title 3 | 15 | 600 | 区块标题 |
| **Body** | **13** | 400 | **正文默认**（当前 14，需下调） |
| Callout | 12 | 400 | 次要说明 |
| Subheadline | 11 | 400 | 元信息（时间、路径） |
| Caption | 10 | 500 | 标签、角标（`h3` 分组名） |

**关键约定**：
- 正文 13px 是 macOS 的原生阅读尺寸，14px 会显得松散
- **数字一律用等宽字体**：`font-variant-numeric: tabular-nums`，避免额度数字跳动时宽度变化
- 中文不要用 SF Pro（它不含汉字），`PingFang SC` 会自动接管，字重需映射（见下表）

### 2.3 中英混排字重映射

| CSS 字重 | 西文（SF Pro） | 中文（PingFang SC） |
|---|---|---|
| 400 | Regular | Regular |
| 500 | Medium | Medium |
| 600 | Semibold | Semibold |
| 700 | Bold | Bold |

**避免用 800/900**：PingFang 最高只有 Semibold，超出会被浏览器伪粗体化，边缘发虚。

---

## 三、色彩规范

### 3.1 语义色（必须与系统色对齐）

HIG 要求状态色具备明确的语义且不依赖色相辨识。本项目映射：

| 语义 | 当前值 | 建议值（对齐 systemColor） | 用途 |
|---|---|---|---|
| 主色 accent | `#8b7cff` | 保留（品牌色） | 强调、选中态、主按钮 |
| 次色 accent-2 | `#4d9dff` | 保留 | 渐变端点 |
| 成功 green | `#3ddc97` | `#32D74B`（systemGreen 深色态） | 正常、已签到 |
| 警告 amber | `#ffc06b` | `#FFD60A`（systemYellow） | 即将过期 |
| 危险 red | `#ff6b7a` | `#FF453A`（systemRed） | 失败、已过期 |
| 信息 blue | `#5aa2ff` | `#0A84FF`（systemBlue） | 提示、链接 |

**为什么保留品牌紫**：HIG 允许应用定义自己的强调色（AccentColor），只要保证对比度达标。
本项目以紫罗兰作为识别色，属于合理范围。

### 3.2 对比度红线

| 元素 | 最低对比度 | 当前问题 |
|---|---|---|
| 正文 `--fg` 于 `--bg` | **4.5:1** | `#e9edf8` / `#070a12` ≈ 16:1 ✅ |
| 次要文字 `--muted` 于 `--bg` | **4.5:1** | `#8a92ab` / `#070a12` ≈ 6.2:1 ✅ |
| 弱化文字（Caption） | 3:1 | 需注意不要低于 `#7a8299` |
| 按钮文字于按钮底 | 4.5:1 | 待核查渐变按钮 |

**规则**：任何新增文字色都必须实测对比度，不能靠肉眼判断。

### 3.3 深色模式的层次表达

HIG 建议用**明度递进**而非纯黑堆叠表达层级：

```
背景   #070a12   ← 最底层
面板   #121828   ← 比背景亮 6%
卡片   #141b2c   ← 比面板亮 3%
悬浮   #1a2235   ← hover 态
```

**禁止**：用纯黑 `#000` 做背景（与系统窗口阴影冲突，视觉上"贴不住"）。

---

## 四、布局与间距

### 4.1 8pt 网格

所有间距必须是 4 的倍数，优先 8 的倍数：

| Token | 值 | 用途 |
|---|---|---|
| `--sp-1` | 4px | 图标与文字间隙 |
| `--sp-2` | 8px | 紧凑元素间隔 |
| `--sp-3` | 12px | 卡片内边距（小） |
| `--sp-4` | 16px | 卡片内边距（标准） |
| `--sp-5` | 20px | 面板内边距 |
| `--sp-6` | 24px | 区块间隔 |

### 4.2 圆角

macOS 的圆角比 iOS 克制：

| 元素 | 半径 | 说明 |
|---|---|---|
| 小控件（按钮、输入框、角标） | 6px | HIG 小型控件标准 |
| 卡片、面板 | 10px | HIG 中型容器 |
| 窗口/大容器 | 12px | 当前 `--radius: 16px` **偏大**，需下调 |

**当前问题**：`--radius: 16px` 是 iOS 风格，macOS 上显"软"。改为 12px 后整体更"硬朗"、更像原生。

### 4.3 侧栏宽度

- 当前 262px，HIG 建议 220–280px（含 16px 内边距）
- **保持不变**，但内边距从 `16px 12px` 调整为 `16px` 统一

---

## 五、控件规范

### 5.1 按钮高度

| 尺寸 | 高度 | 用途 |
|---|---|---|
| Small | 22px | 行内操作（刷新、复制） |
| **Regular** | **28px** | **主要按钮（默认）** |
| Large | 36px | 主 CTA（如"切换账号"） |

**当前问题**：按钮高度不统一（`padding:7px 11px` + 12px 字号 ≈ 26px，但部分按钮更矮）。
统一为 28px 后，横向排列时基线对齐。

### 5.2 焦点态

HIG 要求键盘可达。所有可交互元素必须有可见焦点环：

```css
:focus-visible {
  outline: none;
  box-shadow: 0 0 0 3px rgba(139,124,255,.45);
}
```

**当前缺失**：无 `:focus-visible` 样式，键盘 Tab 时看不到当前位置。

### 5.3 悬停与按下

| 状态 | 变化 | 时长 |
|---|---|---|
| hover | 背景提亮 4%，边框提亮 | 120ms |
| active | 整体缩放 0.98 | 80ms |
| disabled | 透明度 0.4，`cursor: not-allowed` | — |

**动效时长**：HIG 建议 UI 反馈在 100–200ms。超过 250ms 会感觉"卡"。

---

## 六、材质与层次（Depth）

### 6.1 三级阴影

| 层级 | 阴影 | 用于 |
|---|---|---|
| 1 侧栏/面板 | `--shadow-sm` | 贴在背景上的区块 |
| 2 卡片 | `--shadow-md` | 可点击的浮起卡片 |
| 3 浮层 | 更深 + 更大扩散 | 弹窗、下拉、toast |

**规则**：阴影必须带**纵向偏移**（`0 2px` 而非 `0 0`），模拟光源在上方。纯四周扩散的阴影看起来"糊"。

### 6.2 材质（macOS 原生 vibrancy）

HIG 原文：*"macOS provides several standard materials with designated purposes... For developer guidance,
see `NSVisualEffectView.Material`."*

**结论：必须用系统材质，不能用 CSS `backdrop-filter` 模拟。**

CSS 模拟的问题：模糊的是 WebView 后面的**窗口自身背景**，不是真实的桌面内容，效果是假的。
系统材质由 WindowServer 合成，能看到真实的桌面壁纸和其他窗口，这才是 macOS 观感的来源。

**实现（Tauri 2 → `NSVisualEffectView`）**

```json
// tauri.conf.json
{
  "transparent": true,
  "windowEffects": {
    "effects": ["sidebar"],
    "state": "followsWindowActiveState"
  }
}
```

| 配置 | 含义 |
|---|---|
| `transparent: true` | 让窗口背景透明，材质才能透出 |
| `effects: ["sidebar"]` | 对应 `NSVisualEffectView.Material.sidebar`，用于「侧栏 + 内容」布局 |
| `state: followsWindowActiveState` | 窗口失焦时材质自动降低强度（HIG 要求） |

**配合的分层（关键）**

材质透出后，各层不能都做成半透明，否则正文不可读。按 HIG「thick 材质可提供更好对比度」的原则：

| 层 | 处理 | 理由 |
|---|---|---|
| 窗口 | 系统 `sidebar` 材质 | 真实桌面内容透出 |
| 侧栏 `.sidebar` | `rgba(13,17,28,.45)` — 薄 | 导航层，允许背景透出，保持空间感 |
| 内容区 `.main` | `rgba(7,10,18,.86)` — 厚 | 正文密集，需要稳定对比度 |
| 列表项 `.acc` | 默认完全透明，hover 才 `rgba(255,255,255,.045)` | HIG 侧栏规范：选中态才用背景 |

**光晕进一步降级**：开启材质后，装饰层若还保持 10% 不透明度会与材质打架，
统一降到 6%/5%/3%（三层各自的峰值）。

> ⚠️ 深色壁纸下材质不容易看出来——这是正常现象（系统材质本身就吸收背景色）。
> 想验证效果：把窗口拖到浅色背景（如 Finder 白色窗口）上，能明显看到背景透出。

### 6.3 极光光晕（品牌表达）

当前 `body::before` 的三层 radial-gradient 是品牌识别点，**保留**，但约束：

- 最大不透明度从 `13%` 降到 `10%`
- 仅在 1440px 以上视口展开（小窗口下省略，减少重绘）

---

## 七、动效

| 场景 | 时长 | 缓动 |
|---|---|---|
| 颜色/边框变化 | 120ms | `ease-out` |
| 位移/缩放 | 180ms | `cubic-bezier(.2,.8,.2,1)` |
| 弹窗进出 | 220ms | 同上 |
| Toast | 200ms 进 / 160ms 出 | `ease` |

**尊重系统设置**：

```css
@media (prefers-reduced-motion: reduce) {
  * { animation-duration: .01ms !important; transition-duration: .01ms !important; }
}
```

---

## 八、无障碍清单

| 项 | 要求 | 现状 |
|---|---|---|
| 键盘可达 | 所有交互元素可 Tab 到达 | ⚠️ 缺焦点环 |
| 对比度 | 正文 ≥ 4.5:1 | ✅ |
| 语义标签 | 用 `<button>` 而非 `<div onclick>` | 需核查 |
| 减少动效 | 响应 `prefers-reduced-motion` | ❌ 未实现 |
| 字号缩放 | 支持系统文字大小 | ❌ 固定 px |

---

## 九、本项目有意偏离 HIG 的地方

| 偏离 | 原因 |
|---|---|
| 保留品牌紫 `#8b7cff` 而非 systemBlue | 应用识别色，HIG 允许自定义 AccentColor |
| 保留极光渐变背景 | 品牌氛围层，已约束不透明度不影响可读性 |
| 数字用中文语境排版 | 中文用户为主，额度单位"万/亿"需中文数字处理 |

---

## 十、落地清单（按优先级）

| # | 改动 | 影响面 | 风险 |
|---|---|---|---|
| 1 | 字体栈 `-apple-system` 前置 | 全局 | 低 |
| 2 | 正文字号 14 → 13 | 全局 | 中（需检查换行） |
| 3 | 圆角 16 → 12 | 全局 | 低 |
| 4 | 按钮统一 28px 高 | 控件 | 中（布局可能位移） |
| 5 | 补 `:focus-visible` | 无障碍 | 低 |
| 6 | 补 `prefers-reduced-motion` | 无障碍 | 低 |
| 7 | 数字 `tabular-nums` | 数据展示 | 低 |
| 8 | 语义色对齐系统色 | 状态表达 | 低 |
| 9 | 侧栏毛玻璃（需窗口透明） | 视觉 | 高（需改 tauri.conf） |
| 10 | 光晕透明度 13% → 10% | 视觉 | 低 |

**实施策略**：全部已实施。9 用系统材质（）而非 CSS 模拟，见 6.2。
