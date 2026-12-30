# WorkBuddy 账户中枢

本机管理 WorkBuddy 账户、查看余额、扫码添加并切换登录身份。个人积分和企业信用分开展示。登录、额度和签到使用官方网络接口，账户快照与备份保存在本机。

**切换前请保存工作。** 切换会重启 WorkBuddy。默认开启会话跟随，可能搬移会话和自动化归属；可在确认框中按次关闭，或在偏好设置中更改默认值。

### 0.12.2 工作台

- 官方拒绝登录时显示「登录失效」，可在「需登录」逐个重登。扫码账户和身份类型必须与目标一致，否则不写入；若扫码不返回企业身份，请在官方客户端选择对应企业，再保存登录态。

- 余额逐个显示，当前账户先查。行末刷新单个账户，「待处理」可仅重试失败项。
- 点击账户名添加本机备注或对比当前账户。新增七天内到期、有余额无异常、查询失败筛选。会话支持按 ID 搜索。

- 「全部账户」支持本机别名、标签、星标、类型筛选、余额与到期排序。点击账户进入详情。
- 「待处理」汇总登录异常、缺少快照和临期积分。「已保存」只代表有登录快照，不代表在线验证通过。
- 「用量分析」按日期、模型和账户查看本地 Token 用量。「备份与恢复」查看历史和还原已移除的账户。
- 「会话管理」支持历史筛选、导出、关联、复制和 AI 记忆。「模型与连接」管理自定义 API 和本机网关。
- 「账户维护」包含登录检查、续期、通知与额度明细。「签到与成长」提供签到、任务、旅行与能量操作。「客户端与诊断」提供安装状态、手动修复和操作记录。
- 隐私模式隐藏账户名、会话标题和记忆正文，不隐藏余额或扫码二维码。
- 开发验证：在 `tauri-app` 执行 `npm ci`、`node tests/workspace.mjs`（需要 Chrome 或 Chromium），以及 `cargo test --manifest-path src-tauri/Cargo.toml --workspace --lib --bins --locked`。

