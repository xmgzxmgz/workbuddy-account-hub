# 手动调试脚本（已移回 tests/ 顶层）

v0.7.6 修正：v0.7.0 曾把它们移进 `manual/` 子目录，但 **cargo 只识别 `tests/*.rs` 顶层文件**，
子目录里的 `.rs` 不会被编译成 test target —— 等于手动脚本彻底跑不了。现已移回顶层并加
`_manual` 后缀：

  - tests/mac_decrypt_real_manual.rs
  - tests/region_real_manual.rs
  - tests/probe_current_identity_manual.rs
  - tests/diag_vault_manual.rs
  - tests/client_arch_probe_manual.rs
  - tests/probe_all_apis_manual.rs

跑法：`cargo test -p wb_api --test <文件名去掉.rs> -- --ignored --nocapture`
例：`cargo test -p wb_api --test preflight_real_manual -- --ignored --nocapture`
