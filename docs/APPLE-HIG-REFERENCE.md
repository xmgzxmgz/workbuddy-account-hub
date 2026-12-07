# Apple Human Interface Guidelines · 规范全集

> 来源：<https://developer.apple.com/design/human-interface-guidelines/>
> 抓取日期：2026-12-07
> 本文档整理 HIG 官方原文的观点与数值，**末章**才落到本项目的应用。
> 凡标「原文」处为 Apple 文档原话意译，标「数值」处为文档给出的具体 pt 值。

---

## 第一章 · 设计原则

### 1.1 三条基石（仅 macOS / iOS 通用表述）

| 原则 | 原文含义 | 判断标准 |
|---|---|---|
| **Clarity** | 文字在任何尺寸下都易读，图标精确清晰，负空间强调重点 | 缩小到最小字号还能读吗？ |
| **Deference** | 界面为内容让路；用留白、层级、半透明传达结构，而非边框和装饰 | 删掉这个像素，理解会受影响吗？ |
| **Depth** | 用层级和逼真的动效传达空间关系，帮助人理解位置 | 用户知道自己在哪一层吗？ |

### 1.2 通用要求

- **一致性优先**：用系统标准组件，行为符合平台惯例。用户不该重新学习。
- **渐进披露（progressive disclosure）**：原文 *"Use progressive disclosure to make layouts cleaner"* ——
  用展开三角、菜单、嵌套视图、可滚动区，减少首屏信息量。
- **可预测**：相同操作永远产生相同结果。

---

## 第二章 · 排版（Typography）

### 2.1 字号红线（数值）

| 平台 | 默认字号 | 最小字号 |
|---|---|---|
| **macOS** | **13 pt** | **10 pt** |
| iOS / iPadOS | 17 pt | 11 pt |
| tvOS | 29 pt | 23 pt |
| visionOS | 17 pt | 12 pt |
| watchOS | 16 pt | 12 pt |

> 原文：*"Use font sizes that most people can read easily."*
> 自定义字体若用细字重，需要比推荐值更大。

### 2.2 字体家族

| 家族 | 用途 |
|---|---|
| **San Francisco (SF)** | 无衬线主字体：SF Pro、SF Compact、SF Mono、SF Arabic 等 |
| **New York (NY)** | 衬线字体，可单独使用或与 SF 搭配 |

- iOS/iPadOS/macOS/tvOS/visionOS 系统字体均为 **SF Pro**；watchOS 为 **SF Compact**
- macOS **不支持 Dynamic Type**（这是移动端特性）
- 可变字体支持**动态光学尺寸（optical sizing）**，自动在 Text 与 Display 之间插值

### 2.3 字重

> 原文：*"In general, avoid light font weights."*

- 推荐：Regular、Medium、Semibold、Bold
- **避免**：Ultralight、Thin、Light —— 小字号下难以辨认

### 2.4 Text Style 体系（iOS 参考，macOS 借用层级逻辑）

| Style | 字重 | 字号（xSmall 档） | 行高 |
|---|---|---|---|
| Large Title | Regular | 31 | 38 |
| Title 1 | Regular | 25 | 31 |
| Title 2 | Regular | 19 | 24 |
| Title 3 | Regular | 17 | 22 |
| Headline | Semibold | 14 | 19 |
| Body | Regular | 14 | 19 |
| Callout | Regular | 13 | 18 |
| Subhead | Regular | 12 | 16 |
| Footnote | Regular | 12 | 16 |
| Caption 1 | Regular | 11 | 13 |
| Caption 2 | Regular | 11 | 13 |

> 强调（emphasized）字重：Large Title / Title 1 / Title 2 为 Bold，Title 3 及以下为 Semibold。

### 2.5 行距（leading）

- **宽栏 / 长段落**：用 loose leading，帮助读者换行时不串行
- **高度受限区（如列表行）**：可用 tight leading
- **原文警告**：显示三行以上文字时，即使空间紧张也**不要**用 tight leading

