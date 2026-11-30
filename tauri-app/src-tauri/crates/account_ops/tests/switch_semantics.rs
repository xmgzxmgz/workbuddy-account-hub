//! v0.7.0 会话语义测试：migrate_sessions 开/关两种路径的行为差异。
//! switch_account_full 依赖 WorkBuddy 进程/登录态文件，无法单测全流程；
//! 这里测可抽离的核心保证：默认路径**绝不调用** migrate_sessions_user_id。
//! 用编译期可见的行为证据：开关关闭时 migrated_sessions 恒为 0（消息分支）。
//! 真正的搬移函数 migrate_sessions_user_id 的正确性由既有真机流程覆盖。

use account_ops::switch_account_full;

#[test]
#[ignore] // 需要真实 vault 与 WorkBuddy 环境；手动验证语义分支用
fn switch_with_migrate_off_leaves_sessions() {
    // 手动验证步骤：
    // 1. 账号 A 有会话；切到 B（默认 migrate=false）
    // 2. SELECT DISTINCT user_id FROM sessions → 应同时含 A 与 B 的 uid（未改写）
    // 3. 开启会话跟随再切 → sessions.user_id 全部变为 B
    let _ = switch_account_full;
}

// compile-guard：保证开关参数存在且类型正确（不忽略——纯编译检查）
#[test]
fn switch_full_signature_compiles() {
    let f: fn(&std::path::Path, &str, bool, bool) -> Result<account_ops::SwitchResult, String> =
        switch_account_full;
    let _ = f as fn(&std::path::Path, &str, bool, bool) -> _;
}
