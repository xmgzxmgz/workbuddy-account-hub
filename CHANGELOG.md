# 更新日志（Changelog）

所有版本均按语义化演进记录；日期为对应 tag 的提交日期。
格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，倒序排列。

> 💡 发布产物来源（2026-12-01 起）：
> - **Windows**：GitHub Actions（`.exe` NSIS + 便携版 `.zip`）
> - **Linux**：8.27 自建 runner（`.deb` + `.AppImage`）
> - **macOS**：维护者本地构建后补传（`scripts/release-mac.sh`，`.dmg` + `.app.tar.gz`）
>
> 见 [Releases](https://github.com/xmgzxmgz/workbuddy-account-hub/releases)。

---

## v0.12.2（2026-12-30）- 余额诊断与定向重登

> 登录失效、读取受限和余额缺失分开展示。更新前请先备份。

- 个人与企业余额均保留官方鉴权失败状态。不再将缺失数据当成零，失败查询不覆盖上次有效缓存。
- 定向扫码核对完整账户键，身份不符不写入。替换前备份旧快照，保留原有加密格式。官方拒绝续期时仍需本人登录。
- rustls 更新至 0.23.49。保留 cookie 0.18.3 和 GTK3 的 glib 上游修补。
- [100 项测试与边界](https://github.com/xmgzxmgz/workbuddy-account-hub/blob/v0.12.2/docs/audit-100.md)
- macOS 仅 Apple Silicon，本机临时签名、未公证。请核对附件 SHA256SUMS.txt。

## v0.12.1（2026-12-30）- 账户加载与安全更新

> 先显示本机账户，余额逐个返回，查询期间可继续操作。更新前请先备份。

- 当前账户优先；单独刷新、失败重试、七天到期筛选、账户对比、本机备注与会话 ID 搜索。
- 提高浅色和深色对比，窄窗口保留警示。修正不限量排序、小备份容量及重试状态。
- rustls 0.23.46、cookie 0.18.3。GTK3 仍依赖 glib 0.18，随源码提供 0.18.5 并回移 gtk-rs-core #1343 修复。
- macOS 为 Apple Silicon 本机临时签名，未公证。下载后请核对 SHA256SUMS.txt。
- [100 问复核](https://github.com/xmgzxmgz/workbuddy-account-hub/blob/v0.12.1/docs/audit-100.md) · [100 项差异评估](https://github.com/xmgzxmgz/workbuddy-account-hub/blob/v0.12.1/docs/comparison-100.md)

## v0.12.0（2026-12-30）

从 v0.9.0 升级：这次发布包含 0.10 和 0.11 两个本地版本的工作台重构，移除旧版界面，保留扫码、备份、模型、签到与跨账户会话工具。

- 新图标、紧凑列表、组合搜索、待处理计数、临期及登录状态筛选。
- 切换前展示两边的会话数；同一 UID 的不同形态不搬移。国内版跟随会改变会话和任务归属，不需要时请取消勾选。
- 备份可按账户和登录态过滤，回收站独立分栏，导出增加口令复核。
- 会话支持按模型筛选、按 Token 排序。用量增加日均、峰值和按日明细。
- macOS 为本机临时签名，未公证。更新前建议先备份。安装包及校验值按平台构建进度补齐。

[100 个产品问题与验收条件](https://github.com/xmgzxmgz/workbuddy-account-hub/blob/v0.12.0/docs/review-100.md)

## v0.11.0（本地构建，未发布）

- 移除旧版页面和独立脚本。会话、模型、账户维护、签到与成长、诊断共 17 个分页统一在工作台内打开。
- 增加本机导出文件选择、会话搜索、切换归属核对、网关端口释放和工具分页回归测试。
- 普通切换不再执行全库修复。国内会话搬移使用事务；国际版按复制处理。取消读取账户时的历史清理。
- 修复同一 UID 多形态的登录标记和重复占位；macOS 退出被取消时不再强杀客户端。

## v0.10.0（本地构建，未发布）

- 新工作台：账户搜索与别名、星标、标签、最近切换、临期筛选、隐私模式、主题和按需加载的用量分析。
- 切换前确认会话跟随选项，切换后比对本机账户键。账户枚举、备份和切换移至后台线程。
- 企业信用不再回退到个人积分；无数据与零余额分别显示。
- 旧版进阶功能移到更多工具。取消启动时自动精简备份及自动宠物轮询。
- 新增 Playwright 工作台测试，保留旧版功能冒烟测试。

## v0.9.0（2026-12-30）— 🚀 OAuth 扫码登录（内嵌二维码）+ 多客户端 + 用量统计 + 会话关联

对标 workbuddy-shift / qoder-trae-workbuddy-switch 的四项能力全部落地：

### 1. OAuth 扫码登录（二维码内嵌在本应用）
- 后端 `wb_api::oauth`：`POST /v2/plugin/auth/state?platform=` → `GET /auth/token?state=` →
  `GET /login/account`（Bearer + X-Domain）；国内 `www.codebuddy.cn` / 国际 `www.workbuddy.ai`
- `account_ops::oauth_login_*`：会话状态机（10 分钟有效期）+ 轮询 + 快照入库
  （`vault/<uid>/snapshot/auth.info`，合并 allAccounts、归一 lastLogin / displayName）
- 前端：顶栏「扫码添加」→ 弹层内用 `qrcode-generator` 渲染 SVG 二维码 + 倒计时 + 2s 轮询 →
  成功提示并刷新列表。**不切换当前账号、不触碰现有登录态、零 refresh 调用**

### 2. 多客户端检测（只读概览）
- `clients_status`：WorkBuddy 国内版（完整支持）/ 国际版（`~/.workbuddy-ai`）/ CodeBuddy CLI
  (`~/.codebuddy`) / CodeBuddy IDE 国内版 & 国际版 / VS Code 插件（`tencent-cloud.coding-copilot`）/
  JetBrains 插件（`*coding-copilot*`）——安装状态、数据目录、当前账号、会话数、说明
- 入口：设置 →「多客户端」

### 3. 用量 / Token 统计（新增「统计」tab）
- 本地（默认，只读 workbuddy.db）：`session_usage` JOIN `sessions` → 总 Token / 有用量会话数 /
  按账号 / 按模型 / 每日趋势（7/30/90 天）/ Top 会话
- 官方积分（手动按钮）：`wb_api::billing` → `POST /billing/meter/get-user-request-usage`
  （X-Client-Platform: web / Origin / Referer）逐账号汇总 credit，结果缓存

### 4. 会话关联（跨账号同一会话同步）
- `session_links_scan`：扫描跨账号同标题（custom_title 优先）的会话副本候选
- `session_links_create/list/sync/delete`：关联组存 `vault/session_links.json`；
  比较各成员 updated_at / token 用量标「最新 / 落后 / 缺失」；
  同步 = 以 newest 为源更新 sessions 元数据（title/custom_title/updated_at/last_activity_at/
  model/status/space_id）+ session_usage（含 credit 明细）+ 会话缓存文件；写前自动备份

验证：cargo test 22 套件全过（新增 OAuth 快照合并、时间戳归一、端点选择等单测）、clippy 0；
本机冒烟：clients_status 7 项检测、usage_stats 30 天聚合、oauth start→poll→cancel 跑通。

---

## v0.8.0（2026-12-30）— 🚀 对标同类项目：待办 / 凭据归属 / 写操作总开关 / 自动回滚 / 登录页 / 导入导出 / 存储 / 更新 / 诊断

吸收 workbuddy-shift / qoder-trae-workbuddy-switch / ai-work-assistant 的可取做法：

1. **添加账号（登录页准备）**：`prepare_login_page` —— 先备份快照 → 优雅退出客户端 → 把活跃登录态移入
   `.trash`（不吊销服务端会话）→ 重开登录页；登录后点「保存当前登录态」即可
2. **凭据归属校验**：`credential-owner.json`（设备 id），续期前核对「凭据还归本机管」；
   快照保存时写入归属，非本机 vault 拒绝续期（`CREDENTIAL_NOT_OWNED`）
3. **写操作总开关**：`tools.json.allowWrites`（默认开）—— 关闭后签到/续期/探险/登录页准备等
   写操作命令统一返回 `WRITE_DISABLED`（只读模式）
4. **待办条**：`todo_list` 汇总「需要重新登录 / accessToken 将过期 / 快照 14 天未更新 / 客户端未运行」，
   侧边栏顶部展示（含 hint）
5. **切换后验失败自动回滚**：verify 线程检测到客户端身份未变/超时 → 原登录态写回 + 重启客户端，
   记 `rollback` 事件
6. **macOS 权限检测**：`macos_permissions` 检查完全磁盘访问 + `open_privacy_settings` 打开系统设置
7. **自动更新检查**：`check_update`（GitHub Releases latest vs 当前版本），启动时静默检查 + 手动按钮
8. **账号库导入导出**：`export_vault` / `import_vault`（口令派生 AES-256-GCM；导入不覆盖已有快照）
9. **请求节奏**：探测限速 800ms + 0~400ms 抖动
10. **存储管理**：`storage_report`（快照/历史/回收站/会话库/合计）+ `purge_trash`
11. **前端错误落盘**：window error/unhandledrejection → `~/.workbuddy-account-hub/frontend-errors.log`（200KB 轮转）
    （通知存档 100 条已有，未改）
12. 设置页新增「维护与工具」折叠区：上述按钮 + 写操作开关

新增单测：账号库导出/导入往返 + 错口令拒绝。cargo test 22 套件全过、clippy 0。
说明：OAuth 扫码直登、多客户端支持、会话关联、用量统计 属独立大功能，本次未含。

---

## v0.7.29（2026-12-30）— 🧹 十项优化：刷新源对齐 / 快照新鲜度 / 体检去副作用 / 诊断包 / 模块拆分

一次收掉 10 项代码与工程优化（对标社区 + 自家实测）：

1. **autoRenew 文案对齐单刷新源**：明确「客户端只刷当前号 / Hub 自动续期只刷非当前号 /
   青龙已隔离不刷新」；同号客户端在线时勿手动续期
2. **Hub → 青龙 token 同步脚本**：`scripts/sync_qinglong_tokens.py` + example
   `dump_plain_tokens`（离线解密、JWT 过期过滤、备份后 sudo 写入 token.json + env），
   解决青龙隔离后 token 过期无来源问题
3. **切换后验**：客户端起来后后台复读 auth 文件 uid，与目标一致记 `verify ok`，
   不一致/超时（最长 120s，兼容 5.13.x 慢启动）记 `verify` 失败事件
4. **快照新鲜度暴露**：`AccountInfo` 新增 `snapshot_age_ms` / `token_exp_ms`
5. **体检去副作用 + 限速**：AT 本地已过期直接短路判 expired（不发请求）；两次网络探测
   最小间隔 800ms
6. **拆分 `account_ops`**：置顶/leveldb 相关实现移出为 `pinning.rs` 模块（-265 行）
7. **新增单测**：`normalize_switch_doc` 3 条（lastLogin 归一 / displayName 补全 / 信封字节不变）
8. **前端超时统一**：`invokeWithTimeout` 默认 8s → 20s（core.js / main.js 同步）
9. **切回校验有效期**：目标快照 AT 已过期且无可用 RT → 明确拒绝；有 RT → 放行提示
10. **一键诊断包**：新命令 `diagnostic_bundle()`（版本/平台/进程/uid/登录态路径/at-rest/
    账号新鲜度/路径报告/最近事件）+ 设置页「一键诊断包」折叠区带复制按钮

验证：cargo test 22 套件全过（含新增 3 条）、clippy 0；同步脚本 dry-run + 实跑验证（7 个有效账号）。

---

## v0.7.28（2026-12-30）— 🔐 对标社区最新方案：切号原样写回 / lastLogin 归一 / displayName 补全

**背景**：官方 5.13.x 之后社区工具（workbuddy-shift 0.10.4、cc-switch 4.0.52、
workbuddy-hub 0.1.35、ai-work-assistant 3.9.16）踩出的新坑一次性吸收：

- **原样写回（workbuddy-shift 0.10.4）**：切换不再解密/重封 auth——目标快照的
  $wbEncrypted 信封逐字节写回，零重加密差异、零 HTTP 刷新，避免触发服务端
  token 重用检测（12153）。仅跨形态（明↔封）时才走解密/重封
- **lastLogin 归一（workbuddy-shift 0.10.2）**：客户端按 `accounts[]` 里
  `lastLogin=true` 的条目选当前账号；目标以外条目统一置 false，只留目标 true
- **displayName 补全（workbuddy-hub 0.1.35 / 5.13.2 SchemaError 10000）**：
  `displayName` 缺失/非 string|null 时补为 nickname（字符串）或 null

（Windows 进程名 WorkBuddy-app.exe 已由 v0.7.26 社区 PR 覆盖，本版不重复。）

**给用户的提醒（非代码）**：5.13.x 起同一账号 refresh token 只能在一处刷新——
客户端在用 / 青龙签到 / 手动续期，任一方刷新会让其余方 RT 失效（12153 吊销）。
青龙已改为刷新隔离（不自动 refresh，token 从账户中枢导入）。

验证：cargo test 22 套件全过、clippy 0。

---

## v0.7.27（2026-12-21）— 🚧 Windows 自定义安装位置：切换后客户端不重启（#17）

社区 @findloner 报告并附补丁：WorkBuddy 5.13.2 装在非默认位置（如 `E:\Program\WorkBuddy`）时，
点切换后登录态写入和会话跟随都正常，但客户端不回来。

**根因**：`workbuddy_exe()` 在 Windows 上只查 `WORKBUDDY_EXE` 环境变量与三个固定路径
（`%LOCALAPPDATA%\Programs\WorkBuddy`、`ProgramFiles`、`ProgramFiles(x86)`），自定义安装位置全部落空 →
退回 `cmd /c start "WorkBuddy"` 走系统关联，什么也没启动；返回值被 `let _ =` 忽略，界面无提示。

**修复**：
- `workbuddy_exe()`：在固定路径之前，用 `wb_api::client_arch()["install_root"]` 推导启动器 ——
  对 `<root>\versions` 做 `canonicalize`（跟随 junction 得到真实安装目录）再上跳一级并去掉 `\\?\` 前缀
  （启动器不接受经由 junction 路径启动：约 2 秒静默退出、不派生 `WorkBuddy-app.exe`）。
- `launch_workbuddy()`：`cmd /c start` 加上 `/D <启动器所在目录>`，与开始菜单快捷方式的工作目录一致。

**另一处（同 issue 建议）**：5.12+ 每次切换都弹「写回未验证——确认切换？」，且自动重试分支写死
`allowUnverifiedWrite: false`，重试会再撞一次。改为按客户端系列（`major.minor`）记住用户点过一次
「仍要切换」——同系列不再询问，跨系列（5.13 → 5.14）重新确认；记忆只在前端 localStorage，清掉站点数据
即恢复每次询问。

感谢 @findloner 🙌

---

## v0.7.26（2026-12-17）— 🚧 Windows 5.13+ 切换「假成功、客户端无反应」：GUI 进程缺 `$HOME` + 进程名不匹配

Windows 10/11 上 5.13.1 + 0.7.25 实测：点切换后 Hub 报成功，但 WorkBuddy 不退出、不重启，
账号仍是旧的。两个独立根因叠加：

**根因 1：新路径 `~\.workbuddy\auth\` 在 GUI 进程下解析成相对路径**
- `wb_api::auth_candidates()` 用 `$HOME` 拼 `~/.workbuddy/auth/workbuddy-desktop.info`，
  但 Explorer 启动的桌面 GUI 进程通常**没有** `$HOME`（只有 `$USERPROFILE`）→ 候选变成
  相对路径 `.workbuddy\auth\...` → 恒判不存在 → `active_auth_file()` 回退旧路径 →
  切换写进客户端 5.13+ 已不再读的 `%LOCALAPPDATA%\CodeBuddyExtension\...\auth\`。
- 修复：新增 `wb_api::home_dir()`（Windows 优先 `$USERPROFILE`、回退 `$HOME`），
  `auth_candidates` / `wb_enc`（at-rest-key、keyblob）/ `models` 统一改用。

**根因 2：进程检测/退出只认 `WorkBuddy.exe`，5.12+ 实际主进程是 `WorkBuddy-app.exe`**
- 启动器 `WorkBuddy.exe` 拉起 `versions/<ver>/WorkBuddy-app.exe` 后自行退出，进程表里只有
  `WorkBuddy-app.exe` → `is_workbuddy_running_windows()` 恒 false → 切换前不退出客户端、
  切换后也不重启（`if was_running { launch_workbuddy() }` 不执行）→ 界面毫无反应。
- `quit_workbuddy()` 的 `taskkill /IM WorkBuddy.exe /F` 同样杀不到任何进程。
- 修复：进程枚举匹配 `WorkBuddy.exe` 与 `WorkBuddy-app.exe`；taskkill 两个映像名都执行。

---

## v0.7.25（2026-12-14）— 🚧 Windows 三连修：整窗透视 / get_all 超时 / UI 冻结（#13 #14 #15）

社区 @change979666 一次提交三个高质量 issue（均附代码级根因与本机验证 diff），全部采纳：

**#13 整窗半透明透视底层窗口**：`sidebar` 窗口材质是 macOS 专属（NSVisualEffectView），
Windows 上 `transparent:true` + 全透明 CSS → 整窗透视。修复：按 UA 给 `html` 加 `win`
class，CSS 平台分支全部不透明化——**macOS 毛玻璃体验不变**（方向 A，贡献者实测补丁）。

**#14 get_all 超时 + UI 冻结**：
- `local_accounts` 目录统计加条目预算（`dir_size_capped` 1500），截断显示 `+`；
  实测 Windows 重度机器 `~/.workbuddy` 25.7 万文件，无预算递归 >8s
- `get_all` 改 `async + spawn_blocking`（同步命令在主线程执行会冻结整窗）
- leveldb 错误体可能含非 UTF-8：`add_pinned_session` 的 get/put 漏保护点统一换
  `leveldb_err_str`（#12 同坑不同位置）

**#15 取钥无缓存 + 前端超时过短**：
- `at_rest_key()` 加 `OnceLock` 进程内缓存——密钥是安装级机器密钥，进程内不变；
  Windows 每次取钥 spawn 官方 exe（0.2~0.5s），14 账号机器 get_all 链路累积超 5s
- 前端 `get_all` 超时 5000ms → 30000ms（已后台执行，不再冻结 UI）

另：README 自编译说明补 cmake 前置依赖（Windows 本机构建踩坑反馈）。

感谢 @change979666 🙌

---

## v0.7.24（2026-12-13）— 🚧 适配 5.13+ 登录态新路径 ~/.workbuddy/auth/（「切换不生效」终极根因）

**用户实测**：v0.7.22/v0.7.23 修复后切换仍不生效——客户端退出重启都正常执行了，
身份还是原账号。

**根因（本机铁证）**：客户端 5.13.1（2026-12-11 14:59 升级，`workbuddy-desktop.info.migrated`
标记 + Crashpad mtime 同刻）把登录态**迁到 `~/.workbuddy/auth/workbuddy-desktop.info`**
（accessToken 为 `$wbEncrypted` 信封）。Hub 的 `auth_candidates()` 只扫
`CodeBuddyExtension/Data/Public/auth/` 与 `~/.workbuddy/X/auth/`（子目录一层），
**独缺 `~/.workbuddy/auth/` 本身**——切换一直在写客户端根本不读的旧路径。
与开源同类工具完全一致（workbuddy-switch-tidy v1.0.19：「旧路径只读不再写入，
客户端只认新路径」；CC Switch issue #9649 同类栽坑）。

**改动（对标 workbuddy-switch-tidy v1.0.20 方案）**
- `auth_candidates()`（三平台）：显式加入 `~/.workbuddy/auth/workbuddy-desktop.info`
  与海外版 `~/.workbuddy-ai/auth/...`；`scan_auth_candidates` 支持候选目录自身
- `active_auth_file` 既有排序（精确名 > mtime）自动让新路径胜出，**零调用点改动**——
  读、写、备份、续期、体检全部跟随
- 信封写回管线已有（`was_sealed` → `seal_sensitive_fields`，at-rest 密钥已提取），
  本版无需新写
- 新增**写后回读校验**：写盘后回读 `account.uid` 与目标比对，不一致明确报错
  （防"写对文件但被并发覆盖"静默失效）
- `active_auth_file` 改为**新布局无条件优先**（存在即选，不再比 mtime）——切换工具写
  旧路径、客户端启动写新路径，mtime 交替领先（本机实测 23 秒就翻转一次），按新旧
  排序必然误判

验证：cargo test 22 套件全过、clippy 0 警告；本机实测新路径命中。

---

## v0.7.23（2026-12-13）— 🚧 macOS 写回竞态：切换「成功」但账号没换（实测根因）

**用户实测**：切换完成、对话搬迁成功，但客户端显示的还是原账号——「对话过去了，账号没过去」。

**根因（本机实测确认）**：macOS 上 WorkBuddy 主进程的 argv[0] 是**短名 `Electron`**（lsof
可见二进制全路径，但 `pgrep -f /Applications/WorkBuddy.app/Contents/MacOS/Electron`
永远匹配不到）。连锁后果：
1. `is_workbuddy_running()` 恒 false → 切换前**跳过退出客户端**
2. `quit_workbuddy()` 轮询第一拍就误判「已退出」立即返回——客户端其实还在优雅退出中（2~5s）
3. Hub 抢在客户端死透前写 auth.info + 搬会话
4. **垂死的客户端退出时把旧身份写回 auth.info**，覆盖 Hub 的写入；随后重启读回旧身份

→ 登录态「看似切换成功」，账号没换、会话却搬走了。v0.7.21 的 401 登出、v0.7.22 的
登记表收缩，都与这条竞态叠加放大。

**改动**
- 新增 `workbuddy_main_pids_macos()`：`lsof -t <二进制全路径>` 按 txt 段定位主进程
  PID，不依赖 argv 形态
- `is_workbuddy_running()`（macOS）：主 PID 为准，Helper 子进程（带全路径，pgrep 可
  匹配）作兜底
- `quit_workbuddy()`（macOS）：osascript 优雅退出 → 轮询 `kill -0` 确认主进程**死透**
  → 兜底对精确 PID SIGTERM → SIGKILL → lsof 终验，仍存活则明确报错中止切换

验证：cargo test 22 套件全过、clippy 0 警告；本机实测 pgrep 旧模式不命中而 lsof 命中。

---

## v0.7.22（2026-12-11）— 🚧 allAccounts 收缩止血（修复「账号列表越切越少」）

**用户实测**：账号登记表从 10 个被砍到 2 个，且切不回去——「账号不会过去」。

**根因**：官方客户端在强制登出（切进 RT 已吊销的号 → 401 → auth-loss-observer）
等场景会把 auth.info 顶层 `allAccounts` **收缩到只剩当前号**。Hub 切换写回
`switch_auth_to` 以这份被污染的实况为底合并——收缩随每次切换**持续传播**，
且无处恢复（备份里最全也只有 5 个，10 账号版本已被覆盖）。

**改动**
- 新增 `collect_vault_accounts`：扫描 vault 全部账号快照，汇总 allAccounts 条目
  （每快照的 account 段兜底），按 uid 去重、保留字段最全版本
- `switch_auth_to` 写回前并入：**只增不删**——缺失的补回，已有的保留实况
  （不覆盖更新的 lastLogin 等字段）
- 签名加 `vault` 参数，写回时收缩自动止血

**数据修复（已手工执行）**：从 53 份快照并集重建实况 allAccounts，9 个账号全部
找回（备份至 workbuddy-desktop.info.bak-allaccounts-*）。

验证：cargo test 全过、clippy 0 警告。

---

## v0.7.21（2026-12-11）— 🚧 体检探测失败不再盲放行（修复「切换后对话全消失」）

**用户实测**：切换「成功」，对话短暂出现，随即登录身份弹回原账号、对话列表清空。

**根因**：`guard_target` 体检只拦 `revoked` / `expired`，而探测请求有 5 种结果 ——
**WAF 403（本机已知：拦缺 UA 的 rustls）、429、网络异常都会返回 `state=error`**，
落到 `_` 分支只查本地熔断记录就放行。于是切到 RT 已吊销的号：后端写 auth.info 成功、
对话迁过去了，客户端一启动 refresh 401 → auth-loss-observer 强制登出 → 全清空。
体检在这条路径上形同虚设。

**改动**
- `guard_target`：`state=error` → 返回 `TARGET_PROBE_FAILED`，拒绝盲切
  （探测是一发只读请求，重试即可恢复；持续失败查网络/代理）
- 前端 `switchTo` 识别新前缀，弹「无法确认目标账号登录态 — 已拒绝盲切」
- 保留原熔断兜底：error 且已有连败记录时仍报 `TARGET_PAUSED`

**对用户数据的说明**：对话**没有丢** —— sessions 仍在库里（按真实归属存放），
「消失」只是登出态下客户端清空了视图。登录回健康账号即可看到。

验证：cargo test 22 套件全过、clippy 0、smoke 全过。

---

## v0.7.20（2026-12-11）— 🔧 定时任务归属对齐，切换后不再残留旧账号任务

用户反馈：切换后对话过去了，但「账号」没过去 —— 本机实测 `automations` 表有 9 条
挂在 `5995e421`（RT 已被吊销的废账号）名下，客户端按当前 uid 过滤后这批任务全部不可见。

**根因**：`migrate_sessions_user_id()` 只迁**当时切换源账号**名下的任务
（`WHERE owner_user_id = from_uid`）。历史残留 —— 比如某个号从没当过切换源、
或登录态直接被外部换掉 —— 会永远挂在原 uid 下，没有任何路径能碰它。

**改动**
- 数据修复：本机 9 条已迁到当前号（先备份 `workbuddy.db.bak-*`）
- `repair_spaces()` 新增第 1.5 步：`UPDATE automations SET owner_user_id = ?1
  WHERE owner_user_id != ?1`（宽语义，与 spaces 归属对齐保持一致 ——
  本工具是「一人多号、一次激活一个」，任务全归当前号符合预期）
- 切换成功摘要新增「任务归位 N」
- 修正 PR #12 引入的 2 处 clippy（`(&*e)` 多余借用）

验证：cargo test 22 套件全过、clippy 0。

---

## v0.7.19（2026-12-11）— 🔗 分组空间随会话一起迁移

issue #10 现象二：切换后 `sessions` 归到新账号，但 `spaces` 全挂在旧 uid 下。
客户端渲染分组时按当前 uid 过滤 → 分组下拉恒空、带 `space_id` 的会话在分组视图里看不到，
用户感知就是「切换了但对话没带过来」。

**为什么之前没修**：`repair_spaces()` 确实会改 `spaces.user_id`，但它只在
`switch_account` **成功返回后**才调用。而 v0.7.15~17 的切换在前端就抛
`ReferenceError`（见 v0.7.18），后端压根没执行 → `repair_spaces` 也从未跑过。
所以现象二的根因其实是现象一的连锁反应。

**改动**
- `migrate_sessions_user_id()` 新增 `UPDATE spaces SET user_id = ?1 WHERE user_id = ?2`
  —— 与 sessions 同口径，只转本账号名下的分组，不会误抢其他账号的空间
  （`repair_spaces()` 的语义更宽：把所有活跃 space 全归当前 uid，两者互补而非替代）
- 修正 PR #12 引入的 2 处 clippy（`(&*e)` 多余借用）

**注意**：issue 报告的环境里那 22 个分组属于旧账号，升级到本版后**需要再切换一次**才会迁移过去
（迁移发生在切换动作里）。已经错位的历史数据不会自动修复。

验证：cargo test 22 套件全过、clippy 0。

---

## v0.7.18（2026-12-11）— 🐞 修 5.12+ 客户端切换账号必抛 `ReferenceError: migrate is not defined`

**Windows/macOS 上的 WorkBuddy 5.12+（双层架构）切换账号 100% 失败**，toast 恒为
`切换失败: ReferenceError: migrate is not defined`，后端 `switch_account` 从未被调用
（客户端不重启、`auth.info` 不变、会话与分组都不跟着走）。

### 根因
`render.js` 的 `switchTo()` 里，`const migrate` 声明在 `try` **块内**，而
`UNVERIFIED_WRITE`（5.12+ 必走）的重试 invoke 在 `catch` **块内**引用它。
块级作用域不能跨块 → 用户一点「仍要切换」就抛 `ReferenceError`，第二次 invoke
在求值入参时就炸了。

v0.7.5 的 CI 用例 mock 永远返回成功，从来没进过 catch 分支，所以这个错误
一路漏到发版；5.9.x 等旧客户端不走该分支，维护者本地也复现不出来。

### 改动
| 文件 | 改动 |
|---|---|
| `tauri-app/src/render.js` | `const migrate` 提升到 `try` 外（catch 分支可见），并补注释说明作用域约束 |
| `tauri-app/tests/smoke.mjs` | 新增场景：mock 首次抛 `UNVERIFIED_WRITE:5.12.3\|…` → 断言确认后**确实发出**第二次 invoke，且 `allowUnverifiedWrite:true` / `migrateSessions:true` |

### 已验证
- 用桩跑 `switchTo('BBB')`：修复前 `switch_account` 只被调用 1 次 + toast 报
  `ReferenceError`；修复后 2 次，第二次 `{allowUnverifiedWrite:true, migrateSessions:true}`
- 无头 Chromium 跑 `tests/smoke.mjs`：`SWITCH=ok` 且 `SWITCH_RETRY=ok`

---

## v0.7.17（2026-12-11）— 🛡 官方 5.12.3「切号后自动退出登录」修复

**现象**：切到 A 号正常，再从 A 切到 B，B 起来几秒就弹「登录已过期」，而且**其他账号也跟着掉登录**。

**根因（实测证据）**：官方 5.12.3 新增 `auth-loss-observer`（daemon.auth），
任何一次业务请求返回 `category=auth` 都直接判 `confirmed_expiry` → 立即强制登出，
并在 auth 目录写 `<auth>.info.logout-origin.json`：

```json
{"reason":"session_expired","intent":"unexpected","trigger":"renderer.auth_expired",
 "evidence":{"signal.kind":"confirmed_expiry"},"process":"workbuddy-daemon"}
```

它把「auth.info 被外部整份替换」识别成「当前会话被顶掉」，于是：
1. 清空本地登录态并弹过期框；
2. 更狠的是调 `/v2/auth/logout`（`revokeServerSession: true`）把**被杀掉的那个会话**吊销 ——
   实测另一个号的 refreshToken 直接变成 `invalid_grant: refresh token revoked`。

同时新版把 `allAccounts` 登记表收缩到「只剩当前账号」，所以 UI 上其他账号集体消失。

**修复**
| 项 | 做法 |
|---|---|
| 清理时机 | `clean_auth_sidecars()` 提到 `launch_workbuddy()` **之前**（旧实现是先启动后删 → 竞态，客户端第一眼就读到旧 identity） |
| 清理范围 | `.observation.json`（5.12 起带 origin hash 后缀）、`.logout-origin.json`、`.logged-out`（见 workbuddy-switch#138）、`.tmp` 残留 |
| refresh 防抖 | 写回时把 `auth.lastRefreshTime` 对齐到现在，客户端启动不再 1 秒内抢 refresh（RT 若已失效，那次 401 会立刻登出） |
| 切换提示 | 明确报「已清理 N 份旧会话标记」 |

**仍需注意（架构限制）**：文件替换式切换对上「revoke 服务端会话」这个机制本质上是打补丁。
社区验证过的彻底做法是**换目录不换文件**（auth 目录做成 symlink 指向 `auth-store/<账号>/`），
让客户端看到的始终是「没变过的目录」。后续考虑迁移。

**配套**：`repair-workbuddy-accounts.sh` 重建 allAccounts 登记表（只动登记表，不动 token）。

---

## v0.7.16（2026-12-07）— 🐧 正式支持 Linux（社区 PR #9）

**此前中枢只能跑 macOS/Windows**：Linux 版 WorkBuddy 客户端的登录态根本识别不到，
额度查询、签到、切换账号全部失效。这个版本补齐了这块。

来源：[@magisk317](https://github.com/magisk317) 的 PR #9（+389/-15，7 文件）。

### 用户能感知到的
- Linux 下能识别登录态（**flatpak** 与官方 deb/rpm 原生安装两种形态都支持）
- 额度查询、签到、切换账号、备份等全部功能可用
- token 过期后自动续期，不再莫名「获取账号信息失败」
- 每个 Release 附带 Linux 包（deb + AppImage）

### 技术要点
| 项 | 做法 |
|---|---|
| 登录态路径 | flatpak `~/.var/app/com.tencent.WorkBuddy/...` 与原生 `~/.local/share/CodeBuddyExtension/...`（作者逆向 app.asar 确认官方 productCredentials 路径） |
| TLS 后端 | Linux 用 `rustls-tls-native-roots`（纯 rustls + 系统证书库），去掉 reqwest 拖进的 openssl-sys 系统依赖；**macOS/Windows 保持 native-tls 不变** |
| 进程管理 | flatpak 用 `flatpak ps/kill/run`，原生用 pkill；均精确匹配避免误杀 Hub 自身 |
| 单实例锁 | 按 XDG 惯例落 `~/.local/share`，不照搬 macOS 的 Library 布局 |
| 自动续期 | 支持 sealed auth files |

### 合并后本仓库的清理
- `WB_LINUX_FLATPAK_ID` 补 `#[cfg(target_os="linux")]`（否则 macOS/Windows 编译报 dead_code；
  `WB_LINUX_EXE` 不能加，有非守卫调用点）
- wb_api 的 `let-else` 改 `?`；account_ops redundant closure 清掉

验证：`cargo test --workspace` 22 套件全过、`cargo clippy --workspace` 0 warning。

- bump 0.7.15 → 0.7.16

---

## v0.7.15（2026-12-02）— 🌏 切到国际版改为「复制」会话，切回国内照常可见

**问题**：原来的会话跟随是【搬移】（`UPDATE sessions SET user_id=目标 WHERE user_id=源`）。
从国内切到国际版后，这批对话属于国际 uid，**切回国内再也看不到**。

**为什么国际版必须特殊处理**：国内（workbuddy.cn → copilot.tencent.com）与国际
（workbuddy.ai / codebuddy.ai → www.workbuddy.ai）是**两套互不通用的网关**，
用户常见诉求是「带历史去国际版看看，之后还要切回国内」——搬移语义直接堵死这条路。

**改动**
- 新增 `copy_sessions_in_db(db, from, to)`：`INSERT ... SELECT` 复制一行副本（新 UUID v4 +
  目标 uid），**源行一行不动**；同时复制 `space-history/conversations/<id>.json` 正文缓存
- 新增 `account_region(vault, key)`：读快照 `auth.domain` 判断国内/国际
- `switch_account_full`：目标为国际版 → 走复制；其余沿用原搬移逻辑
- 切换提示按语义区分：「已复制会话 N 条（源账号一行未动）」vs「搬迁 N 条」
- 设置页「切换语义」补一行说明

**为什么不解决成可逆搬移**：搬两次之后国际版的**原生会话**也会被搬回国内，归属彻底混淆、
无法再区分原本属于谁。复制不产生这个问题（代价是会话条数按副本累加）。

**测试**：新增 `tests/copy_sessions.rs` 6 个用例（源数据不动 / 新 id / 字段保真 / 同 uid no-op /
库缺失 / 多次复制累加），全绿；全量 23 套件通过，clippy 0。

- bump 0.7.13 → 0.7.15

---

## v0.7.13（2026-12-01）— 🔬 Linux 自建 runner 实测结论：跨境网络不可用

**8.27 上把 self-hosted runner 完整搭起来了，但结论是「这个网络环境不支持」。**

已完成的（资产全部保留，将来上 Gitea 内网 CI 可直接复用）：
- runner 容器 `gha-hub`（`hub-builder:latest` 4.2G）
- 环境：Rust 1.100.1 / Node 20.18.1 / webkit2gtk-4.1 / cmake / clang
- 国内源全配：rust=清华 TUNA（rsproxy 的 rustup dist 会 504）、crates=清华、npm=npmmirror
- 看门狗 cron（每 5 分钟检测掉线自动重启）

**为什么放弃**
| 实测项 | 结果 |
|---|---|
| 8.27 → github.com | 200 但 **2.5s**（跨境） |
| 长连接稳定性 | **每几分钟断一次**，重启后 3 分钟又 offline |
| job 派发 | runner offline → job 永远 `queued` |
| 已修问题 | labels 大小写（`Linux`≠`linux`）、git insteadOf 劫持 https、cargo 残留占锁、cmake 缺失 |

**GitHub 的 job 派发是长轮询**，2.5 秒延迟 + 间歇超时撑不住。这不是配置问题，是链路问题。

**决定**：Linux 回到 GitHub hosted runner（public 免费、稳定）。
真正的自建方案是 **Gitea + act_runner 全内网**（代码镜像同步过去），没有跨境长连接问题。
8.27 的所有准备工作在那个方案下直接可用。

---

## v0.7.11（2026-12-01）— 🏗 Linux 构建迁到自建 runner（8.27）

**背景**：macOS 已改本地构建（`scripts/release-mac.sh`），这次把 Linux 也搬到内网机器。

**8.27（10.194.8.27）实测**：Ubuntu 22.04 / **32 核 AMD EPYC** / **62G 内存** /
97G 系统盘 + 492G 数据盘（`/data` 剩 314G）。
本身是 KVM 虚拟机且**无 `/dev/kvm`（嵌套虚拟化未开）→ Windows VM 方案不可行**，
Windows 继续用 GitHub runner（本地没有 Windows 环境）。

**落地**
- GitHub Actions self-hosted runner `hub-builder`（容器 `gha-hub`，`--restart unless-stopped`）
- 专用镜像 `hub-builder:latest`（4.2G）：Rust 1.100.1 + Node 20.18.1 + webkit2gtk-4.1 + patchelf
- 跨境慢 → 全走国内源：apt 直连够快（3MB/s）/ rust 用**清华 TUNA**（rsproxy 的 rustup dist 会 504）
  / crates 用 rsproxy sparse / npm 用 npmmirror
- workflow 新增 `build-linux`：`runs-on: [self-hosted, linux, x64, hub]`，产出 deb + AppImage

**为什么不换 Gitea**：代码仍在 GitHub，self-hosted runner 是官方支持、零迁移成本。
Gitea + act_runner 适合「代码也要自托管」，需要时再上。

**平台能力边界（诚实记录）**
| 端 | 现状 |
|---|---|
| Linux | ✅ 8.27 自建（本版起） |
| Windows | ✅ GitHub runner（8.27 无嵌套虚拟化，跑不了 Windows VM） |
| macOS | ✅ 维护者本地 |
| Android | ⏳ 8.27 已具备条件（SDK/NDK 待装），Tauri 2 支持 |
| 鸿蒙 | ⚠️ Tauri 不支持，需 ArkTS 重写 UI，只能提供构建环境 |

- bump 0.7.10 → 0.7.11

---

## v0.7.10（2026-12-01）— 🎯 当前登录的账号不再被误判「无法获取登录信息」

**用户报告：当前登录的 xmgz，Hub 显示无法获取登录信息，但客户端实际是登录着的。**

**根因（实测）**
```
当前登录态 AT hash  4e1bf76d376f  ← 活（14:22 刚刷新，JWT 剩 28 天）
vault 快照   AT hash  51da045c63f5  ← 11-07 的旧 token，服务端已吊销
当前 sessionState aa6711c2  vs  快照 ef20e49d
```
Hub 查额度 / 预检 / 切换体检**全部读快照**，而快照是历史文件。
用户只要在官方客户端重新登录过，快照就永久 401 —— 于是自己的号显示失败。

**两处修复**

1. **当前账号优先用实况文件**：新增 `login_for_account()` —— `a.current == true` 时读
   `workbuddy-desktop.info` 本体（并校验 uid 匹配，防止切换瞬间读到别的号），否则才读快照。
   应用到 `preflight_accounts` / `quota_all` / `guard_target` 三处。
2. **启动自动同步快照**：`sync_current_snapshot()` —— 当前登录态是唯一真相，
   快照 token 与实况不一致时自动覆盖。**这修掉了「切走 → 再切回」必掉登录的死循环**：
   以前切回来写的是几天前的旧 token，现在永远是最新的。

**验证**
- `sync_current_snapshot` → true（快照已刷新）
- 预检当前账号：`state=ok http=200`（原 revoked/401）✓

- bump 0.7.9 → 0.7.10

---

## v0.7.9（2026-12-01）— 🔁 切换瞬时失败自动重试

今天 09:54 的真实案例：`WorkBuddy 未能完全退出，已中止切换（请手动关闭后重试）`。
客户端退出要几秒，这个瞬时失败不该让用户手动关客户端再点一次。

现在：切号遇到「未能完全退出」类错误 → 等 3 秒自动重试一次 → 成功则正常提示
（并记一条事件）；仍失败才报错。`__switchRetried` 保证只重试一次，不会循环。

**关于渠道池的取舍说明**
Manager 用了 `priority + weight + 自动禁用 + 故障转移`（API 网关需要自动选号）。
但 Hub 是**人主动选账号切换**，不是请求自动路由——优先级/权重/自动转移到这里
反而制造意外（你点 A，它给你 B）。所以只取「失败重试」这一条真正适用的。

- bump 0.7.8 → 0.7.9

---

## v0.7.8（2026-12-01）— 🔍 可观测 + 契约自检（官方改结构早发现）

**两项工程能力补齐**（思路来自 WorkBuddy Manager 的 request_logs 与 DeepSeek 的能力探测）

**1）结构化事件日志** `vault/events.jsonl`
此前「账号怎么了」只能现场跑测试——结论用完即弃。现在每次 `switch` / `probe` 落一行
`{ts, op, key, ok, http, ms, err}`，可统计「这个账号一周失败几次」「切换平均耗时」。
超过 5000 行自动滚动保留 2000。健康 tab 新增事件列表（点刷新加载）。

**2）契约自检** `contract_check()`
官方一年加了四个机制（spaces 归并 5.11.2 / accounts 数组 / observation.json / 双层启动 5.12+），
Hub 全是**事后追**——等用户切号掉登录才发现，太晚。

自检不看版本号，只断言「我们依赖的结构还在」：
- auth.info 五个必需字段（accessToken/refreshToken/expiresAt×2/account.uid）
- workbuddy.db 的 `sessions.user_id` 列、automations/spaces 表
- 客户端启动架构（双层是否定位到 app.exe）
- observation.json 是否存在（新机制预警）

启动 12 秒后自动跑一次，**有问题直接进待处理清单**（不打断使用）。
官方下次改结构 → 你开机就看到红点，而不是某天切号突然掉登录。

- bump 0.7.7 → 0.7.8

---

## v0.7.7（2026-12-01）— 📦 备份瘦身 58%（稀疏复制 + 内容寻址去重）

**实测发现：备份里 96% 是可再生数据。**

单份快照 28MB 的构成：

    workbuddy.db  21MB ─┬─ automation_runs 19.5MB  ← 93%，纯运行日志
                        └─ sessions         0.69MB ← 真正值钱的对话
    local_storage 6.5MB ← entry_<md5>.info 缓存
    auth.info      12KB

**三处优化（思路来自 DeepSeek PagedAttention 的稀疏/共享）**

1. **db 稀疏复制**：备份时裁掉 `automation_runs`（保留最近 50 条供排障）后 VACUUM。
   21MB → 3.5MB（-83%），`integrity_check=ok`，sessions/automations/spaces 全部保留。
2. **local_storage 内容寻址去重**：官方把条目存成 `entry_<md5>.info` —— **文件名即内容哈希**，
   同名必同内容。用硬链接共享 inode，磁盘只算一份（实测 4 个账号的同名条目 inode 一致）。
   思路同 rsync `--link-dest`：不改内容不改路径，只让重复数据占一块盘。
   ⚠️ 安全顺序：先 link 到临时名再原子 rename —— 绝不能"先删后链"（链接失败会丢备份）。
3. **历史份数 20 → 5**：db 瘦身后每份仍有 10MB（local_storage 占大头且不可裁），
   20 份 × 9 账号估算上限 1.8GB。留 5 份足够回滚。

**实测效果：435MB → 183MB（-58%）**，UI 工具页新增「立即瘦身」按钮，启动 8 秒后自动跑一次（幂等）。

- bump 0.7.6 → 0.7.7

---

## v0.7.6（2026-12-01）— 🛡 切换不再掉登录态（借鉴 WorkBuddy Manager 的账号状态机）

**用户报告：切换账号会自动掉登录态。**

**根因（实测取证，非推测）**
逐账号打只读接口验证 10 份快照：**4 份 HTTP 401 已被服务端吊销**（4c6af085 个人/企业、
5995e421、eb2b8f26 企业），5 份 200 正常，2 份无快照。
官方是单会话策略——任何一次重新登录都会吊销旧 session 的全部 token：

    4c6af085 快照(11-07) sessionState = ef20e49d   ← 已死
    4c6af085 当前(14:22) sessionState = aa6711c2   ← 重新登录过

Hub 写回的是快照里的死 token → 客户端校验 401 → 直接掉登录。

**借鉴 WorkBuddy Manager 的 `account_risk_events` 设计（本版核心）**
Manager 把风控做成状态机而非一次性判定，四个字段值得学：
`failures`（连续失败计数）/ `pause_until`（熔断窗口）/ `needs_review`（待复核）/ `http_status`。
Hub 原本每次现场 preflight、结论用完即弃，所以切换照样写回死 token。

落地为 `vault/account_state.json` + `guard_target()`：
- **切换前体检目标账号**：现场探测一次（只读），401 直接拒绝并说明怎么修
  （新错误前缀 `TARGET_REVOKED` / `TARGET_PAUSED` / `TARGET_NO_LOGIN`）
- **连续 3 次失败 → 熔断 30 分钟**，期间拒绝自动尝试，避免反复糟蹋同一账号
- **`needs_review` 标记** + 预检结果自动落盘（不再用完即弃）
- 侧栏健康点改读状态机：吊销显示红点，熔断中显示剩余分钟数

**同时修官方 5.11.x 新增机制**：`workbuddy-desktop.info.<hash>.observation.json`
（`{sessionId, identity, active}`）——Hub 写回 auth.info 却不动它，客户端可能因 identity
不符判"登录异常"。切换时删除该文件，让客户端按新登录态自行重建（走官方路径最稳）。

**顺带修 v0.7.0 的错误整理**：`tests/manual/*.rs` 被 cargo 忽略（只认 tests/ 顶层），
9 个手动脚本等于彻底失效。已移回顶层并加 `_manual` 后缀 —— CI 实跑测试 21 套件。

**验证（真实数据）**
- `4c6af085`（401）→ `check_target_health` 返回 TARGET_REVOKED ✓ 拒绝
- `763ec1d8` 企业（200）→ 放行 ✓
- 冒烟 8/8 + 递归哨兵 + switchTo 参数断言全绿

- bump 0.7.5 → 0.7.6

---

## v0.7.5（2026-12-01）— 🔥 严重回归修复：切换账号完全失效（栈溢出）

**用户报告：升级后无法切换账号。**

**根因 1（致命）：NotifyCenter 无限互递归**
v0.7.2 我给 `updateBadge()` 加了 `this.renderIssues()`，而 `renderIssues()` 末尾又调
`this.updateBadge()`：`updateBadge → renderIssues → updateBadge → …` 无限递归。
`push()` → `save()` → `updateBadge()` 是每条 toast 的必经路径，于是：

- 任何 toast（含 `switchTo` 第一行的"正在切换…"）立即 `RangeError: Maximum call stack size exceeded`
- `switchTo` 抛错 → 被 catch → 再 toast"切换失败" → 再次爆栈
- 结果：点切换毫无反应，整条通知链路瘫痪

真实数据佐证（localStorage 通知）：`查询全部额度失败: RangeError: Maximum call stack size exceeded.`

**根因 2：switchTo 漏传 migrateSessions**
v0.7.0 改前端时那次替换静默失败（代码在 render.js，脚本却改的 main.js），
`{ uid, allowUnverifiedWrite: false }` 从未带上 `migrateSessions` → 后端
`unwrap_or(false)` 恒 false → **v0.7.1 声明的"会话跟随默认开启"实际从未生效**。

**修复**
- `updateBadge()` 去掉 `renderIssues()` 调用；递归方向改为单向 `save → updateBadge → list`
- `switchTo` 补 `const migrate = !!toolsCfg().migrateSessions` 并传入两个 invoke 分支
- 排除其余递归可能：穷举 NotifyCenter 全部 10 个方法的 this 调用图，确认无环

**测试补强（这次的真正教训）**
v0.7.0~0.7.4 的冒烟只断言"函数存在 + tab 有面板"，对**交互链路零覆盖**，所以递归炸弹和
漏参数都能连过五个版本。新增两项断言：
1. `NotifyCenter.push × 20` 不得抛错（递归哨兵）
2. mock IPC 跑真实 `switchTo('BBB')`，断言 IPC 参数含 `uid/allowUnverifiedWrite/migrateSessions`

- bump 0.7.4 → 0.7.5

---

## v0.7.4（2026-11-30）— 🧹 遗留三连清（截图重生 / manual 说明 / 趋势与通知架构补课）

**1）README 截图重生**：docs/images 三张图换成 headless Chrome 渲染当前 UI 的新截图
（含 mock invoke 演示数据），UI 已对齐 v0.7.x（切换语义卡片、健康点等都在）。
顺带产出 `tests/shoot.mjs`（node 版，execFileSync 在部分环境下退出码非零，python 复刻版可用）。

**2）manual 调试脚本使用说明**：两个 tests/manual/ 各加 README——
症状 → 脚本 → 命令 对照表（9 个 #[ignore] 脚本不再"诚实遗弃"），附脱敏提醒。

**3）趋势稀疏 + 通知分级（架构补课）**：
- 趋势：启动 10s 后自动拉一次 `quota_all`（喂点跟随，不再等用户点按钮）；
  旧 `autoRefresh` 配置自动迁移到 `autoRenew`；清理 render.js 尾部的死代码 setInterval。
- 通知：err 独立持久通道（`acc_hub_errors_v1`，50 条上限），不被瞬时 info 挤出；
  消息中心加「⚠ 仅看错误（N）」过滤入口。

- bump 0.7.3 → 0.7.4

---

## v0.7.3（2026-11-30）— 🔧 第二轮锐评：五项工程修复（含一个假守护）

第二轮"真用一遍"锐评挖出的功能空洞，全修：

**1）「自动续期守护」从假变真**
此前是前端 `setInterval`——WebView 最小化/休眠时 JS 定时器被节流，"守护"在 Hub 关窗后即失效。
改为 **Rust 侧后台线程**（`setup` 钩子启动，每 30 分钟读 `vault/tools.json` 决定是否扫描），
开关状态经 `write_tools_json` 命令落盘，WebView 死活不影响。

**2）releaseName 的 `__VERSION__` 死占位符**
`releaseName: "...v__VERSION__"` 在整个仓库里**没有任何替换逻辑**（grep 遍历确认），
Release 名曾因此错版。改为 `${{ github.ref_name }}`——tag 是唯一事实源。

**3）tab 数据 TTL**：`__tabLoaded` 会话级永久缓存 → 5 分钟 TTL，过期自动重拉。

**4）宠物轮询退避**：固定 20s（宠物不旅行也打，8h=1440 次空请求）→
traveling 20s / 空闲·未知 5min 递归 setTimeout。

**5）侧栏健康点**：预检结果缓存 `__pfMap`，账号头像右下角显示绿（正常）/黄（将过期）/
红（已吊销·过期）状态点——账号矩阵"一半不工作"的问题第一次可视化。

- bump 0.7.2 → 0.7.3

---

## v0.7.2（2026-11-30）— 🩺 基于真实使用数据的三项修复

用本机真实数据（localStorage 27KB 通知、589MB 备份、12 个 0 点的趋势）体检后修的三处：

**1）企业账号趋势不再画 0 点死线**
真实数据：ultimate 主账号 `763ec1d8` 的趋势 12 个点**全是 0**——企业账号额度在
`enterprise_usage.credit`，官方三接口的 `grandRemain` 恒 0。
修复：批量喂点跳过企业账号（key 含 `@`），改由 `enterprise_usage` 成功后喂 `credit`。

**2）通知中心：type 强制化 + 错误钉进待处理清单**
真实数据：100 条通知里 err 45、无 type 44、ok 11——94% 噪声，RT 失效一闪而过。
- `push` 缺省按内容推断 type（✗失败→err / ✓成功→ok / 其余 info），不再有 44 个问号
- 新增**待处理清单**（健康 tab 顶部）：err 级通知按账号指纹去重钉住，直到点「已处理」
  ——RT 失效这类必须跟进的事不再淹没在滚动流里

**3）备份清理补全 vault 总量上限 300MB**
真实数据：单账号最大 96MB < 120MB 单账号上限 → **v0.6.38 的清理永不触发**，总量 589MB 无约束。
新增 `cleanup_vault_total`：全 vault > 300MB 时跨账号从最旧删。随启动保洁执行。

- bump 0.7.1 → 0.7.2

---

## v0.7.1（2026-11-30）— 🔁 会话跟随恢复默认开启（应用户要求）

v0.7.0 把「会话跟随」改为默认关闭（官方语义优先）。发布后用户明确：多账号用法就建立在
"切到 B 账号用 A 的对话"上，关闭等于砍核心用法。**恢复默认开启**：
- `toolsCfg()` 对 `migrateSessions` 缺省填 `true`（老用户升级无感）
- 工具面板文案改为「会话跟随（默认开）/ 关闭后（官方语义）」
- README 同步：警告保留（schema 连锁风险），但立场改为"沿袭旧版行为 + 如何关闭"

保留的能力不变：开关仍可关闭、切换提示仍标注当前语义、备份仍自动。

- bump 0.7.0 → 0.7.1

---

## v0.7.0（2026-11-30）— ⚠️ 切换语义变更（会话跟随改 opt-in）+ 前端拆分 + 仓库大扫除

**🔴 行为变更：会话跟随默认关闭**
旧版切换账号时会把源账号在 workbuddy.db 里的 sessions.user_id 全表改写给目标账号
（"搬移"语义）。这在官方机制之外叠了层私有归并——issue #6 的 spaces 连锁 bug 就是
官方归并只做一半暴露的。v0.7.0 起：
- **默认只换登录态**（官方语义）：各账号会话留在原 uid，切回去还能看到
- 「会话跟随」降级为 🧰 工具 → 切换语义 的显式开关（旧版依赖者需手动开启）
- 切换提示明确标注当前语义，不再含糊

**前端拆分**：main.js 2813 行巨石 → core(574)/api(1242)/render(955)/tools(65)/main(40)，
顺序加载共享全局，inline onclick 零改动。冒烟测试适配多文件内联。

**测试目录大扫除**：9 个 `#[ignore]` 的手动调试脚本（_real 系列）从 tests/ 移入
tests/manual/（附 README 说明）——它们不在 CI 跑，躺在 tests/ 里是假的覆盖率。
CI 实跑测试从 19 套件变为 11 套件+doc tests——**数字变小是诚实的表现**。

**仓库清理**：删除 4 个孤儿分支（backup/issue6-local、sync-issue6-old、ui-redesign、
backup-mac-v05）与远端已合并的 ci/release-notes-from-changelog。

**README**：核心承诺改为「多账号秒切 + 额度一屏尽览」，会话语义变更红字置顶。

- bump 0.6.38 → 0.7.0（语义变更，minor 升 major 位）

---

## v0.6.38（2026-11-30）— 📈 数据持久化 + 账号分组 + 备份体积上限 + DOM 冒烟测试

**1）额度趋势不再稀疏**：此前只有单账号 `get_quota` 写趋势记录，批量查询（数据更全的路径）
不写 → 图表常年只有零星几个点。现在 `renderQuotaAll` 成功后为每个账号喂一笔趋势数据。

**2）签到历史持久化**（对标 wokbuddy-demon 战报的持久化形态）：
- 批量/单账号签到结果按日写 localStorage（180 天），重启不丢
- 「全部账号签到」区块新增月度统计行：本月签到 N/已过天数、全部成功天数、成功率
- 单账号 `uid` 也记录（个人签到页与批量页数据互通）

**3）侧栏账号排序 + 折叠**：可用（有快照）账号在前，未登录的折叠为一行
「▸ 未登录（N）— 无快照不可切换」，点击展开。11 个账号混排的噪音问题解决。

**4）备份体积上限**：实测 9 个账号 history 共 589MB（每份快照 10~25MB），
只限份数（20）对高频切换账号不够。`cleanup_vault` 新增**按体积清理**：
单账号 history 超 120MB 时从最旧开始删。随每次启动保洁自动执行。

**5）DOM 冒烟测试进 CI**：`tests/smoke.mjs` 用无头 Chrome 断言
① 21 个全局函数存在（onclick 绑定不会运行时炸）② 7 个 tab 切换后均有可见面板
（防 v0.6.31/32 那类"切 tab 黑屏"回归，纯语法检查抓不到）。CI Guard 新增 chromium 步骤。
`window.__smoke` 钩子暴露函数清单，不改变任何运行行为。

- bump 0.6.37 → 0.6.38

---

## v0.6.37（2026-11-30）— 🧹 clippy 清零 + CI lint 关卡

- 本地安装 clippy 后首跑 61 个 warning；三轮 `--fix` + 手工把**全部**清零。
  剩余均为 doc 注释格式（列表缩进/懒续行），已按 clippy 期望逐行校正；
  顺带修正 2 处错位的 doc 段（quota_all 的说明曾被插断在 Roadmap 区块前）。
- **CI Guard 新增 `cargo clippy --workspace -- -D warnings` 关卡**：此后任何新 warning
  都会让 CI 红掉，不再依赖本地自觉。
- wb_enc.rs 模块头两处格式重排（AAD 公式合并为行内续写，keyId 注解对齐列表项），
  通过 rustdoc doctest 验证（19 套件全绿含 doc tests）。

- bump 0.6.36 → 0.6.37

---

## v0.6.36（2026-11-30）— 🛡 安全阀第二层 + spaces 启动自愈 + 启动并行化

**安全阀第二层：5.12+ 写回未验证（issue #8）**
反馈者实测确认了「读 + 切换启动」，但 auth.info 的**写回**（$wbEncrypted 再落盘）在 5.12+ 上
没有端到端验证。`switch_account` 拆出 `switch_account_opts(allow_unverified_write)`：
双层架构下默认**拒绝切换**并返回 `UNVERIFIED_WRITE:<ver>|...`；前端捕获后弹确认框
（说明已自动备份、写回失败可能需重新登录），用户明确接受才带 `allow=true` 重试。
决定权交给用户，不静默硬来。

**spaces 启动自愈（issue #6 后续）**
官方客户端自己切换（不经 Hub）时 spaces 不跟随归并且**不会自愈**——Hub 侧修复只在
Hub 切换时触发。现在 `list_accounts`（每次启动都会走）先检测 `spaces.user_id ≠ 当前 uid`
是否成立，成立才静默修一次（幂等、无 spaces 表跳过、不成立不写库）。

**issue #4/#5 处置**
- #4 海外版：回复「`api_base(login)` 按域名分流已存在，缺海外账号实测」+ 招募测试者，保持 open
- #5 Docker 版：回复定位冲突（依赖本机登录态/客户端驱动）+「自动完成任务」是红线，关闭

**性能**：账户档案附加行（client_arch/get_invite/enterprise_usage）从串行 await 改为
Promise.all 并行，慢机器上档案补挂提前 2 次网络往返。

- bump 0.6.35 → 0.6.36

---

## v0.6.35（2026-11-30）— 🔧 5.12.1 实测通过后的 3 个跟进修复（issue #8 反馈①②③）

反馈者已在 5.12.1 + v0.6.34 上确认核心可用（切换成功无弹窗、批量签到 13 成功、余额正常），
跟进修掉 3 个非阻断问题：

1. **「启动架构」行没显示（反馈①）**
   根因：`loadProfileExtras` 用 `dataset.extrasDone` 做一次性追加标志，但标志挂在容器元素上
   永存 —— 后续任何 `renderAccount` 重建 innerHTML 后不再追加，行就消失了。
   修法：附加行带 `data-extra` 标记，每次先删后加（幂等）；`renderAccount` / `showAccountDetail`
   渲染完自动补挂；架构告警通知改为只推一次。

2. **登录态有效期「解析失败」（反馈②）**
   反馈者提供了脱敏键名结构：5.12+ 的 `auth.expiresAt / refreshExpiresAt` 是 auth 顶层
   **明文** epoch-ms（不在 $wbEncrypted 信封里），而旧解析依赖 JWT `exp` claim。
   当 fallback token 拿不到可解析 JWT 时（token_len=1683 即此形态），改用登录态文件的
   明文有效期键兜底（`jwt_fallback_from_auth_file`），无需新解密路径。

3. **会话复制下拉白底白字（反馈③，minor）**
   Windows WebView2 原生 `<select>/<option>` 不吃页面暗色 CSS。加 `:root{color-scheme:dark}`
   与显式 select/option 配色。

- bump 0.6.34 → 0.6.35

---

## v0.6.34（2026-11-29）— 🚧 适配官方 5.12.1 双层启动架构（安全阀 + 直启 app.exe）

官方 5.12.1（11-26 自动更新）从 Electron 单体改为「.NET 启动器 + `versions/<ver>/WorkBuddy-app.exe`」。
启动器带完整性校验/激活门禁（失败即 rc=2 并弹 "cannot start safely"），且**不再透传旧劫持协议
依赖的 stdout 握手** → Hub 的启动劫持失效，表现为「劫持失败 + get_all 超时 + 全部卡加载中」（issue #8）。

处理方式：
1. **启动架构探测** `wb_api::client_arch()`：识别 5.12+ 双层结构、版本号、app.exe 位置、
   安装根；macOS 侧仍按 Info.plist 判定单体架构。
2. **候选列表最前插入 `versions/<ver>/WorkBuddy-app.exe`**（取版本最大者），绕过启动器直启，
   避开完整性校验与缺失的握手应答。
3. **安全阀**：检测到双层架构但找不到可直启的 app.exe 时，`switch_account` **直接拒绝**并说明
   原因与解决办法 —— 绝不进入「登录态已换、客户端拉不起来」的半失效状态。
4. **UI**：账户档案新增「启动架构」行（单体 / 5.12+ 双层 · 已定位 app.exe / 已禁用切换）；
   有风险时推送通知，提示到 ⚙ 设置手动指定 exe。

**未验证声明**：本机是 macOS + 客户端 5.9.3，无法复现 Windows 5.12.1 场景。本次改动基于 issue
提供的完整日志、rc=2/BAD-STDOUT 两类失败模式与目录结构分析，需反馈者在 5.12.1 上实测确认。

- bump 0.6.33 → 0.6.34

---

## v0.6.33（2026-11-22）— 🗂 修复「分组空间」不跟随账号（issue #6）

**问题（官方 5.11.2 引入）**：切换账号后输入框「选择分组」下拉变空、同名分组重复出现。
官方切换机制只把 `sessions.user_id` 归并到当前账号，**`spaces` 不跟随**：
- seed 出的分组 `user_id` 挂到了第三个账号上 → 下拉按 `user_id = 当前账号` 过滤恒为空
- 每次切换只 seed 1 个分组，同名分组不断产生新 id（实测「Aromiso」3 份）
- seed 空间只有 `create_folder_path`，`primary_folder_path` 为 NULL

**Hub 的处理（三段修复，语义与 issue 反馈者验证过的 SQL 一致）**
1. `spaces.user_id` 对齐到当前账号（只碰 `deleted_at = -1`）
2. **同名分组去重**：优先保留当前账号名下那个（没有则留最新的），其余会话引用
   `sessions.space_id` 重定向后软删
3. 补 `primary_folder_path = create_folder_path`（下拉要求非空）

**落地方式**
- **切换账号时自动执行**（`switch_account` 内，sessions 搬移之后）。此时客户端已退出，
  WAL 安全；切换前本就有整库备份。修复有实际动作时在切换提示里显示摘要。
- **工具 tab 新增「分组空间修复」卡片**：手动一键修复 + 结果明细，换客户端版本后可重跑。
- **兼容旧客户端**：无 `spaces` 表（5.11.2 之前）→ 直接跳过返回原因，不报错。

**测试** `tests/repair_spaces.rs` 3 个：完整复现 issue 数据形态（3 份同名 + 引用分裂）
验证对齐/合并/重定向/补路径；旧客户端跳过；第二次运行为 0 变更（幂等）。

**给官方的建议（可直接转达）**
1. `spaces` 归并应与 `sessions` 保持一致（切换时统一重写 `user_id`）
2. seed 应一次性全量迁移分组，而不是每次随机 1 个
3. seed 时补 `primary_folder_path`
4. 同名空间应去重而非新增

- bump 0.6.32 → 0.6.33

---

## v0.6.32（2026-11-11）— 🧭 tab 与折叠冲突彻底修掉（额度整片黑屏）

- **用户截图实录**：切到「额度」tab，只有「全部账号额度 🌐」一行标题，下面整片黑——但 toast 明明
  显示「成功 6 · 跳过 4 · 失败 1」（数据已经拿到了）。
- **真因两层**：
  1. **tab 与折叠冲突**：「全部账号额度」在默认折叠清单里，切到 quota tab 时它仍是
     `collapsed` 状态 → 内容 display:none，只剩标题。切 tab 本该是"我要用这个功能"，
     还让区块收着毫无道理。
  2. **「登录态健康」嵌在「积分与签到」panel 内部**：它属于 health 组，但父 panel 属于
     checkin 组 → 切到 health tab 时父 panel 被隐藏，整块跟着消失（所以健康 tab 全黑）。
- 修法：
  - `showTab` 进入某 tab 时**自动展开该 tab 下被折叠的区块**（用户主动来用，就该展开）。
  - **「登录态健康」与「全部账号签到」从 panel 内提升为独立顶层区块**（section-title + grid + panel），
    每个 tab 有干净边界，不再受父 panel 显隐牵连。
- 逐 tab 验证（headless DOM 断言）：account 账户信息 / checkin 积分与签到+全部账号签到 /
  quota 全部账号额度 / health 登录态健康 / pet 宠物旅行+宠物能量+成长任务 / memory AI 记忆 /
  tools 高级工具+API+用量 —— **七个 tab 均有可见面板，无空白**。
- bump 0.6.31 → 0.6.32

---

## v0.6.31（2026-11-11）— 📥 tab 懒加载：额度/健康/记忆不再空白

- **用户反馈**：切到「额度 / 健康 / 记忆」三个 tab 都是空的，以为功能坏了。
- **真因**：这不是接口问题（实测额度/记忆/签到/宠物接口全部 200，Hub 侧 8 个账号 AT 均有效），
  而是这三个区块的数据**原本只在点按钮时才拉**（「预检全部」「查询全部账号记忆」「查询全部额度」），
  切 tab 不会触发任何加载，用户看到的就是空表。
- 修法：
  1. **tab 懒加载**：首次进入某 tab 自动拉对应分组数据（额度→全部账号额度、健康→预检、
     记忆→全部账号记忆、宠物→宠物状态、工具→模型列表），每个 tab 只自动拉一次。
  2. **额度加载失败不再静默**：原来 4 次重试全失败后什么都不显示（一片空白），
     现在把失败原因写进套餐表与到期提示，并指引「刷新全部 / 去健康 tab 预检」。
- bump 0.6.30 → 0.6.31

---

## v0.6.30（2026-11-09）— 🐾 宠物面板 403 修复 + 窗口放宽

- **宠物面板一直显示「无权限访问该接口（HTTP 403）」**：`call_api_as` 在 403 时统一抛
  「无权限访问该接口」，把成长系统「仅个人版可用」的原文吞掉了；而单账号宠物面板
  （buddy_status / buddy_config / buddy_depart / buddy_claim）用的是**当前登录态**，
  企业版身份必然 403。
- 修法：
  1. **四个单账号宠物命令全部接入 `growth_login_for()`**：当前登录态是企业形态时
     自动降级用同账号的个人版快照（与批量宠物功能一致）。
  2. `call_api_as` 的 403 分支**附上服务端原文**并识别
     `only available for personal users` → 直接给「宠物/成长系统仅个人版可用
     （该账号当前是企业版身份）」，不再有天书。
  3. 宠物面板标题标注数据来源：企业形态时显示
     `/activity/growth/buddy/travel · 企业形态，显示个人版宠物`，避免误以为企业版也有宠物。
- **窗口默认尺寸 1080×720 → 1360×900**，新增最小尺寸 980×640（此前过窄，内容挤成两行）。
- bump 0.6.29 → 0.6.30

---

## v0.6.29（2026-11-09）— 🚑 修复启动回归 + 落地 5 个 Roadmap 功能

**🔴 紧急回归修复：v0.6.28 装了但打不开**
- 现象：安装后进程立刻退出，用户看到"没装成功"。
- 根因：v0.6.27 把单实例锁改成 `create_new` 原子抢锁后，判活只靠 `pid + kill -0`。
  旧实例退出后 **PID 被系统复用**给别的进程 → `kill -0` 成功 → 新实例误判"已有实例在跑"，静默退出。
- 修法：锁文件加**心跳**（运行期每 10s 重写刷新 mtime）+ 新鲜度阈值 30s。
  只有「进程活着 **且** 心跳新鲜」才算真在运行；陈旧锁自动接管。崩溃/强杀也不会再卡住下次启动。

**新功能（全部落在「🧰 工具」tab + 「🐾 宠物」tab）**
1. **通知 Webhook**：Bark（iOS 推送）/ 企业微信群机器人。配置存本地，支持「发送测试」；
   战报与续期结果会自动推送。纯 HTTP 直连，失败不影响主流程。
2. **自动续期守护**（默认关闭）：每 30 分钟扫描，剩余 <7 天且**非当前登录**的账号自动续期，
   账号间 400ms 限速；跳过当前登录态（避免与客户端抢 refreshToken 轮换）。
3. **会话复制**（自 workbuddy-switch 启发）：把源账号的本地会话**复制**一份给目标账号，
   新会话带「（副本）」标记，**源账号不受影响**（与切换时的「搬移」语义相反）。
   复制前自动备份 workbuddy.db；同 uid 的两形态会拒绝（本就共用会话）。
4. **OpenAI 兼容网关**（自 workbuddy2api-hub 思路）：`POST /v1/chat/completions` 转发到官方
   `/v2/chat/completions`，支持 SSE 流式透传；`GET /v1/models` 列出账号。
   **仅监听 127.0.0.1:8787**，账号用请求头 `X-WB-Account` 选择（账号键或 uid 前缀），缺省用当前登录态。
   不做多账号轮询压榨（那才是风控高发区）。
5. **成长任务进度 + 一键领取**（自 wokbuddy-demon 启发，但**不做行为模拟**）：
   实测 `GET /activity/growth/tasks` 200、`POST /activity/growth/tasks/{id}/claim` 路由存在。
   任务完成由官方按真实使用行为判定（对话/装技能/链微信），Hub 只展示进度并领取**已完成**任务的奖励。
   —— 这是"一键完成 17/18 任务"在安全边界内的可行形态；真正代做任务需要模拟用户行为，不做。

**未实现（如实说明）**：Qoder CN 签到。本机虽装有 `Qoder CN.app`，但其 macOS 凭据是
Keychain + AES-GCM 加密（88lin 脚本里的 DPAPI 是 Windows 专属），在 Hub 内复刻需申请钥匙串权限
且随 Qoder 版本易碎；建议直接用 88lin/workbuddy-auto-signin 的 `qoder_signin.py`。

- bump 0.6.28 → 0.6.29

---

## v0.6.28（2026-11-09）— 🔌 全接口实测修复 + 顶栏功能 tab + 调研引入新功能

**1）全接口实测（14 个只读接口真实探针，5.9.3 客户端）**
- 结论：**接口一个都没被换掉**。此前"功能不可用"的观感来自两个真实原因：
  a) **当前登录态是企业版身份，成长系统（宠物）仅个人版开放 → 全部 403**；
  b) v0.6.24–0.6.26 的账号键漏改 bug（v0.6.27 已修）。
- **宠物接口修复**：批量宠物功能（签到外的成长类）对企业形态账号**自动降级用同账号的个人版快照 token**；
  无个人版快照则明确跳过。单账号 *_for 命令走 `growth_login_for()` 同样降级。
- **403 翻译**：`growth_post()` 把服务端 "growth system is only available for personal users"
  翻译成「宠物/成长系统仅个人版可用（该账号当前是企业版身份）」，带 `personal_only` 标记，
  不再显示"能量接口 HTTP 403"这类天书。
- 探针留档：`tests/probe_all_apis.rs`（ignore）覆盖全部接口 + 个人版身份对照。

**2）顶栏功能 tab（替代上下滚动找功能）**
- 顶栏下新增 7 个 tab：👤 账户 / ✅ 签到 / 📊 额度 / 🩺 健康 / 🐾 宠物 / 🧠 记忆 / 🧰 工具。
- 点击只显示对应分组区块，尊重折叠状态；顶部概览卡归「账户」tab。
- 经 headless DOM 断言与截图验证：切「宠物」tab 时仅宠物区块可见、tab 高亮正确。

**3）调研 7 个同类项目后引入的功能**（88lin/workbuddy-auto-signin、Javis603/token-monitor、
   changexbc/workbuddy-switch、BegoniaHe/wokbuddy-demon、ardeyouxipianyi/workbuddy2api-hub、
   jlcodes99/cockpit-tools、Xxx91n/jiahao）
- **邀请码与邀请人数**（GET my-code / invite-records，实测 200）：账户档案新增「邀请码」行，一键复制。
- **企业信用用量**（POST get-enterprise-user-usage，实测 200）：企业版形态在账户档案显示
  「企业信用：剩余 X · 已用 Y」。
- **今日战报**（启发自 wokbuddy-demon）：顶栏「📊 战报」按钮一键汇总账号数/登录态/最早到期积分/
  临期告警，推送通知中心并展示。
- **临期通知**：额度查询后 3 天内到期的积分包自动写入通知中心（此前只有页内切换推荐条）。
- 排查确认 Hub 已有同类功能不再重复开发：积分排行榜（rank 模式）、积分池智能调度（workbuddy-switch 同款）、多账号并行管理。
- 评估后**不引入**：成长任务自动完成（wokbuddy-demon 是重度模拟用户行为，风控高危）、
  网关转 OpenAI 协议（workbuddy2api-hub 明示上游收紧、账号风险自负）、应用多开（与切换器定位冲突）。
- Roadmap（后续版本）：会话复制（workbuddy-switch 王牌功能）、通知渠道 webhook（bark/企微）、
  Qoder CN 签到、自动续期守护。

- bump 0.6.27 → 0.6.28

---

## v0.6.27（2026-11-09）— 🛡 全面体检修复：正确性 × 安全 × 风控 × 体验（审计 Top 10 落地）

6 维度审计（安全/逻辑/交互/视觉/性能/代码质量）挖出的 10 项问题全部修复：

**正确性（🔴）**
- **main.rs 账号键漏改**：v0.6.24 改造只改了 account_ops 与 preflight，main.rs 的批量函数
  全部漏改（签到/额度/记忆/宠物/buddy 共 7 处 `a.uid`）——企业版账号的批量操作一直在拿
  个人版快照的 token。全部改为 `a.key`；签到去重键也从 uid 改为账号键（两形态各签一次）。
- **escapeHtml 补引号**：原来只转义 `&<>`，内联 onclick/title 属性存在注入面；补 `"` 与 `'`。

**风控（🔴）**
- **quota_all / buddy_all / pet_energy_all 限并发**：原实现 N 账号 = N 并发同时打网关
  （14 账号瞬发 14 个请求），与签到侧 250ms 限速策略自相矛盾；改为每批 3 并发。

**竞态与健壮性（🟠）**
- **快照轮询切换互斥**：切换进行中（WB 已杀、auth 半写）30s 轮询暂停，不再可能拍到中间态。
- **单实例锁原子化**：读-判-写三步改 `create_new`（O_EXCL）一步抢锁，消除 TOCTOU 双开窗口。
- **vault 保洁**：每个账号键 history 只保留最近 20 份；回收站超 30 天自动清理
  （此前无任何上限，磁盘无限膨胀、备份列表越来越慢）。
- **忽略表语义修正**：删除企业版不再连带隐藏同账号的个人版（只按账号键匹配）。
- delete_account 当前账号保护改为「当前登录形态」：企业版会话下删除个人版形态属合法操作。

**体验（🟠/🟡）**
- **B 方案落地**：全部账号×3、宠物能量、AI 记忆、API 管理、用量历史 7 个低频区块默认折叠
  （标题带 ▸/▾，点击展开，渲染逻辑零改动），首屏只剩核心四区。
- **5 处原生 confirm() 全部替换**为站内 confirmModal（深色卡片风格、多行后果说明、防重入）。
- 预检「国际版」徽标统一复用 `.badge.ent` 组件（消除两套蓝色/圆角各表其政的问题）。

**代码质量（🟡）**
- wb_api 6 个 warning 清零（last_err 死变量、多余 mut）；deprecated API_BASE 与
  `_api_base_default` 死代码删除。
- 测试更新：删除测试改用 current_account_key 断言保护语义。
- bump 0.6.26 → 0.6.27

---

## v0.6.26（2026-11-05）— 🐞 修复：账号键混入会话库，导致切到企业版后对话全空

- **现象**：切到企业版账号后，客户端一条对话都不显示。
- **两个原因叠加**：
  1. **v0.6.24 埋的隐患（本次修复）**：`switch_account` 的参数变成账号键（企业版形如
     `<uid>@<eid>`），若直接用它改写 `sessions.user_id`，客户端按纯 uid 查询会一条都找不到。
  2. 该账号本身本地会话为 0（实测 A 账号名下 0 条，B 账号名下 336 条）。
- **修法（key 与 uid 严格分离）**：
  - vault 路径、`switch_auth_to` 用 **key**
  - `workbuddy.db` 的 `sessions.user_id`、`local_storage` 合并、置顶状态迁移用**纯 uid**
  - 搬移判断改用纯 uid 比较：**跨账号切换照样搬**（B 账号 → A 账号，会话跟着过去），
    而**同一账号的个人版 ⇄ 企业版互相切换不搬**（同 uid，本来就共用同一批对话）
- **语义确认**：切换仍是「搬」不是「复制」——搬走后源账号看不到这些对话，回滚用
  `vault/<cid>/history/<ts>/workbuddy.db.bak`。
- bump 0.6.25 → 0.6.26

---

## v0.6.25（2026-11-04）— ⏱ 登录态形态定时兜底（避免「登录了企业版但没被保存」）

- **实际踩到的问题**：用户在客户端登录企业版 → Hub 没重启 → `ensure_snapshot` 不会跑 →
  这份企业版登录态从未落盘 → 用户切回个人版后，企业版 token 直接丢失，等于白登录一场。
- **修法**：`ensure_snapshot` 改为每 **30 秒**轻量检查一次当前账号键。
  它内部只在「该键还没有快照」时才真正写盘，所以是幂等的，开销只有一次 IPC + 一个文件判断。
- 新建快照时会 `bootLog` 提示并自动刷新侧栏，新形态（如企业版）立刻出现，不需要重启 Hub。
- ⚠️ 局限：Hub 必须处于运行状态才能兜住。若 Hub 未开时登录企业版又切走，仍会丢失——
  这种情况只能重新登录一次（客户端只有一个登录态槽位，切走即覆盖）。
- bump 0.6.24 → 0.6.25

---

## v0.6.24（2026-11-04）— 🏢 支持同一账号的个人版 / 企业版并存（账号键改造）

用户场景：同一个 OneID 账号（13800000000 / `a1b2c3d4`）在网页登录时可选择个人版或企业版，
两者**uid 完全相同**，此前 vault 以 uid 作目录名，两种形态共用一个槽位，切一次覆盖一份。

- **实测数据**（企业版三要素）：`account.type` = `personal` → **`ultimate`**；
  `enterpriseId` 从无到 **`example-enterprise`**；`idp` = `phone`。uid 不变。
- **vault 目录改为账号键（accountKey）**：
  - 个人版 `vault/<uid>`
  - 企业版 `vault/<uid>@<enterpriseId>`
  - 旧目录（纯 uid）天然继续表示个人版，向后兼容
- **新增 `account_key` / `parse_key` / `key_of_account` / `current_account_key`**，
  `list_accounts` / `switch_account` / `snapshot_current` / `ensure_snapshot` / `backup_all` /
  `refresh_account` / `delete_account` / `preflight_accounts` 全部从 uid 改为按 key 运作。
- **关键修复**：`snapshot_current` 保存当前登录态时用 `current_account_key()` 决定落盘目录 ——
  这是「切一次覆盖一份」的根因所在。
- **自动数据迁移** `migrate_legacy_snapshots`：扫描历史遗留的「裸 uid 目录但快照内容是 ultimate」，
  改名到 `<uid>@<eid>`；目标已存在时保守跳过，永不覆盖。
- **个人版槽位自动找回**：迁移后若 `<uid>` 目录缺失，从 `<uid>@<eid>/history/` 里挑最近一份
  personal 备份重建个人版槽位 —— 用户不必为了切回个人版再去客户端重新登录。
  （本地实测：个人版 AT 29.8 天、企业版 AT 30.0 天，两条各自独立有效。）
- **UI**：企业版账号带蓝色「企业」徽标，副标题显示 `uid · enterpriseId`；
  个人/企业两行并存；顶栏账号类型显示「企业版」；星标与标签挂在 uid 上（两形态共享），
  删除则针对具体形态。
- **测试** `tests/account_key.rs`（5 个，CI 执行）：键拼装/解析、空串与空白 enterpriseId 归一化为个人版、
  account JSON 取值、遗留目录迁移、迁移幂等且不覆盖既有数据。
- bump 0.6.23 → 0.6.24

---

## v0.6.23（2026-11-04）— 📐 修复侧栏账号行被操作按钮挤爆

- **现象**：账号行里昵称被压成两行、UID 只剩「xxxx...」、手机号被截断显示。
- **根因**：行内并排了 4 个 `flex-shrink:0` 元素（dot 27 + 切换按钮 48 + ★/🏷/🗑 共 74 + gap），
  把 `.info` 压到只剩 **66px**；而手机号掩码本身就要 ~70px，必然溢出成省略号。
- **修法**：把 ★ / 🏷 / 🗑 收进一个「⋯」浮动菜单，行内只留「切换 + ⋯」，
  `.info` 恢复到 ~118px；星标状态改用名字前的 ★ 前缀表达，标签改用 `title` 悬停提示，信息不丢。
- 菜单为 `position:fixed` 浮层，贴按钮右侧展开并做窗口边界收敛，点空白处关闭；
  当前登录账号的菜单里不出现「删除」项。
- bump 0.6.22 → 0.6.23

---

## v0.6.22（2026-11-04）— ✅ 修复 CI：删除测试里有一个依赖本机数据

- v0.6.21 的 `real_vault_still_lists_accounts` 断言「真实 vault 至少有一个账号」，
  但 CI runner 上没有真实账号数据，导致 `cargo test` 在 CI 里必红（本地却是绿的）。
  已标 `#[ignore]`，并写清原因，本地可手动 `-- --ignored` 跑。
- **v0.6.21 的安装包本身没有问题**（只是 CI 里一个测试的断言不适用于空环境），
  但如果要追求「代码与 CI 全绿」，用本版即可。
- bump 0.6.21 → 0.6.22

---

## v0.6.21（2026-11-03）— 🗑 删除账号（失效账号清理，可还原）

需求：「有的账号失效了得删掉」。此前只能看着它一直躺在列表里。

- **侧栏账号行新增 🗑**（仅非当前账号显示）。删除后立即从列表消失。
- **删除是「可后悔」的，不是 `rm -rf`**：
  1. 当前登录账号**直接拒绝**（删了只会让列表和真实登录状态脱节，提示先切换）
  2. 快照 rename 到 `vault/.trash/<uid>.<ts>/`（同盘瞬时、不占额外空间，历史备份一起搬走）；
     跨设备时回退到复制后删除
  3. uid 记入 `~/.workbuddy-account-hub/ignored_accounts.json`
- **为什么必须记忽略表**：账号列表是三处合并（`auth.allAccounts`、`local_storage` 登记表、vault 快照），
  只删 vault 目录的话另外两处仍会把它吐出来，表现为「删了还在，只是变成未登录」。
- **还原入口**：⚙ 设置 →「已删除账号」→ 还原（解除隐藏 + 把回收站里最近一份快照移回原位）。
- **`vault_account_uids` 排除 `.` 开头目录**，否则 `.trash` 里的残留会被当成账号扫回来。
- **测试** `tests/delete_account.rs`（4 个，CI 执行）：删除→进回收站→列表过滤→还原全链路、
  当前账号被拒、无快照账号只隐藏、真实 vault 不被误伤。忽略表是全局文件，
  测试用全局 Mutex 串行化避免并行 flaky，并在 Drop 里备份/还原本机配置。
- bump 0.6.20 → 0.6.21

---

## v0.6.20（2026-11-03）— 🌏 支持海外版（WorkBuddy AI）：按账号域名选网关

回应 issue #4「可以支持下海外版吗」。

- **根因**：`API_BASE` 是写死常量 `https://copilot.tencent.com`，全部 17 处请求都往国内网关打。海外版账号的凭据属于国际区，打国内网关必然 401/403 —— 所以此前不是"没适配"，而是"用错了网关"。
- **改为按账号自己的 `auth.domain` 推导网关**：
  - `www.workbuddy.cn` / `copilot.tencent.com` / 空 → `https://copilot.tencent.com`（国内）
  - `workbuddy.ai` / `codebuddy.ai`（含大小写、空白）→ `https://www.workbuddy.ai`（国际）
  - 国际版两个品牌域（桌面端 workbuddy.ai、CodeBuddy CLI codebuddy.ai）共用同一国际网关，凭据互不通用
- **`LoginInfo` 新增 `domain` 字段**，`load_login` / `login_from_file` 都从 `auth.domain` 读取；`api_base(login)` / `api_base_for_domain()` / `region_of_domain()` 统一收口，17 处调用点全部替换。
- **`get_memory()` / `get_checkin()` 改为委托 `*_as` 版本**，避免无 login 上下文时退回国内网关。
- **补海外版的数据目录与可执行文件候选**（其目录名、进程名均不同）：
  - 登录态：`WorkBuddyAI` / `WorkBuddy AI` 数据目录、`~/.workbuddy-ai`、`%LOCALAPPDATA%\WorkBuddyAI`
  - exe：`WorkBuddyAI.exe`（进程检测、注册表卸载项、`%LOCALAPPDATA%\Programs\WorkBuddyAI`），手选校验同步放宽
- **UI**：🩺 登录态健康面板给海外账号打「国际版」标签，预检结果附带 `region` / `domain`。
- **测试**：
  - 新增 `tests/region_mapping.rs`（4 个纯逻辑用例，CI 执行）：国内/国际域名映射、大小写与空白容错、未知域名回退国内（保证存量用户不被误切）。
  - 新增 `tests/region_real.rs`（ignore，需真实登录态）：读本机 `auth.domain` → 推导网关，并断言国内账号**没有**被误判成国际版。
  - 回归：国内 5 个账号预检仍全部正常（`ok:4 / revoked:1`，其中 revoked 是已知废号），无行为变化。
- **未验证项（需海外账号配合）**：国际网关下 billing / 签到 / 宠物各接口的路径与返回结构是否与国内一致。若海外账号某接口报 404/字段缺失，属路径差异，请把返回体贴回来即可按域调整。
- bump 0.6.19 → 0.6.20

---

## v0.6.19（2026-10-30）— 🧹 清理历史遗留脚本与死代码（仓库瘦身）

纯清理，无功能变更，无行为风险。

- **删除根目录 5 个 `ci_wait*.py`**（729 行里的主体）：本质是同一个「等 CI 完成」轮询脚本复制 5 份改版本号，CI / 构建脚本 / README 全都不引用。
- **删除 `detect.py` / `switch.py` / `vault.py`**：早期 Python 版运维脚本，功能已全部由 Rust `account_ops` 重写接管；README 的目录说明同步更正。
- **删除 `sync/`（28K）与 `credits/`（88K）**：跨机同步与计费接口的早期 JS 原型，主程序零引用；正式同步已是 `account_ops/src/sync.rs`。
- **删除 4 个从未被调用的 Tauri 命令**：`quota_for`、`memory_for`、`models_path`、`restart_self`。前端 `main.js` + `index.html` 对它们 0 引用，且无动态拼接命令名的调用路径（批量版 `quota_all` / `memory_all` 已覆盖需求）。
- **删除死函数 `buddyLogInit()`**：从无调用点，且 `buddyLogAdd` 直接把新条目 prepend 进容器、历史本就保留在 DOM 里，重建无意义。
  - （附带修正一处早先误判：`id="buddy-log"` 容器**是存在的**，`buddyLogAdd` 有 33 处调用，宠物操作日志是有效功能，只删掉多余的重建函数。）
- 净效果：**删除 729 行 Python + 116K 原型 JS + 41 行 Rust + 13 行 JS**，仓库文件数 103 → 88，README 与实现对齐。
- **移除「跨机同步」功能**（按需求下线）：删除 `account_ops/src/sync.rs`（677 行）、`sync_roundtrip` 测试（128 行）、4 个 Tauri 命令（`sync_status`/`sync_push`/`sync_pull`/`sync_set_dir`）、前端同步面板与 4 个函数（58 行）、`zip` 依赖。界面少一个 section。
- **顶栏瘦身**：从 8 个同权重按钮降到 4 个主操作（刷新全部 / 一键签到 / 👁 隐私 / ⚙ 设置），低频操作（仅查积分、宠物面板、导出报告、历史备份）收进新增的「⋯」下拉。
- **调试面板默认隐藏**：「原始返回（调试）」改为 `display:none`，需要排查时从「⋯」展开并平滑滚动定位，不再占据页面底部。
- bump 0.6.18 → 0.6.19

---

## v0.6.18（2026-10-30）— 🧩 修复侧栏「当前登录」账号名被头像挤压/裁切

回应 issue #3 的 Windows 反馈第 2 点。

- **两个叠加的根因**：
  1. 头像 `.av` 用的是 `float:left`，而 `.nm` / `.id` 仍是普通块级元素——float 只让**文字**环绕，块级元素自身宽度还是整行宽，于是名称从容器左边缘起排、被头像压住，右侧越界被裁；
  2. 更隐蔽的一层：`.sidebar` 是 `display:flex; flex-direction:column`，子项默认 `flex-shrink:1`。当侧栏内容总高超出视口（窗口变矮 / 账号变多）时，**`.me` 卡片自身被压缩**，叠加 `overflow:hidden`，把名称第二行、UID、类型 badge 直接裁掉——这才是「窄窗口下更明显」的真正原因，不只是横向挤压。
- **修法**：① 头像 `flex:0 0 36px` 固定不压缩，文字区改为 `.me-info` 容器 + `flex:1 1 0; min-width:0`（只有这样才会真正让位并按需换行），名称 `overflow-wrap:anywhere`、UID `word-break:break-all`；② 给 `.sidebar > *` 加 `flex-shrink:0`，让侧栏整体滚动而不是压缩子项；③ badge 移入文字列，`align-self:flex-start` 保持紧凑不拉伸。
- **验证**：用真实 `index.html` 去掉 Tauri 依赖后 headless 渲染两个极端场景（`Change979` / `Change979-超长账号名称测试` + 41 字符 UID），短名称与超长名称均完整显示、超长自动折行、badge 位置正常，无任何裁切。
- bump 0.6.17 → 0.6.18

---

## v0.6.17（2026-10-30）— 🩺 签到前三态预检 + ♻️ refreshToken 静默续期（RT 可无限保活）

回应 issue #3 的问题 B / C。两个功能都已用真实账号实测跑通，并纠正了一条关键协议细节。

- **问题 B：签到前预检 + 三态标注**
  - 新增 `wb_api::preflight_login`：本地按 JWT `exp` 判是否到期 + 用只读接口 `checkin-activity-status` 探一次服务端真实接受度 → `ok` / `expiring`（<7 天）/ `revoked`（JWT 未到期却 401）/ `expired` / `error`。
  - **优先级：已到期 > 吊销 > 将过期 > 正常**——被吊销的账号即使还剩 14 天也用不了，必须先于「将过期」显示。
  - `checkin_all` 改为**先预检再签到**：`revoked`/`expired` 直接跳过并标 `needs_relogin`，不再白发一次必失败的签到请求；顺带复用预检返回的 `today_checked_in` 省掉一次重复请求。
  - 签到结果表把这类账号单独渲染成「需重新登录」红标，与频控/网络错误彻底区分；完成提示追加「需重新登录 N」。
  - 新增 🩺「登录态健康」面板：预检全部 + 每账号状态/AT 剩余/说明/单账号续期按钮。
- **问题 C：refreshToken 静默续期**
  - **协议实测澄清（关键）**：端点不是 `POST /v2/auth/token/refresh`（404），而是
    **`POST https://{auth.domain}/v2/plugin/auth/token/refresh`** —— `prefixPath = /plugin` 不能省。
    headers：`X-Domain`、`X-Refresh-Token`、`X-Auth-Refresh-Source: plugin`。
  - **实测结论（最能决定方案价值的一条）**：续期成功后 **refreshExpiresIn 会被重置为满 60 天**（实测 RT 59.9 → 60.0 天）。
    也就是说 RT 寿命是**顺延**的，只要在 RT 到期前持续续期就能无限保活，不是「补满 AT 但不延长总寿命」。
  - `account_ops::refresh_account` 四道保险：① 续期前把快照 `auth.info` 备份到 `history/<ts>/`；② 目标是当前登录账号且客户端在跑时**直接拒绝**（避免和客户端抢同一个 RT 把客户端踢下线）；③ 只覆盖服务端确实返回的字段（响应未带 refreshToken 时保留旧值，绝不把 RT 清空）；④ 重新封信封 + 原子写，写失败明确告知「需重新登录」。
  - 新增 ♻️「批量续期」：只处理 `expiring`/`revoked` 且非当前登录的账号，串行 + 800ms 间隔防风控。
- **验证（真实账号，macOS 5.8.3）**
  - 三态预检：5 个账号 → `{ok:4, revoked:1}`，其中之一确认为「JWT 被吊销」型 401。
  - 续期：另一账号实测成功，AT 29.9 → 30.0 天，RT 60.0 天，`rotated=true`，快照回写后 token 仍是 `$wbEncrypted` 信封、无明文残留。
  - 反例：该账号续期失败 `invalid_grant: Session doesn't have required client` —— 该账号的 session 已被服务端连 RT 一起清理，**只能重新登录**，这印证了「401 账号未必能靠续期自救」。
- **新增测试**：`account_ops/tests/preflight_real.rs`（三态分布，纯只读）、`account_ops/tests/refresh_real.rs`（`REFRESH_UID` 指定目标，未设置则跳过）。
- bump 0.6.16 → 0.6.17

---

## v0.6.16（2026-10-30）— 🔑 5.8.3 切换失效根治：加密回写 + 活跃登录态择优

回应 issue #3（客户端 5.8.3 后切换账号失效）。实测确认 issue 给的两个归因都不是真因，真正的两个根因是：

- **根因一（新发现，最致命）：写回明文 token 到加密登录态文件。** 客户端 5.8.3 把 `accessToken`/`refreshToken`/`nickname`/`phoneNumber` 以 `{"$wbEncrypted":1,"envelope":".."}`（AES-256-GCM 字段信封）加密落盘，加密由主进程 credential-protection 存储层在原生层统一执行（app.asar 的 JS 层 grep 不到 `$wbEncrypted`），即**客户端按信封格式读取**。而 Hub 只有解密没有加密，`switch_auth_to` 解密后就地序列化写回 → 文件里躺裸明文 → 客户端判字段损坏 → 读不出登录态 → 表现为「切换报成功，账号毫无变化」。
  - 新增 `wb_enc::encrypt_field` / `selftest_roundtrip`：AES-256-GCM + 官方 AAD 帧构造，keyId = `sha256(key).hex[..16]`（= keyblob `protectorKeyId`），nonce 12B 密码学随机（`getrandom`），密文不带 WBE 帧前缀、tag 单独落盘 —— 逐字节对齐客户端真实文件格式。
  - 新增 `wb_api::seal_sensitive_fields`：写回前把敏感明文字段封回信封（已是信封的跳过，不二次加密），覆盖 `auth.*`、`account.*`、`accounts[]`、`allAccounts[]`。
  - `switch_auth_to` 改为：**以登录态文件自身既有形态为准**决定是否封装；`at_rest_seal_ready()` 不通过或封装失败时**中止切换、绝不写明文**；落盘改原子写（临时文件 + rename），避免客户端读到半个 JSON。
- **根因二：写回目标不是客户端真正在读的文件。** 5.8.3 同机可能并存精确名 + 一批 `<name>.<ts>.<pid>.<uuid>.info` 轮转备份，落盘目录也随版本变动；旧逻辑「硬编码顺序取第一个存在的」会稳定选中已废弃的陈旧文件。
  - 新增 `wb_api::active_auth_file()`：候选集（硬编码 + 目录扫描兜底，去重）→ 只留有 `auth.accessToken` 的 → **精确名 `workbuddy-desktop.info` 优先 → mtime 最新**。
  - `account_ops::auth_file()` 与 `wb_api::load_login/load_auth_file` 统一走这套裁决，读和写不再各用一套逻辑。
  - 新增 ⚙ 设置面板「登录态路径诊断」：列出全部候选（精确名/含token/mtime/大小）、高亮命中的活跃文件、显示回写能力（可加密/无密钥），一键定位「切换无效」。
- **附带澄清 issue 的一个错误建议**：issue 提议 fallback 到 `~/.workbuddy/local_storage/wb_entry_*.info`。实测该文件是 `[{userId,data,ts}]` 配置快照（models/featureToggles 等，300KB+），**不含任何 token**，不是登录态；写进去只会破坏配置。勿采纳。
- **验证**：新增 `tests/atrest_seal_roundtrip.rs`（3 个真实数据测试）——① 纯算法往返 ② 真实 token 解密→重封→解回一致且 keyId == keyblob ③ 整文档 6 个敏感字段全部信封化、明文不残留、逐字段无损。macOS 5.8.3 实机全绿。
- bump 0.6.15 → 0.6.16

---

## v0.6.13（2026-10-08）— ⚙ 设置面板：WorkBuddy.exe 自动检测优先 + 手选兜底

回应 issue 反馈（用户不希望用环境变量指定自定义安装路径）：

- **自动检测（新增，优先）**：①正在运行的 WorkBuddy 客户端进程真实路径（客户端开着即可零配置抓到，任意安装盘）→ ②注册表 NSIS 卸载信息 InstallLocation（HKCU/HKLM/WOW6432Node）→ ③标准安装路径。昂贵检测带 60s TTL 缓存，GUI 子进程一律 `CREATE_NO_WINDOW` 防黑框
- **手选兜底（新增）**：顶栏 ⚙ 设置面板 —— 显示当前生效路径与检测状态；「浏览…」原生文件选择框（rfd）或手动粘贴；保存即校验文件存在并立即重载（`hub_settings.json` 与 hub exe 同目录，每次解密现读不缓存）；「恢复自动检测」一键清除手选
- **失败提示改版**：「自动解密失败」横幅直接给「打开 ⚙ 设置」链接，不再让用户敲 setx；`WORKBUDDY_EXE` 环境变量保留为最低优先级向后兼容
- bump 0.6.12 → 0.6.13

---

## v0.6.12（2026-10-08）— 真正根治「自动解密失败」：token 回填键名错位修复

**这是加密客户端下「自动解密失败」的真正根因**——v0.6.7 引入解密以来，token 回填从未真正生效过：

- **Bug**：`decrypt_envelope_fields` 采集 token 时用裸键名 `accessToken`/`refreshToken`，而回填循环按 `auth.`/`account.`/`allAccounts.` **前缀分发** → 裸名 token 永远匹配不上，**从未被回填**。nickname/phone 带前缀能回填 → 函数返回 true → `load_login` 从仍是密文信封的 accessToken 上取不出字符串 → 返回 None → 整个 UI 显示「⚠ 登录态已加密且自动解密失败」。
- **为何一直没发现**：解密 worker 本身完全正常（v0.6.11 黑匣子 194 次调用全 OK、python 复现测试全过）——所有测试都验证了 worker 层，唯独没验证 Rust 侧「解密结果 → 文档回填」这一步。
- **修复**：采集键改为 `auth.accessToken`/`auth.refreshToken`，与回填前缀规则一致。该修复同时打通 `switch_auth_to` 的加密快照切换（同样依赖此回填）。
- **加固**：`load_login` 每个失败分支（解密失败 / token 空 / uid 空）与成功路径（uid、token 长度）写入黑匣子日志 `decrypt_debug.log`，今后「未登录」原因一眼可见。
- bump 0.6.11 → 0.6.12

---

## v0.6.11（2026-10-08）— 冷启动解密失败修复 + 解密黑匣子日志

> 现象：hub 冷启动首次加载偶发「登录态已加密且自动解密失败」（10:02、11:08 两次复现），稍后手动刷新又正常。外部复现全部失败：python 同命令/同环境/并发 4 路/计划任务上下文均 100% 成功。

- **根因**：经计划任务等上下文启动时 hub 的 cwd 是 `C:\Windows\system32`，spawn 官方 WorkBuddy.exe 未显式设 cwd → 子进程继承 System32 → 冷启动场景下解密 worker 必失败；v0.6.9/10 的重试同样继承坏 cwd，故重试无效
- **修复**：worker spawn 显式 `current_dir` = 官方 exe 所在目录；重试升级为 3 次（400ms/900ms 退避）；`LOCALAPPDATA` 缺失时从 `USERPROFILE` 推导兜底
- **解密黑匣子**：每次 worker 调用把候选列表/cwd/spawn 错误/退出码/stdout·stderr 尾部/耗时写入 `<hub 目录>/decrypt_debug.log`，装机实测冷启动 8 次调用全部 attempt 0 通过（0.1–0.4s）
- bump 0.6.10 → 0.6.11

---

## v0.6.10（2026-10-08）— 「30 天内到期」展示重构：摘要 + 芯片 + 折叠

> 原实现把几十个待用包用「；」串成一行文字墙，几十行铺满屏幕，可读性差。

- **摘要一行**：`⏰ 30 天内到期 N 个包 · 共余 X · 最近 MM-DD HH:mm（N 天后）`，一眼看清全局
- **紧凑日期芯片**：每个包一枚芯片（`MM-DD 余X`），≤3 天到期的标红；默认只展示最近 **6** 个，其余收进「▸ 展开全部 N 个」，点击切换显示
- 悬停芯片显示完整信息（套餐名 / 精确到期时间 / 天数）；过滤与 resource_id 去重逻辑不变
- bump 0.6.9 → 0.6.10

---

## v0.6.9（2026-10-08）— 解密健壮性：重试 + 超时（消除升级/重启瞬间的「自动解密失败」）

> 现象：客户端 5.7.6 升级完成后首次打开 Hub，偶发「登录态已加密且自动解密失败」（10:02:58 一次实测复现），手动重试即恢复——系客户端重写登录态落盘瞬间的一次性 spawn/读取竞争。

- **解密 worker 重试**：`run_wb_decrypt_worker` 对每个候选 exe 最多尝试 2 次（spawn 失败 / 非零退出 / 超时均触发重试），瞬时失败不再直接把「自动解密失败」抛给用户
- **20s 超时兜底**：worker 偶发卡住时 kill 并进入下一候选/重试，不再无限等待拖死后端加载
- bump 0.6.8 → 0.6.9

---

## v0.6.8（2026-10-08）— 加密快照切换打通 + 自定义安装路径支持

> 反馈来源：GitHub issue #1（@change979666）——v0.6.7 下加密快照被 switch_auth_to 直接拒绝，未接入已有解密能力。

- **切换账号支持加密快照**：`switch_auth_to` 在校验前先调用 `wb_api::decrypt_envelope_fields` 对快照做**内存解密**（走官方 WorkBuddy.exe node 模式取钥，绝不回写快照文件），解出明文 token 后走原有校验/写回链路；解密失败（官方 exe 不可达等）才报错，且错误信息给出可操作建议
- **自定义安装路径支持**：`wb_api::wb_exe_candidates` 与 `account_ops::workbuddy_exe` 均优先读取 `WORKBUDDY_EXE` 环境变量（指向 WorkBuddy.exe），解决 D 盘安装 / junction 映射等场景下解密与重启客户端双双失败的问题；顺带补齐 `ProgramFiles(x86)` 候选
- **前端提示更新**：账户档案区加密检测文案更新为「解密失败 + WORKBUDDY_EXE 设置指引」，替代 v0.6.6 时「无法解密」的过时描述
- bump 0.6.7 → 0.6.8

---

## v0.6.7（2026-09-20）— $wbEncrypted 信封自动解密（加密登录态全功能恢复）

**背景**：v0.6.6 实现了加密登录态的检测与提示。本版进一步实现**自动解密**，加密环境用户的全部功能（额度/签到/记忆/切换）恢复可用。加密体系规则逐行取自官方 `app.asar` 的 `at-rest-crypto` chunk（勿凭记忆改动），并与 88lin/workbuddy-auto-signin#7、WorkDaddy#244 的同类实现相互印证：

- **解密实现**：`wb_api::decrypt_envelope_fields` —— 识别登录态（内存视图）中的 `$wbEncrypted` 字段信封（accessToken/refreshToken/昵称/手机号），整段解密脚本跑在官方 WorkBuddy.exe（`ELECTRON_RUN_AS_NODE=1` node 模式）内：native binding 取编译期 `atRestSecretKey` → `sha256` 推导 protectorKey 与 keyId → 按官方 AAD 规则（`WB-AAD` domain + WBEV1 + sym-v1 + field framing）AES-256-GCM 解密。密钥不落盘、不出进程；**绝不回写原登录态文件**
- **load_login 集成**：accessToken 为信封时自动解密，解出 token 后走原有全链路（额度/签到/记忆/仪表盘全部恢复）；解密失败（无官方 exe / 规则失效）回退 v0.6.6 的明确提示
- **get_all 集成**：账号列表昵称/手机号为信封时批量解密展示，不再出现乱码/空昵称
- **本地自测通过**：官方规则加密 → 解密往返一致（含中文昵称），keyId 校验 `9127dea1…`
- 已知未验证点：加密客户端环境下，Hub 切换账号写回的明文快照能否被新版客户端接受（本机无法构造该环境）；切换校验对加密 token 快照仍拒绝（v0.6.6 行为）
- bump 0.6.6 -> 0.6.7

---

## v0.6.6（2026-09-20）— 新版客户端加密登录态（$wbEncrypted）检测与兼容提示

**背景**：部分用户反馈 Hub 显示「未找到登录态 / 无本地数据目录」。排查确认：新版官方客户端把登录态文件的 `auth.accessToken` 改为加密存储——值从 `eyJ...` 明文字符串变为 `{"$wbEncrypted":1,"envelope":"..."}` dict。Hub 的 `accessToken.as_str()` 取不到值，被误判为「无 token / 未登录」。加密密钥在客户端内部，Hub 无法解密，本版做精准检测与明确提示（不再误导排查）：

- **get_all 新增 `auth_encrypted` 字段**：检测各候选登录态文件的 accessToken 是否为 `$wbEncrypted` dict，命中时返回文件路径
- **账户档案明确提示**：检测到加密登录态时显示「登录态已加密（$wbEncrypted，新版客户端行为）+ 处理建议」，替代误导性的「未找到登录态」；启动日志同步记录
- **切换校验加固**：切换目标快照若为加密 token 格式，明确报错说明原因（Hub 无法解密、写回后客户端也无法使用），不再笼统报「没有保存过登录态」
- bump 0.6.5 -> 0.6.6

---

## v0.6.5（2026-09-20）— 无积分包全站隐藏

- 「最早到期」只统计**还有剩余积分（remain>0）**的积分包；已用尽的包到期即失效，不再参与最早到期计算（单账号视图、全部额度表、导出 MD 一致）
- 已用尽的积分包在**所有位置隐藏**：单账号套餐明细表、到期时间轴、包计数（赠送包 X 包 / 体验版 X 个 / 套餐数）、导出 MD 套餐明细
- 积分池调度建议不受影响（acctEarliest 本就只统计 remain>0 的包）
- bump 0.6.4 -> 0.6.5

---

## v0.6.4（2026-09-20）— 积分池智能调度（提醒式）

- **feat：全部额度表新增「积分池调度建议」横幅。** 全池自动计算每个账号「remain>0 且未过期」的最早积分包（排除不限量/体验版），当推荐账号比当前登录账号**早到期 ≥24h**（或当前账号无紧迫到期积分）时，顶部提示 + ⚡一键切换（复用现有切换：自动备份当前账号 → 优雅退出 WorkBuddy → 换入目标登录态 → 自动重启）。
- **feat：额度表每行新增「切换」按钮**，当前登录账号显示「当前」徽标，任意账号一键对话切换。
- **feat：排名按钮升级三态**：关闭 → 按剩余额度 → **按最快过期**（积分池调度视角）。
- 保守策略参考 [changexbc/workbuddy-switch](https://github.com/changexbc/workbuddy-switch)：24h 阈值避免 prompt 缓存（按账号+会话维度）频繁失效造成隐性浪费；提醒式不打断正在进行的对话，由用户确认后切换。

## v0.6.3（2026-09-20）— main 分支收拢正式版

- **chore：`ui-redesign` 分支合入 `main` 后的首个正式构建**（fast-forward `44b4dbb` → `e85e974`，零冲突）。
- 代码与 v0.6.2 相同（Aurora Glass 界面 + 额度显示修复 + 性能优化），本次发版使 `main` 分支拥有独立于工作分支的正式 Release 产物；远端 `main` 同步推送（`68852a2` → `e85e974`）。

## v0.6.2（2026-09-09）— 性能优化：告别窗口冻结

- **perf：修复「很卡」的根因——全部网络命令从同步改为 `async + spawn_blocking`。**
  Tauri 2 同步命令在主线程执行，网络请求（超时上限 15s/请求）期间整个窗口冻结（点击/滚动全部无响应）。v0.5.35 起启动即拉真实额度数据，感知明显。本次 22 个命令全部后台线程化，UI 永不为网络等待而卡死。
- **perf：多账号批量命令并行化**（`quota_all` / `pet_energy_all` / `buddy_all_status`）：
  原串行逐账号请求（5 账号 × 每账号最多 15s），现 `std::thread::scope` 逐账号一线程并发，总耗时 = 最慢单账号（通常 1~3s）。
  `checkin_all` 保持串行 + 250ms 限速（防风控）。
- **perf(css)：移除大面积滚动区域的 `backdrop-filter`**（侧边栏 22px / 主面板 16px / 顶栏 18px / 吸顶表头 8px），改用高不透明度实色底（视觉几乎无差）；弹窗 / Toast / 小卡片保留玻璃感。滚动时不再每帧重算模糊。

## v0.6.1（2026-09-08）— 三个额度显示修复

- **fix(billing)：新计费三接口把 `DeductionEndTime` 从字符串日期改为毫秒时间戳数字**，旧解析只认字符串导致「最早到期」全显示「长期」+「近期无待用套餐到期」误报。新增 `first_time_val` 兼容两种类型（数字按本地时区格式化），实测 43 条套餐记录全部解析出真实日期。
- **fix(ui)：额度趋势图峰值/日期文字挪出被 `preserveAspectRatio=none` 拉伸变形的 SVG**，改为 HTML 信息行（峰值/当前/区间/记录天数），线条加 `vector-effect=non-scaling-stroke`。
- **fix(ui)：登录态「永远剩 60 天」说明**——实测 JWT `iat` 每日随客户端重新认证自动续签（Keycloak 机制），剩余天数重置为官方行为而非显示错误，界面增加如实说明。

## v0.6.0（2026-09-08）— Aurora Glass 界面重构

- **ui：全新视觉层重写（`ui-redesign` 分支）**：深空底色 + 极光渐变光晕背景、玻璃拟态面板、紫蓝渐变主色（#8b7cff → #4d9dff）；侧边栏登录卡渐变描边、账号行选中发光条、指标卡渐变高亮线、表头大写字距排版、弹窗辉光、紫色调细滚动条。
- 功能零变动：仅重写 `index.html` 视觉层，`main.js` 零改动（动态内容全走 CSS 变量自动继承新皮肤），110 个元素 ID 校验零缺失。

## v0.5.35（2026-09-08）— 计费额度全面恢复

- **fix(billing)：统一附加浏览器 User-Agent，绕过官方网关 WAF 拦截，计费三接口恢复可读。**
  逆向定位 + 实测确认根因：此前的 403（code:10085「请求不合法」）**并非 token 权限限制**，而是网关 WAF 将非浏览器 UA 的 Bearer 请求判为脚本流量拦截——单独附加浏览器 UA 即返回 200 与真实额度数据（Origin/Referer 无关）。
- `make_client()` 统一注入 `BROWSER_UA`，一处覆盖全部官方接口请求（计费 / 签到 / 宠物能量全受益）。
- 修正 v0.5.34 的错误结论文案（「daemon 代理 / 桌面 token 无权限」→「WAF UA 拦截」）。
- 更新界面过期接口名标签为「官方计费三接口 summary/paid/free」。

## v0.5.34（2026-09-08）— 计费接口跟进官方改版

- **fix(billing)：改用官方新计费三接口**（#97550 官方将旧单一 `get-user-resource` 拆分）：
  - `get-user-resource-summary`（聚合）
  - `get-user-resource-paid-packages`（付费包，需 `PackageCodes`）
  - `get-user-resource-free-packages`（免费/赠送/体验包，需 `PackageCodes` + 当日切片窗口）
- 内置逆向自官方客户端的 20 个 `COMMODITY_CODES` 真实码值（付费 9 个 / 免费 11 个）。
- `parse_user_resource` 兼容新旧两种响应结构（`data.Accounts` / `data.Response.Data.Accounts`）。
- 对仍被拒的请求返回 `permission_denied` 标记 + 清晰中文说明，消除额度区满屏原始 403；离线有缓存时回退展示并标注。

## v0.5.33（2026-09-08）— 界面脱敏优化

- **fix(ui)：账号列改干净脱敏显示**。此前 `privacy()` 将值拆 pre/mid/suf 三段 `<span>`，手机号等长串显示为割裂的「三段乱码」。
- 新增 `acctLabel`（手机号→`138****7093`、中文名原样、回退脱敏 uid）、`acctUidMask`（→`3913••d3`）、`maskPhone`，替换表格 / 侧边栏 / 详情 / 备份 / 记忆 / 日志的全部账号显示；JWT 与 API Key 保留「小眼睛」逐段模糊。

## v0.5.32（2026-09-08）— 宠物能量 · 盲盒抽奖

- **feat：新增「宠物能量 · 盲盒抽奖」模块**。逆向 growth-center Web 接口落地：
  - `GET /activity/growth/energy`（能量余额）
  - `GET /activity/growth/buddy/quota`（`affordable` 即「已满可抽」判定，能量 ≥ 每抽消耗 10）
  - `POST /activity/growth/buddy/open`（抽盲盒解锁新 buddy）
- 每账号显示能量是否已满，已满一键抽盲盒；接入「刷新全部」自动加载。

## v0.5.30 – v0.5.31（2026-09-02）— macOS 积分修复

- **fix：Mac 登录态路径兼容**（同时支持 `WorkBuddy` / `CodeBuddyExtension` 两种数据目录）+ 扫描兜底 + 诊断探针，修复 macOS 上积分获取失败。
- 修复 `scan_auth_candidates` 类型错误（`PathBuf` → `AsRef<Path>`）。

## v0.5.26 – v0.5.29（2026-09-01 ~ 09-02）— 切换账号置顶会话迁移

- **fix：修复切换账号后置顶会话不迁移**。切换登录态时同步迁移 LevelDB 渲染层的会话置顶状态；兼容新旧 uid 格式；put 重试 + 合并语义修复切号写入失败；修复移动后借用等编译错误。
- 连带修复切换账号闪退、WorkBuddy 不自动重启等问题（v0.5.25）。

## v0.5.22 – v0.5.24（2026-08-31）— 做减法

- **refactor：删除「账号健康池」**（v0.5.22）、**删除「主客户端未运行」提示条**（v0.5.23）——两功能实际收益不达预期，移除以降低复杂度。
- **refactor：切换账号去掉确认框**，一键直接切换（v0.5.24）。

## v0.5.17 – v0.5.21（2026-08-28）— 账号健康池（实验，已移除）

- 账号健康池：积分感知的账号池（`pool_state.json` 落盘 + 禁用/冷却跳过 + 按积分排序推荐）+ 请求级轮转（round-robin 起始位）+ 临近过期刷新（JWT exp 10 分钟偏移标记 needs_refresh 跳过）。
- 用 Windows ToolHelp32 API 检测 WorkBuddy 进程；修复 macOS 交叉编译（cfg-gate）。

## v0.5.10 – v0.5.16（2026-08-28）— 自动化与硬化批次

- **batch B（v0.5.10）**：一键自动签到全部账号（防重入 + 账号间 250ms 限速）。
- **batch C（v0.5.11）**：前端增强——额度趋势图（本地按日去重记录）、预算条、多账号排名、搜索、星标/标签、脱敏导出 MD。
- **batch D（v0.5.12，未单独打 tag）**：安全硬化——单实例锁、签到冷却状态机、token 快照 0o600 权限、只读 SQLite、缓存原子写；v0.5.13 修复 0o600 权限 cfg-gate 导致的跨平台编译失败。
- **batch E/F（v0.5.14–15）**：签到瞬态指数退避重试、签到账号列表去重 + 100 上限防重复触发风暴。
- **v0.5.16**：修复进程检测误报 + `cmd` 弹窗（`CREATE_NO_WINDOW` 隐藏子进程窗口）；撤销自动定时签到；轮询降频至 60s。

## v0.5.6 – v0.5.9（2026-08-27 ~ 08-28）— 多账号额度与用量

- **全部账号官方额度视图**：每账号用各自登录态查官方额度，与本地用量拼成「双视图」（已用多少 vs 还剩多少），覆盖 dashboard 仅当前登录态的局限；支持逐行签到。
- **用量与对话历史**：读取 `session_usage` 消耗明细，支持 JSON/CSV 导出。
- 借鉴官方 dashboard 补齐到期时间轴 + 多账号记忆画像（v0.5.7）；v0.5.8 移除会话防丢工具（功能并入后续版本）。
- **batch A（v0.5.9）**：额度解析健壮性 + 本地缓存 + 重试 + 全中文错误提示；支持 `ALL_PROXY`。

## v0.5.1 – v0.5.5（2026-08-25 ~ 08-26）— 会话管理与置顶迁移

- **切换账号时迁移渲染层会话置顶状态**（LevelDB 直读写）：置顶不因切号丢失；新增单会话加置顶命令。
- 用 rusqlite 内嵌迁移 `workbuddy.db`，修复 Windows 无 sqlite3 CLI 导致的会话搬迁失败（v0.4.1 同源修复）。
- 会话自检/恢复 + 切账号提示面板（v0.5.3）；会话防丢工具：导出 / 置顶诊断 / 悬空清理（v0.5.5）。

## v0.5.0（2026-08-24）— 架构整理

- 多轮逻辑修复与会话搬迁完善；version bump 收口。

## v0.4.0 – v0.4.1（2026-08-24 ~ 08-25）— 数据安全里程碑

- **fix：彻底移除「聚合 ID 合并会话」方案**（v0.4.0）。该方案在 Windows 上改写 `workbuddy.db` 的 `sessions.user_id`，导致多账号会话归属混淆、切换即丢数据。确立设计红线：**切换只换登录态文件，绝不碰会话数据库**。
- 修复切换后 WorkBuddy 不启动（`Command::spawn()` 异步拉起）与双账号昵称串号。
- **fix：用 rusqlite 内嵌迁移 workbuddy.db**（v0.4.1），修复 Windows 会话搬迁失败。

## v0.3.0 – v0.3.1（2026-08-21 ~ 08-24）— 双平台发布

- **feat：多账号批量签到 + 全部账号宠物状态 / 一键派出 / 一键领取**。
- 账号枚举补 `allAccounts` 来源 + 切换即时生成快照（未手动备份过的账号也能直接切）。
- CI 守卫；双平台精确 bundle 目标（Win：NSIS + 便携 zip / Mac：dmg + app）；修复 Windows 便携版打包。
- v0.3.1：清理 README 中已删除的「软件内添加账号」遗留描述。

## v0.2.x 及更早（2026-08 上旬）

- 项目启动：Tauri 2 + Rust 桌面应用雏形；修复多账号切换；CI 自动构建 Win/Mac。
- 宠物自动探险面板上线；修复启动自动加载、派出宠物类型错误等一批早期问题。
- 移除「软件内添加账号」与浏览器登录捕获方案（ reverted，改走「本机已登录账号」路线）。

---

## 图例

- **feat** 新功能 ｜ **fix** 缺陷修复 ｜ **refactor** 重构/移除 ｜ batch A–F 为同日连续迭代的批次命名。
- 未单独打 tag 的版本（v0.5.12 / v0.5.20 / v0.5.30）随相邻 tag 一并发布。