### 2.6 macOS 的动态字体变体（AppKit API）

| 用途 | API |
|---|---|
| 控件内容 | `controlContentFont(ofSize:)` |
| 标签 | `labelFont(ofSize:)` |
| 菜单 | `menuFont(ofSize:)` |
| 菜单栏 | `menuBarFont(ofSize:)` |
| 消息 | `messageFont(ofSize:)` |
| 面板 | `paletteFont(ofSize:)` |
| 标题栏 | `titleBarFont(ofSize:)` |
| 工具提示 | `toolTipsFont(ofSize:)` |
| 等宽文档 | `userFixedPitchFont(ofSize:)` |

> 用这些变体可让自定义文本与系统控件观感一致。

---

## 第三章 · 色彩（Color）

### 3.1 核心思想：按用途定义，不按外观

> 原文：*"Each dynamic color is semantically defined by its purpose, rather than its appearance or color values."*

系统颜色会随 **light / dark 外观**与 **Increase Contrast** 自动调整。

### 3.2 macOS 语义色（AppKit）

```
窗与内容      windowBackgroundColor, underPageBackgroundColor, controlBackgroundColor,
             textBackgroundColor, alternatingContentBackgroundColors
文本          labelColor, secondaryLabelColor, tertiaryLabelColor, quaternaryLabelColor,
             textColor, placeholderTextColor, headerTextColor, windowFrameTextColor
控件          controlColor, controlTextColor, disabledControlTextColor,
             selectedControlColor, selectedControlTextColor, alternateSelectedControlTextColor
选中          selectedContentBackgroundColor, selectedTextBackgroundColor, selectedTextColor,
             selectedMenuItemTextColor, highlightColor
分隔          separatorColor, gridColor
强调          controlAccentColor（用户在系统设置里选的强调色）
焦点          keyboardFocusIndicatorColor
其他          linkColor, findHighlightColor, shadowColor
```

### 3.3 Accent Color 规则（macOS 11+）

- 应用可自定义 accent color，影响按钮、选中高亮、侧栏图标
- **但**：系统设置为 **multicolor** 时才采用你的强调色；否则**用户的系统选择覆盖你的**
- 例外：固定颜色的侧栏图标不被覆盖（因固定色承载语义）

### 3.4 深色模式要求

- 自定义颜色**必须**提供 light 与 dark 两套变体
- 每套变体还需提供 **increased contrast** 选项
- 即使用户只用单一外观，也应提供两套（支持 Liquid Glass 自适应）

### 3.5 明确禁止（原文 Avoid 清单）

| 禁止项 | 说明 |
|---|---|
| **硬编码系统颜色值** | 原文 *"Avoid hard-coding system color values"* —— 数值随版本变化 |
| 同一颜色表达不同含义 | 例如品牌色既做可点击按钮又做普通文本 |
| 重定义语义色的用途 | 不能把 `separator` 当文字色，或把 `secondaryLabel` 当背景色 |
| **仅靠颜色**传达信息 | 需配文字标签或形状，色盲用户才能理解 |
| 对比度不足 | 图标/文字会融进背景 |

### 3.6 文化的颜色差异

> 原文举例：红色在某些文化表示危险，在另一些文化是正面；Stocks 应用里绿色代表上涨，
> 而**中国市场红色代表上涨**。

---

## 第四章 · 布局（Layout）

### 4.1 视觉层级（Visual Hierarchy）

> 原文：*"Order content by relative importance."*

阅读顺序是**从上到下、从前导侧（leading）到后随侧（trailing）**，重要内容放左上。

- **对齐**：对齐的元素被视为相关
- **缩进**：缩进的元素被视为从属于上一级 —— 这是免费的层级表达
- **分组**：用负空间、容器形状、分隔线表达相关性

### 4.2 适配（Adaptability）

需要处理的维度：

