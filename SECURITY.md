# Security Policy

## 支持的版本

只对**最新 release**（以及 `main` 上的最新提交）提供安全修复；旧版本请先升级。

## 报告漏洞

请**不要**用公开 issue 报告安全问题。优先走 GitHub 私密漏洞报告：

仓库页 → **Security** → **Report a vulnerability**

如果报告需要带样本（`workbuddy.db`、leveldb、`events.jsonl`、`decrypt_debug.log` 等），
请先**脱敏**（token、账号 uid、本机路径），再在私密报告里单独附上；
不要贴进公开 issue 或 PR。

收到后会尽快确认并评估，修复发布后在 release note 里说明致谢（如报告者愿意）。

## 不在范围内

- 需要本机已登录 / 管理员权限才能触发的自伤型问题
- 纯前端「防误触口令」（如设置页口令）：它只挡展示现场的误点，不是权限边界；
  真正的权限由网关密钥与后端接口承担
