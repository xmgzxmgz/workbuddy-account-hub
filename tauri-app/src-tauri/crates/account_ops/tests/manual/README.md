# 手动调试脚本（不在 CI 跑）

这些测试需要真实 WorkBuddy 环境（登录态文件、网络、本机 vault），标 `#[ignore]` 不进 CI。
**它们是诊断工具，不是回归测试**——排查具体问题时按需跑。

## 什么时候跑什么

| 症状 | 跑哪个 | 命令 |
|---|---|---|
| 切换后账号列表缺人 | `list_nicknames_real` | `cargo test -p account_ops --test list_nicknames_real -- --ignored --nocapture` |
| 切换后对话消失/归属错 | `refresh_real`（含 sessions 归属 dump） | `cargo test -p account_ops --test refresh_real -- --ignored --nocapture` |
| 额度/签到接口失败 | `preflight_real` | `cargo test -p account_ops --test preflight_real -- --ignored --nocapture` |
| mac 登录态解密失败（$wbEncrypted） | `mac_decrypt_real` | `cargo test -p wb_api --test mac_decrypt_real -- --ignored --nocapture` |
| 海外版/区域路由问题 | `region_real` | `cargo test -p wb_api --test region_real -- --ignored --nocapture` |
| 加密封装 roundtrip 验证 | `atrest_seal_roundtrip` | `cargo test -p wb_api --test atrest_seal_roundtrip -- --ignored --nocapture` |
| 登录态文件路径找不到 | `probe_current_identity` / `diag_vault` | `cargo test -p wb_api --test <名> -- --ignored --nocapture` |
| 全接口连通性一览 | `probe_all_apis` | `cargo test -p wb_api --test probe_all_apis -- --ignored --nocapture` |

## 注意

- `refresh_real` / `probe_all_apis` 会**真实请求官方接口**，别在风控敏感时段反复跑
- `mac_decrypt_real` 需要 `~/.workbuddy-account-hub/at-rest-key`（见 wb_enc.rs 模块注释）
- 输出带账号昵称/UID 片段，**贴 issue 前先脱敏**