- 常规 / 紧凑的横竖尺寸类（size classes）
- 屏幕尺寸、方向、宽高比
- Dynamic Island 等系统特征
- 外接显示器、Display Zoom、可调整窗口
- 文字大小变化
- 本地化：LTR/RTL、日期/数字格式、字体变体、文本长度差异

> 原文：*"Don't change your app's functionality based on the space it occupies."*
> 空间变化时**功能不变**，但可见的功能量可以变（如 tab bar 变 sidebar、次要功能收进溢出菜单）。

### 4.3 Layout Guide 与 Safe Area

- **Layout guide**：定义矩形区域，帮助定位、对齐、留白
- **Safe area**：不被硬件特征（刘海/Dynamic Island）或其他视图（工具栏、标签栏、状态栏）遮挡的区域

### 4.4 macOS 专项规则（原文）

| 规则 | 原因 |
|---|---|
| **避免把控件或关键信息放在窗口底部** | 用户常把窗口往下拖，底边可能跑到屏幕外 |
| **避免让内容显示在摄像头housing后面** | 顶部边缘可能被硬件遮挡 |

---

## 第五章 · 材质（Materials）

### 5.1 两类材质

| 类型 | 定位 |
|---|---|
| **Liquid Glass** | 动态材质，浮于内容层之上，用于**控件与导航**（标签栏、侧栏） |
| **Standard materials** | 在内容层内做视觉区分（blur、vibrancy、blending） |

> 原文警告：*"Don't use Liquid Glass in the content layer."*
> 内容层应用 standard materials，否则层级混乱。

### 5.2 Liquid Glass 两个变体

| 变体 | 特性 | 使用场景 |
|---|---|---|
| **regular** | 模糊并调整背景亮度以保持可读 | 文字多、易读性要求高的组件（警告、侧栏、浮层） |
| **clear** | 高透明度，优先展示背景内容 | 浮于媒体（照片、视频）之上的组件 |

**clear 变体的补偿**：背景明亮时需加 **35% 不透明度的深色压暗层**；背景够暗或用 AVKit 标准控件则不需要。

### 5.3 Standard Materials（iOS 四档）

| 材质 | 用途（tvOS 表述最清晰） |
|---|---|
| `ultraThin` | 全屏视图，需要浅色方案 |
| `thin` | 部分遮挡的浮层，需要浅色方案 |
| `regular` | 部分遮挡的浮层（默认） |
| `thick` | 部分遮挡的浮层，需要深色方案 |

### 5.4 厚度与对比度的权衡（原文）

- **厚材质**（更不透明）：为文字和细节提供更好的对比度
- **薄材质**（更透明）：帮用户保持上下文感，能看见背景内容

### 5.5 macOS 实现（原文指定）

> *"macOS provides several standard materials with designated purposes... see `NSVisualEffectView.Material`."*

- 两种 blending mode：**behind window** 与 **within window**
- vibrancy 让前景内容在任何背景上都能凸显
- 系统提供 vibrant 版本的**全部系统颜色**

### 5.6 vibrancy 层级（iOS 参考）

- Labels：`label`（最高对比）→ `secondaryLabel` → `tertiaryLabel` → `quaternaryLabel`
- Fills：`fill` → `secondaryFill` → `tertiaryFill`
- Separator：单一层级
- **注意**：quaternary 不要用在 `thin`/`ultraThin` 上，对比度太低

---

## 第六章 · 控件（Controls）

### 6.1 点击区域的硬指标

> 原文：*"a button needs a hit region of at least 44x44 pt — in visionOS, 60x60 pt"*

**44×44 pt 是最小点击区域**，与视觉尺寸无关 —— 视觉可以小，但可点范围必须够。

### 6.2 按钮必须有的状态

- **Press state 必须有**（原文：没有按下态，用户会怀疑按钮是否响应）
- Hover、Focus、Disabled 同理

### 6.3 macOS 按钮类型（原文）