[![GitHub](https://img.shields.io/badge/GitHub-xmgzxmgz%2Fworkbuddy--account--hub-blue?logo=github)](https://github.com/xmgzxmgz/workbuddy-account-hub)
[![Tauri 2](https://img.shields.io/badge/Framework-Tauri%202-blueviolet)](https://tauri.app/)
[![Rust](https://img.shields.io/badge/Backend-Rust-orange)](https://www.rust-lang.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)

> ⚠️ **安全声明**：本应用只读取你本机 WorkBuddy 客户端已保存的登录态（`workbuddy-desktop.info`），
> 不会向你索取账号密码，也不会把任何凭证上传到除官方接口以外的第三方。
> **请只在自己信任的机器上运行，并不要把包含登录态的文件提交到任何仓库。**

---

## 工作台预览

![账户列表，使用演示数据](docs/images/workspace-0121.png)

[原 100 问逐项复核](docs/audit-100.md) · [同类工具 100 项评估](docs/comparison-100.md) · [版本记录](CHANGELOG.md)

## 安装

从 [Releases](https://github.com/xmgzxmgz/workbuddy-account-hub/releases/latest) 选择对应平台的安装包。Windows 需要 WebView2，Linux 需要 WebKitGTK 4.1。macOS 提供 Apple Silicon 版本，使用本机临时签名，未公证。建议先备份账户库，核对下载文件的 SHA-256。

### 从源码构建

```bash
# 1. 克隆
git clone https://github.com/xmgzxmgz/workbuddy-account-hub.git
cd workbuddy-account-hub

# 2. 安装前端依赖（仅用于 tauri build）
cd tauri-app
npm install

# 3. 打包（首次下载 Rust crate 并编译，macOS / Windows 通用）
npx tauri build
# 产物：tauri-app/src-tauri/target/release/bundle/...
#   macOS → bundle/macos/*.app / *.dmg；Windows → bundle/nsis/*.exe
```

### macOS 本地发布（维护者用）

```bash
./scripts/release-mac.sh            # 构建 + 补传到当前 tag 的 Release
./scripts/release-mac.sh v0.7.10    # 指定 tag
./scripts/release-mac.sh --install  # 构建 + 补传 + 装到 /Applications
```

---

## 快速上手

1. 在「全部账户」保存当前登录态，或扫码添加已有账户。按状态和类型筛选，空格分隔多个搜索词。
2. 在「备份与恢复」核对备份日期和登录态。加密导出请妥善保管口令。
3. 切换前检查两边的对话数。目标已有会话时，切回可能一并迁移这些会话。
4. 「会话管理」筛选历史并导出；「账户维护」检查登录、额度和续期。「偏好设置」可调整默认跟随、密度和主题。

## 🔧 从源码构建（开发 / 二次开发）

> 本仓库为 Tauri 2 桌面应用，修改 Rust 或前端后需重新构建才能生效（前端资源内嵌 exe）。

### 前置要求
- Rust 工具链：`rustup` + `cargo`（<https://rustup.rs>）
- Node.js ≥ 20（仅前端依赖）
- Windows：系统 WebView2（通常已自带）；macOS：Xcode Command Line Tools

### 构建 / 运行
```bash
cd tauri-app
npm install            # 安装前端依赖（如需）
npm run tauri dev      # 开发模式（热重载前端，Rust 改动自动重编）
# 或打出安装包 / 便携版
npm run tauri build
```

### CI 自动构建（Windows + Linux）与 macOS 本地构建

仓库已配置 GitHub Actions（`.github/workflows/release.yml`），**推送 `v*` tag 即自动构建并发布 Windows / Linux 产物**：

```bash
git tag v0.12.2
git push origin main refs/tags/v0.12.2
# → Actions 自动跑 build-windows (nsis + 便携 zip) + build-linux (deb/AppImage)
# → 产物自动发布到 Releases
```

macOS 自 2026-12-01 起退出 CI（runner 计费倍率高、本地 M 系列更快），改由维护者本地构建补传：

```bash
./scripts/release-mac.sh            # 构建 + 补传到当前 tag 的 Release
```

> macOS 产物未公证，Apple Silicon 上若提示「无法验证开发者」，需在「系统设置 → 隐私与安全性」中手动允许。
> 也可在 GitHub 仓库 **Actions → Release Win / Linux → Run workflow** 手动触发。

---

## 切换原理与数据影响

切换会更新本机登录记录。会话是否随账户变化，取决于切换选项和目标版本。

### 1. WorkBuddy 的会话存在哪里，怎么和账号绑定

WorkBuddy 把每个账号的对话历史存在本机一个**会话数据库**里（`~/.workbuddy/workbuddy.db` 的 `sessions` 表）。
关键在于：**每条会话都带有自己的账号 uid**（即登录态 token 里的 `sub`）。WorkBuddy 启动后以当前登录账号的 uid 查询，只显示「当前登录账号」名下的会话——各账号的对话天然按 uid 隔离。

### 2. 中枢切换时到底改了什么

切换命令 `switch_account` 更新登录身份并重启客户端。个人版和企业版以完整账户键区分。

- 关闭会话跟随：不请求搬移会话归属。
- 开启会话跟随：可能改写 `workbuddy.db` 中的会话与自动化归属，原账号不再显示已搬移的会话。国际版目标按复制方式处理。
- 请先保存未完成的工作。若切换后身份不符，请先核对客户端及本地备份，不要连续重试。

### 3. 置顶状态跟着账号走

切换登录态时，中枢会同步迁移渲染层（LevelDB）里按 uid 归属的**会话置顶状态**，兼容新旧 uid 格式——各账号的置顶布局互不串扰（v0.5.26–29 一系列修复的成果）。

### 4. 切走之前先自动备份（兜底）

为了防住极端情况，中枢在每次切换前，会先把「即将离开的账号」整份登录态 + `local_storage` 自动备份进本地保险库 `vault/<uid>/history/<时间戳>/`。
历史备份不保证包含所有会话数据。请在「备份与恢复」中核对备份时间和登录态是否包含在内。回收站还原用于已移除的账户，并非将数据库回滚到历史时间点。

### 5. 缺少快照

工作台将无快照的账户标为「未保存」。可在当前登录后手动保存，或重新扫码添加。

**结论**：无论你本机有 2 个还是 100 个账号，切换只平移「当前身份」，会话仓库始终不动——各账号对话独立、安全、可随时切回。

---

## 📡 接口说明

本应用仅调用 WorkBuddy **官方接口**（`copilot.tencent.com`），不连任何第三方服务。所有请求统一携带浏览器 User-Agent（官方网关会拦截非浏览器 UA 的 API 请求，返回 403「请求不合法」——这是本应用踩过并修复的坑，见 [CHANGELOG v0.5.35](CHANGELOG.md)）。

| 用途 | 方法 | 路径 |
| --- | --- | --- |
| 计费聚合 | POST | `/billing/meter/get-user-resource-summary` |
| 付费套餐明细 | POST | `/billing/meter/get-user-resource-paid-packages` |
| 免费/赠送/体验包明细 | POST | `/billing/meter/get-user-resource-free-packages` |
| 签到活动状态 | POST | `/billing/meter/checkin-activity-status` |
| 执行签到 | POST | `/billing/meter/daily-checkin` |
| 宠物能量余额 | GET | `/activity/growth/energy` |
| 宠物盲盒配额 | GET | `/activity/growth/buddy/quota` |
| 抽盲盒 | POST | `/activity/growth/buddy/open` |
| 宠物旅行状态/配置/派出/领取 | GET/POST | `/activity/growth/buddy/travel/*` |

> 认证方式：`Authorization: Bearer <accessToken>` + `X-User-Id: <uid>`（与本机 WorkBuddy 客户端同一套登录态）。

---

## 🛠 技术架构

```
workbuddy-account-hub/
├── tauri-app/                  # Tauri 桌面应用（macOS / Windows / Linux）
│   ├── src/                    # 前端（HTML + JS，无框架，原生 WebView，内嵌 exe）
│   │   ├── index.html          # 账户工作台入口
│   │   ├── workspace.js / workspace.css
│   │   └── center.js           # 工具分页与操作
│   └── src-tauri/              # Rust workspace
│       ├── crates/wb_api/      # 官方接口封装（计费三接口/签到/能量盲盒/宠物旅行/模型/环境）
│       ├── crates/account_ops/ # 登录态扫描 / 快照 / 切换 / 置顶迁移 / 预检续期
│       ├── src/main.rs         # Tauri command 注册
│       └── tauri.conf.json
├── vault/                      # 本地数据快照（敏感，不提交）
└── docs/images/                # README 截图
```

> 早期 Python 版运维脚本（`detect.py` / `switch.py` / `vault.py`）与 JS 原型（`sync/`、`credits/`）
> 已于 v0.6.19 移除——它们的功能全部由 Rust 侧 `account_ops` / `wb_api` 重写并接管。

- **前端**：原生 JS + Tauri WebView，无 React/Vue 依赖（够用）
- **后端**：Rust workspace（`wb_api` 接口层 + `account_ops` 账户操作层）+ reqwest blocking + rustls-tls
- **打包**：`tauri build` + GitHub Actions 自动出 Win / Mac 产物
- **数据源**：本机登录态、`~/.workbuddy/models.json` 和 `workbuddy.db`。统计查询只读；会话跟随、复制、同步及手动修复可能修改数据库。
- **安全**：切换/快照/读写均在本地完成，不主动上传任何凭证

---

## 🔒 安全与隐私

- **本地优先**：所有数据读取与接口调用都发生在你本机
- **不打包凭证**：仓库 `.gitignore` 忽略 `*.info`、`vault/` 等可能含登录态的文件
- **脱敏显示**：分享屏幕前开启隐私模式。它不是访问控制，不隐藏余额和二维码。
- **登录态过期**：JWT 有效期以官方签发为准（当前约 60 天），失效后重新登录 WorkBuddy 客户端即可

---

## ❓ 常见问题

- **登录态失效（401）**：Token 过期或被踢下线，重新登录 WorkBuddy 客户端即可，App 自动读取新登录态。
- **额度显示「被网关拒绝」**：官方网关会拦截非浏览器 UA 的请求。v0.5.35 起已统一附加浏览器 UA 正常出数；若个别账号仍被拒，多为该账号自身权限问题。
- **额度数据与官方 dashboard 不一致**：官方 dashboard 只显示当前登录账号；本应用是每账号独立查询，数据更全。以官方页面为准可随时交叉验证。
- **宠物旅行**：在「签到与成长」刷新状态，到达后手动领取。
- **模型修改后未生效**：保存工作后，退出并重新打开 WorkBuddy。
- **Windows 路径问题**：若安装包在 Windows 上找不到登录态，请确认已用最新 Release（已做跨平台路径适配）。

---

## 📦 Releases

每次发布自动构建并附带：
- **Windows**（x64）：便携版 `.zip`（解压即用）+ 安装版 `.exe`（NSIS）
- **Linux**（x64）：`.deb` + `.AppImage`
- **macOS**（Apple Silicon）：`.dmg` + `.app.tar.gz`（维护者本地构建后补传，可能晚于 tag 几分钟）

前往 [Releases 页](https://github.com/xmgzxmgz/workbuddy-account-hub/releases) 查看。

---

## 📝 更新日志

完整版本历史见 [CHANGELOG.md](CHANGELOG.md)（v0.2.x → v0.5.35 全量记录）。

---

## 🙏 致谢

宠物自动探险功能的接口协议，与 [workbuddy-checkin-qinglong](https://github.com/xmgzxmgz/workbuddy-checkin-qinglong)
项目同步维护，感谢该领域社区用户的需求推动。

---

## 相关项目

- [workbuddy-checkin-qinglong](https://github.com/xmgzxmgz/workbuddy-checkin-qinglong) — 青龙面板版自动签到 + 宠物自动探险（纯 Python）
- [workbuddy-account-dashboard](https://github.com/xmgzxmgz/workbuddy-account-dashboard) — 同功能的网页版仪表盘

---

## 许可

MIT
