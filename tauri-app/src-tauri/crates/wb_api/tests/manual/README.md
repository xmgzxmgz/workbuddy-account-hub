# 手动调试脚本（不在 CI 跑）

需要真实环境（登录态/网络/at-rest-key）。何时跑哪个见
`crates/account_ops/tests/manual/README.md` 的对照表——两个目录的脚本覆盖同类症状。

wb_api 侧专属：
- `mac_decrypt_real`：macOS 登录态字段解密（需 at-rest-key）
- `region_real`：海外域名路由
- `atrest_seal_roundtrip`：$wbEncrypted 封装→解包闭环
- `probe_all_apis`：全部官方接口连通性（会真实发请求）
- `probe_current_identity` / `diag_vault`：本机登录态/保险库诊断