| 类型 | 说明 |
|---|---|
| **Push button** | macOS 标准按钮，可含文字/符号/图标/图像，可作默认按钮，可 tint |
| **Flexible-height push button** | 内容高或变高时用（两行文字、高图标），圆角与内边距和普通按钮一致 |
| **Square button** | 又称 gradient button，**只放符号不放文字**，用于视图内（增删行等），**不用于工具栏** |
| **Help button** | 圆形问号，每窗口最多一个，位置见下表 |
| **Image button** | 图像与按钮边缘之间约 **10 px** 内边距 |

**Help button 的标准位置（原文）**

| 视图类型 | 位置 |
|---|---|
| 有确认按钮的对话框 | 下角，与确认按钮**相对**，垂直对齐 |
| 无确认按钮的对话框 | 左下或右下角 |
| 设置窗口/面板 | 左下或右下角 |

### 6.4 标题与文案

- **按钮打开其他窗口/视图/应用时，标题末尾加省略号（…）**
  原文：系统中的省略号约定表示「还能继续输入」
- 按钮内文字用 **sentence case**（句首大写），不用 Title Case

### 6.5 交互增强

- **Spring loading**：Magic Trackpad 上拖拽内容到按钮上，重按即可激活，不必松手

---

## 第七章 · 反馈与状态

| 场景 | 要求 |
|---|---|
| **加载** | 超过 1 秒的操作要有进度反馈；不确定时长用 indeterminate 指示器 |
| **进度** | 已知总量用 determinate 进度条，避免无限转圈 |
| **错误** | 说明「哪里错了 + 怎么修」，不要只抛错误码 |
| **空状态** | 说明为什么空 + 下一步能做什么 |
| **成功** | 简短确认，不要长弹窗 |

---

## 第八章 · 无障碍（Accessibility）

### 8.1 必须支持

- **键盘完全可达**：所有交互元素可 Tab 到达，焦点可见
- **对比度**：正文 ≥ 4.5:1，大字号 ≥ 3:1
- **不依赖单一感官**：不能只靠颜色传达信息
- **尊重系统设置**：Bold Text、Reduce Motion、Increase Contrast、Reduce Transparency

### 8.2 Increase Contrast 的影响

> 原文：开启后颜色差异变得 *"far more apparent"*。
> 自定义颜色必须为 increased contrast 提供专门变体。

### 8.3 Reduce Transparency

开启后材质应退化为不透明白底/黑底 —— 这是确保可读性的兜底。

---

## 第九章 · 动效（Motion）

- **动效服务于理解**：表达层级变化、空间关系、状态转换
- **不要炫技**：纯装饰动画分散注意力
- **必须响应 Reduce Motion**：系统开启后大幅缩减或移除动画
- 时长经验：UI 反馈 100–200ms；超过 250ms 感觉迟滞

---

## 第十章 · 输入方式（Inputs）

| 输入 | 要求 |
|---|---|
| **键盘** | 全功能可达；标准快捷键（⌘C/⌘V/⌘Z）；焦点环可见 |
| **指针（macOS）** | hover 态反馈；光标形状传达可交互性 |
| **手势（触屏）** | 标准手势不重定义 |
| **眼动 / 遥控（visionOS/tvOS）** | 焦点用缩放+动画表达，不只用颜色 |

---

## 第十一章 · 平台差异对照

| 维度 | macOS | iOS / iPadOS | watchOS |
|---|---|---|---|
| 默认字号 | 13 pt | 17 pt | 16 pt |
| 最小字号 | 10 pt | 11 pt | 12 pt |
| 系统字体 | SF Pro | SF Pro | SF Compact |
| Dynamic Type | **不支持** | 支持 | 支持 |
| 材质实现 | `NSVisualEffectView` | `UIVisualEffectView` | 材质随内容 |
| 按钮类型 | push / square / help / image | 以 shape 区分 | capsule |
| 布局注意 | 底部勿放关键内容 | safe area | 全屏按钮优先 |

---

## 第十二章 · 落到本项目（WorkBuddy 账户中枢）

> 以下是上文的**应用结论**，不是 HIG 原文。项目为 Tauri 2 桌面应用，主目标 macOS，兼顾 Win/Linux。

### 12.1 已按原文对齐的项

| HIG 要求 | 本项目做法 |
|---|---|
| macOS 默认 13 pt | 正文 13px ✅ |
| `-apple-system` 优先 | 字体栈首位 ✅ |
| 避免 Light 字重 | 只用 400/500/600 ✅ |
| 材质用系统 API | `windowEffects: ["sidebar"]` ✅ |
| 侧栏薄、内容厚 | 侧栏 .45 / 内容 .86 ✅ |
| accent 可自定义 | 品牌紫 #8b7cff ✅（系统设为 multicolor 时生效） |
| 不硬编码系统色 | 语义色集中在 `:root` 变量 ✅ |
| 焦点环可见 | `:focus-visible` 紫色 3px ✅ |
| 尊重 Reduce Motion | `prefers-reduced-motion` ✅ |
| 动效 100–200ms | 120/180ms ✅ |

### 12.2 待补齐的项（按 HIG 原文要求）

| # | 差距 | HIG 依据 | 建议 |
|---|---|---|---|
| 1 | **按钮点击区 28px < 44pt** | 点击区至少 44×44 pt | 视觉高度可保持 28px，用伪元素把可点范围扩到 44px |
| 2 | 未响应 `prefers-contrast` | 自定义色需 increased contrast 变体 | 加 `@media (prefers-contrast: more)` 提升边框/文字对比 |
| 3 | 未响应 Reduce Transparency | 开启后材质应退化 | 加 `@media (prefers-reduced-transparency)` 回退到实色背景 |
| 4 | 无 Light 主题 | 自定义颜色需 light/dark 两套 | 当前仅深色；要么补 light，要么在设置里说明仅深色 |
| 5 | 缺 hover 光标反馈 | 指针悬停需传达可交互性 | 可交互项统一 `cursor: pointer` |
| 6 | 未用标题栏融合 | macOS 侧栏应用惯例 | `titleBarStyle: Overlay` 让侧栏顶到交通灯行（改动较大） |
| 7 | 省略号约定 | 打开新视图的按钮标题加 … | 如「浏览…」「高级设置…」 |

### 12.3 有意偏离及理由

| 偏离 | 理由 |
|---|---|
| 品牌紫作主色而非系统蓝 | HIG 允许自定义 accent color，识别度优先 |
| 保留极光渐变 | 品牌氛围，已压到 6/5/3% 不保证不干扰阅读 |
| 不做 Liquid Glass | 该材质依赖 Apple 平台新 API，Tauri/WebView 无法完整实现；且会牺牲 Win/Linux 一致性 |
| 仅深色主题 | 产品定位为专业工具，与桌面客户端的深色一致；补 light 主题成本高于收益 |

---

## 附录 · 本项目实施清单

```
✅ 已完成（9 项纯 CSS + 1 项系统材质）
 1. 字体栈 -apple-system 前置
 2. 正文 14 → 13px
 3. 圆角 16/14 → 12/10，按钮 10 → 6
 4. 按钮 min-height 28px（待补 44pt 点击区）
 5. :focus-visible 焦点环
 6. prefers-reduced-motion
 7. tabular-nums 数字对齐
 8. 语义色对齐 systemGreen/Red/Yellow/Blue
 9. 光晕 13% → 10% → 6/5/3%
10. 系统材质 windowEffects: sidebar

⬜ 待做（按优先级）
 1. 按钮 44pt 点击区（伪元素扩大，不改视觉）
 2. prefers-contrast 高对比适配
 3. prefers-reduced-transparency 实色回退
 4. titleBarStyle: Overlay（侧栏顶到交通灯）
 5. 按钮标题省略号约定
```
