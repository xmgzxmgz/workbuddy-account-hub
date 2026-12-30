//! WorkBuddy 账户中枢 — 纯文件 / 进程操作逻辑
//!
//! 该 crate 不依赖 tauri、不发起网络请求，只负责：
//!   1. 枚举本机 WorkBuddy 账号（读取 local_storage 登记表 + 登录态文件）
//!   2. 快照当前账号状态（local_storage + 登录态文件）
//!   3. 切换账号（整体换入目标账号快照，自动备份可回滚）
//!   4. 退出 / 启动 WorkBuddy
//!
//! 切换设计参考 CC Switch：切换完成后返回 `restart_required=true`，
//! 由前端提示用户"重启 WorkBuddy 使登录态生效"，不自动强杀后硬启。

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
#[cfg(windows)]
use std::os::windows::process::CommandExt; // 提供 creation_flags（隐藏子进程控制台窗口）
use std::process::Command;
#[cfg(windows)]
use windows::Win32::System::Diagnostics::ToolHelp::{
    CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
};
#[cfg(windows)]
use windows::Win32::Foundation::CloseHandle;
use rusqlite::{Connection, OpenFlags};

// 渲染层会话置顶状态存储在 Electron localStorage（leveldb）里，键名形如
// `wb:conversation-list:expanded-state:u:<uid>`，值 JSON 含 `{"pinned":true,...}`。
// 切换账号时需把 `u:<旧uid>` 键复制为 `u:<新uid>`（见 migrate_renderer_pin_state）。
use leveldb::database::Database;
use leveldb::iterator::{Iterable, LevelDBIterator};
use leveldb::kv::KV;
use leveldb::options::{Options, ReadOptions, WriteOptions};
use db_key::Key;

#[derive(Serialize)]
pub struct AccountInfo {
    /// 账号键（vault 目录名 / 所有命令的标识）：`<uid>` 或 `<uid>@<enterpriseId>`
    pub key: String,
    /// 真实 uid（同一账号的个人版与企业版共用同一个 uid）
    pub uid: String,
    pub nickname: Option<String>,
    pub current: bool,
    pub has_snapshot: bool,
    /// 企业版才有
    pub enterprise_id: Option<String>,
    /// "personal" | "enterprise"
    pub form: String,
}

#[derive(Serialize)]
pub struct SwitchResult {
    pub restart_required: bool,
    pub restart_workbuddy: bool,
    pub aggregate_id: String,
    pub message: String,
    pub uid: String,
}

/// 一份历史备份的元数据（历史备份页展示用）
#[derive(Serialize)]
pub struct BackupMeta {
    pub uid: String,
    pub ts: String,
    pub file_count: usize,
    pub auth_included: bool,
    pub bytes: u64,
    pub local_files: Vec<String>,
    pub auth_file_name: Option<String>,
    pub is_latest: bool,
}

/// Hub 自身配置目录：~/.workbuddy-account-hub
pub fn hub_home() -> PathBuf {
    home().join(".workbuddy-account-hub")
}

/// 用户主目录。Windows 桌面 GUI 进程通常不设置 `$HOME`，故 Windows 优先用 `$USERPROFILE`
/// （指向 C:\Users\<user>），否则会 fallback 成进程当前工作目录「.」，导致 vault / local_storage
/// 被写到错误位置、快照与枚举全部失效。macOS 用 `$HOME`。
fn home() -> PathBuf {
    if cfg!(target_os = "windows") {
        PathBuf::from(
            std::env::var("USERPROFILE").unwrap_or_else(|_| ".".into()),
        )
    } else {
        PathBuf::from(std::env::var("HOME").unwrap_or_else(|_| ".".into()))
    }
}

/// WorkBuddy 本地数据根
pub fn workbuddy_home() -> PathBuf {
    home().join(".workbuddy")
}

/// 本机 local_storage 目录（账号登记表 + 各账号配置所在）
pub fn local_storage_dir() -> PathBuf {
    workbuddy_home().join("local_storage")
}

/// 登录态文件（v5.3.8+ 明文 JSON，新版为 `$wbEncrypted` 加密字段，含 accessToken）。
/// 切换账号必须连它一起换。
///
/// ⚠️ v0.6.16 修复（issue #3 问题 A）：不再用「硬编码优先级取第一个存在的路径」。
/// 原因：客户端 5.8.3 起同机可能并存精确名 + 一批轮转备份，且落盘目录随版本变动；
/// 旧逻辑会稳定选中**客户端已不再读写**的陈旧文件，写进去后 Hub 报切换成功、
/// 客户端登录账号却毫无变化。现统一委托 `wb_api::active_auth_file()`：
/// 候选集 = 硬编码已知路径 + 目录扫描兜底，再按「精确名优先 → mtime 最新」择优。
pub fn auth_file() -> Option<PathBuf> {
    wb_api::active_auth_file()
}

/// 保险库根目录（按 uid 分桶）
pub fn vault_dir() -> PathBuf {
    home().join(".workbuddy-account-hub").join("vault")
}

/// ⚠️ 历史警示（已彻底移除实现）：
/// 曾有一个 `rewrite_sessions_to_aggregate` 函数会把 workbuddy.db 的 sessions.user_id
/// 改写成某个 uid，用于「多账号会话合并」。该做法在 Windows 上会导致：
///   1) 会话归属信息被永久混淆、无法还原「原属哪个账号」；
///   2) 每次切换都把全部对话搬给目标账号，造成对话被改乱。
///
// 历史说明：WorkBuddy 在 Windows 上以登录态 token 的 `sub` 隔离会话，两个账号本就该各看各的对话。
// 切换 = 只换登录态（真实 token + 真实 uid），绝不改写会话库（见 switch_account_opts）。
pub fn current_uid() -> Option<String> {
    let f = auth_file()?;
    let s = std::fs::read_to_string(&f).ok()?;
    let v: serde_json::Value = serde_json::from_str(&s).ok()?;
    v.get("account")
        .and_then(|a| a.get("uid"))
        .and_then(|u| u.as_str())
        .map(|s| s.to_string())
}

// ---------------------------------------------------------------------------
// 账号键（account key）：区分「同一账号的个人版 / 企业版」
//
// 背景（v0.6.24）：同一个 OneID 账号可以同时拥有个人版与企业版身份，
// 两者 **uid 完全相同**，只差 `account.type`（personal / ultimate）与
// `account.enterpriseId`。此前 vault 以 uid 作目录名，两种形态共用同一个槽位，
// 结果是「切一次覆盖一份」——实测同一账号的 history 里能看到 ultimate 与
// personal 反复互相顶掉。
//
// 现在目录名改用 accountKey：
//   个人版  vault/<uid>
//   企业版  vault/<uid>@<enterpriseId>
// 旧目录（纯 uid）天然继续表示个人版，向后兼容。
// ---------------------------------------------------------------------------

/// 拼账号键。enterpriseId 为空/缺失时就是纯 uid（个人版）。
pub fn account_key(uid: &str, enterprise_id: Option<&str>) -> String {
    match enterprise_id {
        Some(e) if !e.trim().is_empty() => format!("{}@{}", uid.trim(), e.trim()),
        _ => uid.trim().to_string(),
    }
}

/// 拆账号键 → (uid, enterpriseId)
pub fn parse_key(key: &str) -> (&str, Option<&str>) {
    match key.split_once('@') {
        Some((u, e)) if !e.is_empty() => (u, Some(e)),
        _ => (key, None),
    }
}

/// 从一个 account JSON 对象算出账号键（读 type/enterpriseId）
pub fn key_of_account(acc: &Value) -> Option<String> {
    let uid = acc.get("uid")?.as_str()?;
    if uid.is_empty() { return None; }
    let eid = acc.get("enterpriseId").and_then(|x| x.as_str());
    Some(account_key(uid, eid))
}

/// 当前登录态所属的账号键（决定 snapshot 该写进哪个槽位）
pub fn current_account_key() -> Option<String> {
    let f = auth_file()?;
    let s = std::fs::read_to_string(&f).ok()?;
    let v: serde_json::Value = serde_json::from_str(&s).ok()?;
    key_of_account(v.get("account")?)
}

/// 旧接口保留：只要 uid（用于展示与 JWT 比对，不用于路径）
pub fn current_enterprise_id() -> Option<String> {
    let f = auth_file()?;
    let s = std::fs::read_to_string(&f).ok()?;
    let v: serde_json::Value = serde_json::from_str(&s).ok()?;
    v.get("account")
        .and_then(|a| a.get("enterpriseId"))
        .and_then(|x| x.as_str())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
}

/// 在 local_storage 中收集账号登记表中的全部账号（JSON 数组 [{userId, data}, ...]）。
///
/// 关键修复：不再「返回第一个能解析的登记表」，而是遍历所有 `.info` 登记表，
/// 把里面出现的所有 `userId` 合并成并集（去重）。原因：WorkBuddy 官方客户端
/// 会在账号切换/刷新时把某个 entry_xxx.info 压缩成「仅当前账号」，
/// 若只取第一个命中就会丢账号 —— 合并所有登记表 + 下面 list_accounts 的
/// vault 枚举兜底，才能保证侧边栏永远显示全部已保存账号、可切换。
fn find_registry() -> Vec<(String, Option<String>)> {
    let ls = local_storage_dir();
    let mut seen = std::collections::HashSet::new();
    let mut out = Vec::new();
    let rd = std::fs::read_dir(&ls).ok();
    for e in rd.into_iter().flat_map(|r| r.flatten()) {
        let p = e.path();
        if p.extension().and_then(|s| s.to_str()) != Some("info") { continue; }
        let Ok(s) = std::fs::read_to_string(&p) else { continue; };
        let Ok(arr) = serde_json::from_str::<Vec<serde_json::Value>>(&s) else { continue; };
        for item in arr {
            let Some(uid) = item.get("userId").and_then(|x| x.as_str()) else { continue; };
            let uid = uid.to_string();
            if seen.insert(uid.clone()) {
                let nick = item
                    .get("data")
                    .and_then(|d| d.get("nickname"))
                    .and_then(|x| x.as_str())
                    .map(|s| s.to_string());
                out.push((uid, nick));
            }
        }
    }
    out
}

/// 从当前登录态文件(workbuddy-desktop.info)的顶层 `allAccounts` 提取本机「所有登录过的账号」。
/// 这是最权威的来源：只要某账号在此机登录过，就会出现在 allAccounts。
/// 之前的枚举只依赖 local_storage 登记表 + vault 快照，当官方把登记表压缩成「仅当前账号」、
/// 且该账号尚未快照时就会丢账号（表现为侧边栏「不显示所有账号」）。补上 allAccounts 来源可根治。
/// 返回 (accountKey, uid, nickname)。
///
/// key 由 `uid` + `enterpriseId` 组成：同一账号的个人版与企业版会在
/// allAccounts 里各占一项（enterpriseId 为空 vs 非空），因此会产出两个 key。
fn auth_accounts() -> Vec<(String, String, Option<String>)> {
    let Some(f) = auth_file() else { return Vec::new(); };
    let Ok(s) = std::fs::read_to_string(&f) else { return Vec::new(); };
    let Ok(v) = serde_json::from_str::<Value>(&s) else { return Vec::new(); };
    // 用普通 fn 而非闭包：闭包会把 &mut out 借到作用域结束，后面 out.is_empty() 会冲突
    fn collect(out: &mut Vec<(String, String, Option<String>)>, acc: &Value) {
        let Some(uid) = acc.get("uid").and_then(|u| u.as_str()) else { return; };
        if uid.is_empty() { return; }
        let key = account_key(uid, acc.get("enterpriseId").and_then(|x| x.as_str()));
        let nick = acc.get("nickname").and_then(|x| x.as_str()).map(|s| s.to_string());
        out.push((key, uid.to_string(), nick));
    }
    let mut out = Vec::new();
    if let Some(arr) = v.get("allAccounts").and_then(|x| x.as_array()) {
        for item in arr { collect(&mut out, item); }
    }
    // allAccounts 为空时兜底：至少保留当前 account
    if out.is_empty() {
        if let Some(acc) = v.get("account") { collect(&mut out, acc); }
    }
    out
}

/// 从保险库(vault)目录枚举所有已保存账号的 uid（只要有 snapshot/history 目录就算）。
/// 兜底来源：即使官方登记表被压缩丢失账号，只要之前快照过，这里就能找回并可切换。
/// 从 vault 目录枚举所有账号键（目录名即 key，企业版形如 `<uid>@<eid>`）。
fn vault_account_keys(vault: &Path) -> Vec<String> {
    let mut keys = Vec::new();
    let Ok(rd) = std::fs::read_dir(vault) else { return keys; };
    for e in rd.flatten() {
        let p = e.path();
        if !p.is_dir() { continue; }
        if let Some(name) = p.file_name().and_then(|s| s.to_str()) {
            // 排除 .trash / .tmp 这类隐藏目录，避免删除过的账号被当成有效账号扫回来
            if name.starts_with('.') { continue; }
            if name.contains('-') && (p.join("snapshot").exists() || p.join("history").exists()) {
                keys.push(name.to_string());
            }
        }
    }
    keys
}

/// 从 vault 快照批量解析昵称，返回 uid → 昵称（仅含解析成功的条目）。
/// 优先级：该账号快照的 local_storage 登记表 > auth.info 兜底。
/// 新版客户端（5.6.0+）快照落盘为 $wbEncrypted 加密格式，这里统一在内存中解密
/// （与 switch_auth_to 同策略，绝不回写快照文件）；所有待解字段合并为一次
/// wb_api::decrypt_envelope_map 调用，Windows 下即一次官方 exe worker spawn，
/// 避免逐账号起进程拖慢列表刷新。
fn nicknames_bulk(vault: &Path, uids: &[String]) -> std::collections::HashMap<String, String> {
    let mut out = std::collections::HashMap::new();
    let mut pending: serde_json::Map<String, Value> = serde_json::Map::new();

    // 阶段 1：登记表快照（vault/<uid>/snapshot/local_storage/*.info）
    for uid in uids {
        let snap_ls = vault.join(uid).join("snapshot").join("local_storage");
        let mut done = false;
        if let Ok(rd) = std::fs::read_dir(&snap_ls) {
            'files: for e in rd.flatten() {
                let p = e.path();
                if p.extension().and_then(|s| s.to_str()) != Some("info") { continue; }
                let Ok(s) = std::fs::read_to_string(&p) else { continue; };
                let Ok(arr) = serde_json::from_str::<Vec<serde_json::Value>>(&s) else { continue; };
                for item in &arr {
                    if item.get("userId").and_then(|x| x.as_str()) != Some(uid.as_str()) { continue; }
                    match item.get("data").and_then(|d| d.get("nickname")) {
                        // 明文昵称直接采用（空串视同缺失，回退 auth.info）
                        Some(Value::String(s)) if !s.is_empty() => {
                            out.insert(uid.clone(), s.clone());
                            done = true;
                        }
                        // 加密信封：收集起来稍后批量解密
                        Some(env) if env.is_object() && env.get("$wbEncrypted").is_some() => {
                            pending.insert(format!("reg:{uid}"), env.clone());
                            done = true;
                        }
                        _ => {}
                    }
                    if done { break 'files; }
                }
            }
        }
    }

    // 阶段 2：auth.info 兜底（登记表没给昵称的账号）
    for uid in uids {
        if out.contains_key(uid) || pending.contains_key(&format!("reg:{uid}")) { continue; }
        let auth_p = vault.join(uid).join("snapshot").join("auth.info");
        let Ok(s) = std::fs::read_to_string(&auth_p) else { continue; };
        let Ok(v) = serde_json::from_str::<Value>(&s) else { continue; };
        match v.get("account").and_then(|a| a.get("nickname")) {
            Some(Value::String(s)) if !s.is_empty() => { out.insert(uid.clone(), s.clone()); }
            Some(env) if env.is_object() && env.get("$wbEncrypted").is_some() => {
                pending.insert(format!("acct:{uid}"), env.clone());
            }
            _ => {}
        }
    }

    // 阶段 3：一次批量解密并回填（macOS 进程内原生解密；Windows 合并为一次 worker 调用）
    let resolved = wb_api::decrypt_envelope_map(&pending);
    for (key, val) in resolved {
        let Some(plain) = val else { continue; };
        if let Some(uid) = key.strip_prefix("reg:").or_else(|| key.strip_prefix("acct:")) {
            out.insert(uid.to_string(), plain);
        }
    }
    out
}

fn snapshot_exists(vault: &Path, uid: &str) -> bool {
    vault.join(uid).join("snapshot").exists()
}

/// 枚举本机账号 + 当前账号 + 是否已快照
///
/// 账号来源合并三处，保证不丢：
///   1. local_storage 所有登记表并集（find_registry）
///   2. vault 目录下所有已有 snapshot/history 的账号（兜底，防登记表被官方压缩丢账号）
///   3. 当前登录账号（永远展示）
///      昵称优先级：在线文件/登记表明文 > vault 快照兜底（批量内存解密加密快照）。
///      把「目录名是裸 uid、但快照内容其实带 enterpriseId」的历史数据迁移到 `<uid>@<eid>`。
///
/// v0.6.23 及以前的 vault 只用 uid 作目录名，企业版快照会以裸 uid 目录存放，
/// 与个人版共用槽位。升级后必须先把这些目录改名，否则：
///   ① 列表里它会被当成个人版（key 无 @）；
///   ② 再保存一次个人版就会把企业版快照顶掉——正是这次要修的问题。
///
/// 幂等、可重复调用；目标目录已存在时保守跳过（保留现状，不覆盖任何数据）。
pub fn migrate_legacy_snapshots(vault: &Path) {
    let Ok(rd) = std::fs::read_dir(vault) else { return; };
    for e in rd.flatten() {
        let p = e.path();
        if !p.is_dir() { continue; }
        let Some(name) = p.file_name().and_then(|s| s.to_str()) else { continue; };
        if name.starts_with('.') || name.contains('@') { continue; }
        let auth = p.join("snapshot").join("auth.info");
        let Ok(txt) = std::fs::read_to_string(&auth) else { continue; };
        let Ok(v) = serde_json::from_str::<Value>(&txt) else { continue; };
        let Some(acc) = v.get("account") else { continue; };
        let Some(eid) = acc.get("enterpriseId").and_then(|x| x.as_str()).filter(|s| !s.is_empty()) else { continue; };
        let Some(uid) = acc.get("uid").and_then(|x| x.as_str()) else { continue; };
        let target_name = account_key(uid, Some(eid));
        let target = vault.join(&target_name);
        if target.exists() {
            // 两份都在：不动，交给用户决定（可能是手动复制出来的）
            continue;
        }
        let _ = std::fs::rename(&p, &target);
    }

    // 第二遍：无论目录是不是本次刚改名的，只要存在 `<uid>@<eid>` 而 `<uid>` 槽位缺失，
    // 就尝试用 history 里最近一份个人版备份把个人版槽位补回来
    // （这样用户不用为了切回个人版再去客户端重新登录）。
    if let Ok(rd) = std::fs::read_dir(vault) {
        for e in rd.flatten() {
            let p = e.path();
            if !p.is_dir() { continue; }
            let Some(name) = p.file_name().and_then(|s| s.to_str()) else { continue; };
            let (uid, eid) = parse_key(name);
            if eid.is_none() { continue; }
            restore_personal_slot(vault, uid, &p);
        }
    }
}

/// 从 `<uid>@<eid>` 目录的 history 里找回最近一份**个人版**快照，
/// 重建 `vault/<uid>/snapshot/`（个人版槽位）。已存在则不动。
fn restore_personal_slot(vault: &Path, uid: &str, ent_dir: &Path) {
    let target = vault.join(uid);
    if target.join("snapshot").exists() { return; }   // 已有个人版快照，不覆盖
    let hist = ent_dir.join("history");
    let Ok(rd) = std::fs::read_dir(&hist) else { return; };

    let mut cands: Vec<(u64, PathBuf)> = Vec::new();
    for e in rd.flatten() {
        let dir = e.path();
        let auth = dir.join("auth.info");
        let Ok(txt) = std::fs::read_to_string(&auth) else { continue; };
        let Ok(v) = serde_json::from_str::<Value>(&txt) else { continue; };
        let Some(acc) = v.get("account") else { continue; };
        // 只认真正的个人版：无 enterpriseId
        let is_personal = acc.get("enterpriseId").and_then(|x| x.as_str()).unwrap_or("").is_empty();
        if !is_personal { continue; }
        let ts = dir.file_name().and_then(|s| s.to_str()).unwrap_or("0").parse::<u64>().unwrap_or(0);
        cands.push((ts, dir));
    }
    if cands.is_empty() { return; }
    cands.sort_unstable_by_key(|b| std::cmp::Reverse(b.0));
    let src = &cands[0].1;
    let snap = target.join("snapshot");
    if copy_dir_all(src, &snap).is_ok() {
        // 历史目录里的 auth.info 就是快照本体，其余文件（local_storage 等）同样搬过来
        let _ = std::fs::remove_file(snap.join("workbuddy.db.bak"));
    }
}

/// 全 vault 总量清理（v0.7.2）：总备份体积 > 300MB 时跨账号从最旧删。
/// 真实数据：9 账号共 589MB，单账号上限永不触发——总量才是实际约束。
fn cleanup_vault_total(vault: &Path) -> usize {
    const VAULT_MAX_BYTES: u64 = 300 * 1024 * 1024;
    let Ok(rd) = std::fs::read_dir(vault) else { return 0 };
    // 收集所有 (ts, size, path)，ts 取目录名（毫秒时间戳）
    let mut all: Vec<(u64, u64, std::path::PathBuf)> = Vec::new();
    for e in rd.flatten() {
        let p = e.path();
        if !p.is_dir() { continue; }
        let hist = p.join("history");
        let Ok(hrd) = std::fs::read_dir(&hist) else { continue };
        for d in hrd.flatten() {
            let n = d.file_name().to_str().unwrap_or("").to_string();
            let Ok(ts) = n.parse::<u64>() else { continue };
            all.push((ts, dir_size(&d.path()), d.path()));
        }
    }
    let total: u64 = all.iter().map(|(_, s, _)| s).sum();
    if total <= VAULT_MAX_BYTES { return 0; }
    all.sort_by_key(|(ts, _, _)| *ts);
    let mut cur = total;
    let mut removed = 0usize;
    for (_, sz, dir) in &all {
        if cur <= VAULT_MAX_BYTES { break; }
        if std::fs::remove_dir_all(dir).is_ok() { cur -= sz; removed += 1; }
    }
    removed
}

/// vault 保洁：每个账号键的 history 只保留最近 `KEEP` 份，回收站超 30 天的清掉。
/// 之前没有任何上限——每次切换/保存都追加，`list_backups` 会越来越慢、磁盘缓慢膨胀。
/// 在 `list_accounts` 里顺带触发，幂等、失败静默（清理失败不影响功能）。
pub fn cleanup_vault(vault: &Path) {
    cleanup_vault_total(vault);   // v0.7.2：先做全局总量清理
    // v0.7.7：20 份太宽松。db 瘦身后每份仍有 10MB（local_storage 占大头且不能裁），
    // 20 份 × 9 账号 ≈ 1.8GB 上限。降到 5 份与 MAX_BACKUPS 对齐——
    // 历史备份的价值在"最近几次出问题能回滚"，留 5 份足够，旧的不再有用。
    const KEEP: usize = 5;
    const TRASH_MAX_AGE_MS: u128 = 30 * 24 * 3600 * 1000;
    let Ok(rd) = std::fs::read_dir(vault) else { return; };
    for e in rd.flatten() {
        let p = e.path();
        if !p.is_dir() { continue; }
        let Some(name) = p.file_name().and_then(|s| s.to_str()) else { continue };
        if name.starts_with('.') { continue; }
        let hist = p.join("history");
        let Ok(hrd) = std::fs::read_dir(&hist) else { continue };
        cleanup_history_by_size(&hist);  // v0.6.38：体积上限（120MB/账号）
        // 目录名是毫秒时间戳，按数值排序，最大的（最新的）保留 KEEP 份
        let mut entries: Vec<(u64, std::path::PathBuf)> = hrd
            .flatten()
            .filter_map(|d| {
                // DirEntry::file_name() 直接返回 OsString（非 Option），此处只有一个 ?
                let n = d.file_name().to_str()?.to_string();
                let ts: u64 = n.parse().ok()?;
                Some((ts, d.path()))
            })
            .collect();
        if entries.len() > KEEP {
            entries.sort_by_key(|(ts, _)| *ts);
            let excess = entries.len() - KEEP;
            for (_, dir) in entries.into_iter().take(excess) {
                let _ = std::fs::remove_dir_all(dir);
            }
        }
    }
    // 回收站：`vault/.trash/<uid>.<ms-ts>/`，超 30 天整个删掉
    let trash = vault.join(".trash");
    let now = now_ms_i64() as u128;
    if let Ok(trd) = std::fs::read_dir(&trash) {
        for d in trd.flatten() {
            let dir = d.path();
            let Some(n) = dir.file_name().and_then(|s| s.to_str()) else { continue };
            let Some((_uid, ts)) = n.rsplit_once('.') else { continue };
            let Ok(ts) = ts.parse::<u128>() else { continue };
            if now.saturating_sub(ts) > TRASH_MAX_AGE_MS {
                let _ = std::fs::remove_dir_all(&dir);
            }
        }
    }
}

pub fn list_accounts(vault: &Path) -> Vec<AccountInfo> {
    // 先把历史遗留的「裸 uid 目录装着企业版快照」改名，否则会被误判为个人版并互相覆盖
    migrate_legacy_snapshots(vault);
    // 顺带保洁（幂等）：history 只留最近 20 份、回收站清 30 天前的
    cleanup_vault(vault);
    // spaces Watcher（v0.6.36，issue #6）：官方客户端自己切换（不经 Hub）时 spaces
    // 不跟随 sessions 归并——每次 Hub 启动检测归属不一致就静默修一次（幂等、只碰活行）。
    if let Some(uid) = current_uid() {
        if let Some(db) = workbuddy_db_path() {
            // 只在归属确实不一致时才写库（避免每次启动都开事务）
            if let Ok(needs) = spaces_need_repair(&db, &uid) {
                if needs { let _ = repair_spaces(&db, &uid); }
            }
        }
    }
    let cur_key = current_account_key();
    let mut order: Vec<String> = Vec::new();                 // 账号键
    let mut seen = std::collections::HashSet::new();
    let mut uid_of: std::collections::HashMap<String, String> = std::collections::HashMap::new();
    let mut live_nick: std::collections::HashMap<String, String> = std::collections::HashMap::new();

    // 0) 当前登录态文件里的 allAccounts（最权威：本机所有登录过的账号，含尚未快照的）
    //   同一 uid 的个人版与企业版会各出一项，key 不同 → 都保留。
    for (key, uid, nick) in auth_accounts() {
        if seen.insert(key.clone()) {
            // 空串视同缺失（新版客户端登记表昵称可能全为空），回退 vault 快照解析
            if let Some(n) = nick.filter(|s| !s.is_empty()) {
                live_nick.insert(key.clone(), n);
            }
            uid_of.insert(key.clone(), uid);
            order.push(key);
        }
    }

    // 1) 合并所有登记表（登记表只有 uid、没有 enterpriseId → 只能代表个人版）
    //    仅当这个 uid 还没有任何 key 时才占位，否则会多出一个「幽灵个人版」条目。
    for (uid, nick) in find_registry() {
        let already = order.iter().any(|k| parse_key(k).0 == uid);
        if already { continue; }
        let key = uid.clone();
        if seen.insert(key.clone()) {
            if let Some(n) = nick.filter(|s| !s.is_empty()) {
                live_nick.insert(key.clone(), n);
            }
            uid_of.insert(key.clone(), uid);
            order.push(key);
        }
    }

    // 2) vault 兜底：登记表里没有的已快照账号也补进来（可切换）
    for key in vault_account_keys(vault) {
        if seen.insert(key.clone()) {
            let (uid, _eid) = parse_key(&key);
            uid_of.insert(key.clone(), uid.to_string());
            order.push(key);
        }
    }

    // 3) 确保当前账号始终出现
    if let Some(c) = &cur_key {
        if seen.insert(c.clone()) {
            let (uid, _eid) = parse_key(c);
            uid_of.insert(c.clone(), uid.to_string());
            order.push(c.clone());
        }
    }

    // vault 快照昵称批量解析：所有 $wbEncrypted 信封集中起来一次解密
    // （Windows 下合并为一次官方 exe worker 调用，避免逐账号起进程）
    let vault_nicks = nicknames_bulk(vault, &order);

    // 用户主动删除/隐藏的账号不再出现。v0.6.27 修正：只按账号键判断——
    // 之前还会把纯 uid 一并比对，等于删除企业版会连带隐藏同账号的个人版，
    // 与「删除针对具体形态」的语义矛盾。
    let ignored = ignored_uids();
    order.retain(|k| !ignored.contains(k));

    order
        .into_iter()
        .map(|key| {
            let (uid, eid) = parse_key(&key);
            AccountInfo {
                nickname: live_nick.get(&key).cloned().or_else(|| vault_nicks.get(&key).cloned()),
                current: cur_key.as_deref() == Some(key.as_str()),
                has_snapshot: snapshot_exists(vault, &key),
                enterprise_id: eid.map(|s| s.to_string()),
                form: if eid.is_some() { "enterprise".to_string() } else { "personal".to_string() },
                uid: uid.to_string(),
                key,
            }
        })
        .collect()
}

fn copy_dir_all(src: &Path, dst: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(dst)?;
    for entry in std::fs::read_dir(src)? {
        let entry = entry?;
        let ty = entry.file_type()?;
        let dst_path = dst.join(entry.file_name());
        if ty.is_dir() {
            copy_dir_all(&entry.path(), &dst_path)?;
        } else {
            std::fs::copy(entry.path(), dst_path)?;
        }
    }
    Ok(())
}

fn count_files(p: &Path) -> usize {
    if !p.exists() { return 0; }
    std::fs::read_dir(p)
        .map(|rd| rd.flatten().count())
        .unwrap_or(0)
}

fn list_local_files(p: &Path) -> Vec<String> {
    if !p.exists() { return Vec::new(); }
    let mut v = Vec::new();
    if let Ok(rd) = std::fs::read_dir(p) {
        for e in rd.flatten() {
            if let Ok(meta) = e.metadata() {
                if meta.is_file() {
                    v.push(e.file_name().to_string_lossy().to_string());
                }
            } else {
                v.push(e.file_name().to_string_lossy().to_string());
            }
        }
    }
    v.sort();
    v
}

fn dir_size(p: &Path) -> u64 {
    if !p.exists() { return 0; }
    let mut total = 0u64;
    if let Ok(rd) = std::fs::read_dir(p) {
        for e in rd.flatten() {
            if let Ok(m) = e.metadata() {
                if m.is_file() {
                    total += m.len();
                } else if m.is_dir() {
                    total += dir_size(&e.path());
                }
            }
        }
    }
    total
}

// ============================================================
// 备份瘦身（v0.7.7）
//
// 实测构成（单账号单份快照 28MB）：
//   workbuddy.db  21MB ─┬─ automation_runs 19.5MB  ← 93%，纯运行日志，可再生
//                       └─ sessions         0.69MB ← 真正值钱的对话
//   local_storage 6.5MB ← entry_*.info 缓存
//   auth.info      12KB
//
// 借鉴 DeepSeek PagedAttention 的稀疏思想：不整份复制，只保"丢了不可恢复"的数据。
// automation_runs 保留最近 KEEP_RUNS 条（排障够用），其余 VACUUM 掉。
// ============================================================
const KEEP_AUTOMATION_RUNS: i64 = 50;

/// 就地瘦身一份已复制的 workbuddy.db：裁剪 automation_runs 并 VACUUM。
/// 失败不阻断备份（宁可多占空间也不能丢备份）。
fn slim_backup_db(db_path: &Path) -> (u64, u64) {
    let before = std::fs::metadata(db_path).map(|m| m.len()).unwrap_or(0);
    let conn = match rusqlite::Connection::open(db_path) {
        Ok(c) => c,
        Err(_) => return (before, before),
    };
    // 表不存在（不同官方版本）也要继续
    let _ = conn.execute(
        &format!(
            // 真实主键是 thread_id（不是 id），按 updated_at 保留最近 N 条
            "DELETE FROM automation_runs WHERE thread_id NOT IN \
             (SELECT thread_id FROM automation_runs ORDER BY updated_at DESC LIMIT {KEEP_AUTOMATION_RUNS})"
        ),
        [],
    );
    // WAL 模式下 VACUUM 能真正回收页
    let _ = conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);");
    drop(conn);
    // 用 VACUUM INTO 重写到临时文件再替换：比就地 VACUUM 更稳（不依赖 journal）
    let tmp = db_path.with_extension("db.slim");
    let conn2 = match rusqlite::Connection::open(db_path) {
        Ok(c) => c,
        Err(_) => return (before, before),
    };
    let vacuum_sql = format!("VACUUM INTO '{}'", tmp.to_string_lossy().replace('\'', "''"));
    if conn2.execute_batch(&vacuum_sql).is_ok() {
        drop(conn2);
        if std::fs::rename(&tmp, db_path).is_ok() {
            let after = std::fs::metadata(db_path).map(|m| m.len()).unwrap_or(before);
            return (before, after);
        }
    } else {
        drop(conn2);
    }
    let _ = std::fs::remove_file(&tmp);
    let after = std::fs::metadata(db_path).map(|m| m.len()).unwrap_or(before);
    (before, after)
}

/// 存量瘦身（v0.7.7）：把 vault 里已存在的所有备份 db 裁一遍。
/// 幂等——已瘦身的文件第二次几乎不耗时（DELETE 0 行 + VACUUM 跳过小文件）。
/// 返回 (处理数, 节省字节)。
pub fn slim_existing_backups(vault: &Path) -> (usize, u64) {
    let mut n = 0usize;
    let mut saved = 0u64;
    let Ok(rd) = std::fs::read_dir(vault) else { return (0, 0) };
    for e in rd.flatten() {
        let acc = e.path();
        if !acc.is_dir() { continue; }
        // snapshot 与 history 两个位置都扫
        let mut dbs = vec![acc.join("snapshot").join("workbuddy.db")];
        if let Ok(hrd) = std::fs::read_dir(acc.join("history")) {
            for h in hrd.flatten() {
                dbs.push(h.path().join("workbuddy.db"));
            }
        }
        for db in dbs {
            if !db.exists() { continue; }
            // 小于 4MB 的没必要（可能已经瘦过）
            let sz = std::fs::metadata(&db).map(|m| m.len()).unwrap_or(0);
            if sz < 4 * 1024 * 1024 { continue; }
            let (b, a) = slim_backup_db(&db);
            if a < b { n += 1; saved += b - a; }
        }
    }
    // 顺带把 local_storage 去重（硬链接共享重复条目）
    let (linked, dsave) = dedupe_local_storage(vault);
    if linked > 0 { eprintln!("[backup] local_storage 去重 {linked} 个，省 {}MB", dsave / 1048576); }
    (n, saved + dsave)
}

/// local_storage 去重（v0.7.7）：官方把每个条目存成 `entry_<md5>.info`，
/// **文件名即内容哈希** → 同名文件必然同内容。各账号快照里大量条目完全一致
/// （UI 设置、公共资源），用硬链接共享 inode，磁盘只算一份。
///
/// 思路同 DeepSeek PagedAttention 的共享前缀 / rsync 的 --link-dest：
/// 不改内容、不改路径，只让重复数据占一块盘。备份是只读的，硬链接安全。
pub fn dedupe_local_storage(vault: &Path) -> (usize, u64) {
    use std::collections::HashMap;
    let mut seen: HashMap<String, std::path::PathBuf> = HashMap::new();
    let mut linked = 0usize;
    let mut saved = 0u64;

    let Ok(rd) = std::fs::read_dir(vault) else { return (0, 0) };
    let mut dirs: Vec<std::path::PathBuf> = Vec::new();
    for e in rd.flatten() {
        let acc = e.path();
        if !acc.is_dir() { continue; }
        dirs.push(acc.join("snapshot").join("local_storage"));
        if let Ok(hrd) = std::fs::read_dir(acc.join("history")) {
            for h in hrd.flatten() { dirs.push(h.path().join("local_storage")); }
        }
    }
    for dir in dirs {
        let Ok(frd) = std::fs::read_dir(&dir) else { continue };
        for f in frd.flatten() {
            let p = f.path();
            if !p.is_file() { continue; }
            let Some(name) = p.file_name().and_then(|x| x.to_str()).map(|x| x.to_string()) else { continue };
            // 只处理内容哈希命名的条目（entry_ / wb_entry_）；其它文件语义未知，跳过
            if !(name.starts_with("entry_") || name.starts_with("wb_entry_")) { continue; }
            if let Some(first) = seen.get(&name) {
                let sz = std::fs::metadata(&p).map(|m| m.len()).unwrap_or(0);
                #[cfg(unix)]
                {
                    use std::os::unix::fs::MetadataExt;
                    if let (Ok(m1), Ok(m2)) = (std::fs::metadata(first), std::fs::metadata(&p)) {
                        if m1.ino() == m2.ino() { continue; }   // 已去重（幂等）
                    }
                }
                // 安全顺序：先建硬链接到临时名，再原子 rename 覆盖原文件。
                // （若先删后链接，链接失败会直接丢文件 —— 备份数据不能冒这个险）
                let tmp = p.with_extension("lnk");
                if std::fs::hard_link(first, &tmp).is_ok() {
                    if std::fs::rename(&tmp, &p).is_ok() { linked += 1; saved += sz; }
                    else { let _ = std::fs::remove_file(&tmp); }
                }
            } else {
                seen.insert(name, p);
            }
        }
    }
    (linked, saved)
}


/// 快照当前账号（local_storage + 登录态文件）到 vault/<uid>/history/<ts>/（多版本），
/// 并同步更新 vault/<uid>/snapshot/ 作为切换源。支持自动清理只保留最近 MAX_BACKUPS 份。
pub const MAX_BACKUPS: usize = 5;

fn take_snapshot_to(uid: &str, dest_root: &Path) -> Result<BackupMeta, String> {
    let ls = local_storage_dir();
    if ls.exists() {
        copy_dir_all(&ls, &dest_root.join("local_storage")).map_err(|e| e.to_string())?;
    }
    // 同时备份会话数据库，切换时才能恢复/迁移目标账号的历史对话
    if let Some(db) = workbuddy_db_path() {
        let dst = dest_root.join("workbuddy.db");
        if std::fs::copy(&db, &dst).is_ok() {
            // v0.7.7：裁掉 automation_runs（占 db 93%，可再生）
            let (b, a) = slim_backup_db(&dst);
            if a < b {
                eprintln!("[backup] 瘦身 {uid}: {}MB → {}MB", b / 1048576, a / 1048576);
            }
        }
    }
    let mut auth_included = false;
    if let Some(af) = auth_file() {
        if let Some(parent) = dest_root.join("auth.info").parent() {
            std::fs::create_dir_all(parent).ok();
        }
        std::fs::copy(&af, dest_root.join("auth.info")).map_err(|e| e.to_string())?;
        auth_included = true;
    }
    let ls_files = list_local_files(&dest_root.join("local_storage"));
    let auth_file_name = if auth_included { Some("auth.info".to_string()) } else { None };
    Ok(BackupMeta {
        uid: uid.to_string(),
        ts: chrono_now(),
        file_count: ls_files.len(),
        local_files: ls_files,
        auth_included,
        bytes: dir_size(dest_root),
        auth_file_name,
        is_latest: false,
    })
}

/// 对 history/<ts>/ 目录做自动清理：仅保留最新的 MAX_BACKUPS 份
fn cleanup_history(vault: &Path, uid: &str) {
    let hist = vault.join(uid).join("history");
    if !hist.exists() { return; }
    let mut ts: Vec<String> = std::fs::read_dir(&hist)
        .ok()
        .map(|rd| rd.flatten()
            .filter(|e| e.path().is_dir())
            .filter_map(|e| e.file_name().to_str().map(|s| s.to_string()))
            .collect::<Vec<_>>())
        .unwrap_or_default();
    // timestamp 是 unix 秒，倒序保留最新
    ts.sort_by(|a, b| b.cmp(a));
    if ts.len() > MAX_BACKUPS {
        for old in ts.iter().skip(MAX_BACKUPS) {
            let _ = std::fs::remove_dir_all(hist.join(old));
        }
    }
}

/// 快照当前账号为一份可追溯的历史备份（多版本）。同时更新 canonical snapshot/ 供切换源。
pub fn snapshot_current(vault: &Path) -> Result<BackupMeta, String> {
    // 用账号键而不是 uid：企业版必须落到 `<uid>@<eid>`，否则会顶掉同账号的个人版快照
    let uid = current_account_key().ok_or("未找到当前登录态，请先登录 WorkBuddy")?;
    // 1) 历史多版本备份
    let ts = chrono_now();
    let hist_dest = vault.join(&uid).join("history").join(&ts);
    std::fs::create_dir_all(&hist_dest).map_err(|e| e.to_string())?;
    let mut meta = take_snapshot_to(&uid, &hist_dest)?;
    meta.ts = ts.clone();
    meta.is_latest = true;

    // 2) 同步 canonical snapshot/ 作为切换源（保持与 history 一致）
    let snap_dest = vault.join(&uid).join("snapshot");
    let _ = std::fs::remove_dir_all(&snap_dest);
    std::fs::create_dir_all(&snap_dest).map_err(|e| e.to_string())?;
    let ls_src = hist_dest.join("local_storage");
    if ls_src.exists() {
        copy_dir_all(&ls_src, &snap_dest.join("local_storage")).map_err(|e| e.to_string())?;
    }
    let db_src = hist_dest.join("workbuddy.db");
    if db_src.exists() {
        let _ = std::fs::copy(&db_src, snap_dest.join("workbuddy.db"));
    }
    let auth_src = hist_dest.join("auth.info");
    if auth_src.exists() {
        std::fs::copy(&auth_src, snap_dest.join("auth.info")).map_err(|e| e.to_string())?;
    }

    cleanup_history(vault, &uid);
    Ok(meta)
}

/// 「登录态默认自动保存」：只要当前账号有登录信息，就保证 vault/<uid>/snapshot/ 存在。
/// 已存在则直接返回（不做重复写盘）；不存在则立即补建（历史备份 + canonical snapshot）。
#[derive(Serialize)]
pub struct EnsureSnapshotResult {
    pub uid: String,
    pub existed: bool,
    pub file_count: usize,
    pub auth_included: bool,
}

pub fn ensure_snapshot(vault: &Path) -> Result<EnsureSnapshotResult, String> {
    let uid = current_account_key().ok_or("未找到当前登录态，请先登录 WorkBuddy")?;
    if snapshot_exists(vault, &uid) {
        let snap = vault.join(&uid).join("snapshot");
        let fc = count_files(&snap.join("local_storage"));
        let ai = snap.join("auth.info").exists();
        return Ok(EnsureSnapshotResult { uid, existed: true, file_count: fc, auth_included: ai });
    }
    let m = snapshot_current(vault)?;
    Ok(EnsureSnapshotResult { uid, existed: false, file_count: m.file_count, auth_included: m.auth_included })
}

/// 遍历本机所有已登记账号做一次备份：
/// - 当前登录账号：全新备份（local_storage + 最新登录态），并刷新切换源；
/// - 其他已保存账号：把其 canonical snapshot 归档为一份历史时间点（内容不动）；
/// - 没保存过登录态的账号：跳过并说明原因。
///
///  返回每个账号的备份结果。
#[derive(Serialize)]
pub struct BackupAllResult {
    pub uid: String,
    pub ok: bool,
    pub message: String,
    pub file_count: usize,
    pub auth_included: bool,
    pub is_current: bool,
}

pub fn backup_all(vault: &Path) -> Result<Vec<BackupAllResult>, String> {
    let cur = current_account_key();
    let accs = list_accounts(vault);
    let mut out = Vec::new();
    for a in accs {
        let uid = a.key.clone();
        let is_cur = cur.as_deref() == Some(uid.as_str());
        let r = if is_cur {
            match snapshot_current(vault) {
                Ok(m) => BackupAllResult {
                    uid: uid.clone(), ok: true, message: "已备份（含最新登录态）".into(),
                    file_count: m.file_count, auth_included: m.auth_included, is_current: true,
                },
                Err(e) => BackupAllResult {
                    uid, ok: false, message: e, file_count: 0, auth_included: false, is_current: true,
                },
            }
        } else if a.has_snapshot {
            match archive_snapshot(vault, &uid) {
                Ok((fc, ai)) => BackupAllResult {
                    uid: uid.clone(), ok: true, message: "已归档历史快照".into(),
                    file_count: fc, auth_included: ai, is_current: false,
                },
                Err(e) => BackupAllResult {
                    uid, ok: false, message: e, file_count: 0, auth_included: false, is_current: false,
                },
            }
        } else {
            BackupAllResult {
                uid: uid.clone(), ok: false, message: "该账号未保存过登录态，无法备份".into(),
                file_count: 0, auth_included: false, is_current: false,
            }
        };
        out.push(r);
    }
    if out.is_empty() { return Err("本机未发现任何已登记账号".into()); }
    Ok(out)
}

/// 把某账号已有的 canonical snapshot 归档为一份历史时间点备份（只是复制留存，不改动内容）
fn archive_snapshot(vault: &Path, uid: &str) -> Result<(usize, bool), String> {
    let snap = vault.join(uid).join("snapshot");
    if !snap.is_dir() { return Err("无快照可归档".into()); }
    let ts = chrono_now();
    let hist_dest = vault.join(uid).join("history").join(&ts);
    std::fs::create_dir_all(&hist_dest).map_err(|e| e.to_string())?;
    if snap.join("local_storage").exists() {
        copy_dir_all(&snap.join("local_storage"), &hist_dest.join("local_storage")).map_err(|e| e.to_string())?;
    }
    let mut auth_included = false;
    if snap.join("auth.info").exists() {
        std::fs::copy(snap.join("auth.info"), hist_dest.join("auth.info")).map_err(|e| e.to_string())?;
        auth_included = true;
    }
    cleanup_history(vault, uid);
    Ok((count_files(&hist_dest.join("local_storage")), auth_included))
}

/// 按体积限制清理 history（v0.6.38）：超 120MB 时从最旧开始删。
/// 实测每份快照 10~25MB（含 workbuddy.db 会话库），只限份数对高频切换账号不够。
/// v0.7.2 补充：真实数据显示单账号 96MB < 120MB 永不触发，而全 vault 已 589MB——
/// 加 `cleanup_vault_total`（全局 300MB，跨账号从最旧删）兜总量。
fn cleanup_history_by_size(hist: &Path) -> usize {
    const HISTORY_MAX_BYTES: u64 = 120 * 1024 * 1024;
    let Ok(rd) = std::fs::read_dir(hist) else { return 0 };
    let mut entries: Vec<(u64, u64, std::path::PathBuf)> = rd
        .flatten()
        .filter_map(|d| {
            let n = d.file_name().to_str()?.to_string();
            let ts: u64 = n.parse().ok()?;
            Some((ts, dir_size(&d.path()), d.path()))
        })
        .collect();
    let total: u64 = entries.iter().map(|(_, s, _)| s).sum();
    if total <= HISTORY_MAX_BYTES { return 0; }
    entries.sort_by_key(|(ts, _, _)| *ts);
    let mut cur = total;
    let mut removed = 0usize;
    for (_, sz, dir) in &entries {
        if cur <= HISTORY_MAX_BYTES { break; }
        if std::fs::remove_dir_all(dir).is_ok() { cur -= sz; removed += 1; }
    }
    removed
}


/// 列出某个账号（或全部账号）的历史备份元数据。uid=None 时返回全部。
pub fn list_backups(vault: &Path, uid: Option<&str>) -> Vec<BackupMeta> {
    let mut out = Vec::new();
    let user_histories: Vec<PathBuf> = if let Some(u) = uid {
        vec![vault.join(u).join("history")]
    } else {
        match std::fs::read_dir(vault) {
            Ok(rd) => rd.flatten()
                .filter(|e| e.path().is_dir())
                .map(|e| e.path().join("history"))
                .collect(),
            Err(_) => Vec::new(),
        }
    };
    for hist in user_histories {
        let u = hist.parent().and_then(|p| p.file_name()).and_then(|s| s.to_str()).unwrap_or("?").to_string();
        if !hist.exists() { continue; }
        let mut ts: Vec<String> = std::fs::read_dir(&hist).ok().map(|rd| rd.flatten()
            .filter(|e| e.path().is_dir())
            .filter_map(|e| e.file_name().to_str().map(|s| s.to_string()))
            .collect()).unwrap_or_default();
        ts.sort_by(|a, b| b.cmp(a)); // 最新的在前
        for (i, t) in ts.iter().enumerate() {
            let d = hist.join(t);
            let meta = BackupMeta {
                uid: u.clone(),
                ts: t.clone(),
                file_count: count_files(&d.join("local_storage")),
                local_files: list_local_files(&d.join("local_storage")),
                auth_included: d.join("auth.info").exists(),
                bytes: dir_size(&d),
                auth_file_name: if d.join("auth.info").exists() { Some("auth.info".to_string()) } else { None },
                is_latest: i == 0,
            };
            out.push(meta);
        }
    }
    out
}

/// 单份备份的详细内容（目录树 + 文件清单）。返回原始快照目录里的结构。
pub fn backup_detail(vault: &Path, uid: &str, ts: &str) -> Result<BackupMeta, String> {
    let d = vault.join(uid).join("history").join(ts);
    if !d.is_dir() {
        return Err(format!("备份不存在: {}/history/{}", uid, ts));
    }
    let all: Vec<BackupMeta> = list_backups(vault, Some(uid));
    let mut meta = BackupMeta {
        uid: uid.to_string(),
        ts: ts.to_string(),
        file_count: count_files(&d.join("local_storage")),
        local_files: list_local_files(&d.join("local_storage")),
        auth_included: d.join("auth.info").exists(),
        bytes: dir_size(&d),
        auth_file_name: if d.join("auth.info").exists() { Some("auth.info".to_string()) } else { None },
        is_latest: all.first().map(|m| m.ts == ts).unwrap_or(false),
    };
    // 附上完整文件树（每文件一行 相对路径）
    let mut tree = Vec::new();
    collect_tree(&d, "", &mut tree);
    meta.local_files = tree;
    Ok(meta)
}

fn collect_tree(dir: &Path, prefix: &str, out: &mut Vec<String>) {
    if let Ok(rd) = std::fs::read_dir(dir) {
        for e in rd.flatten() {
            let name = e.file_name().to_string_lossy().to_string();
            let rel = if prefix.is_empty() { name.clone() } else { format!("{}/{}", prefix, name) };
            if let Ok(m) = e.metadata() {
                if m.is_dir() {
                    out.push(format!("[DIR] {}", rel));
                    collect_tree(&e.path(), &rel, out);
                } else {
                    out.push(format!("{} ({}B)", rel, m.len()));
                }
            }
        }
    }
}

fn chrono_now() -> String {
    // 毫秒级时间戳，避免同一秒内多次备份/归档目录名撞车
    let ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    ms.to_string()
}

/// WorkBuddy 会话库路径（macOS / Linux 通用）：~/.workbuddy/workbuddy.db
pub fn workbuddy_db_path_pub() -> Option<PathBuf> { workbuddy_db_path() }

fn workbuddy_db_path() -> Option<PathBuf> {
    let p = home().join(".workbuddy").join("workbuddy.db");
    if p.exists() { Some(p) } else { None }
}

/// 为「已在登录态 allAccounts 中、但尚无 vault 快照」的账号即时生成一份**占位快照**，
/// 用于账号列表展示（昵称/uid）。⚠️ 生成的 auth.info **不含 auth.accessToken**——
/// 实测官方登录态文件的 token 只存在顶层 `auth` 字段（当前登录账号），allAccounts 条目
/// 无 token。因此占位快照**不能用于切换**（切换必须有该账号的真实 token 快照，
/// 见 switch_auth_to 的校验）。切换前若 vault/history 里存有该账号真实登录态，会优先恢复。
///
/// ⚠️ 关键修复（防止昵称串号）：生成快照时**只用官方 allAccounts 里匹配 uid 的真实条目**，
/// 绝不回退到当前 `account`（那是另一个账号，用它造目标账号快照会把昵称也写成别的账号的）。
/// 若 allAccounts 里找不到该 uid（官方压缩场景），仅保留 uid、昵称留空，由 list_accounts
/// 用其他来源兜底，绝不编造错误昵称。
fn materialize_snapshot_for(vault: &Path, uid: &str) -> Result<(), String> {
    let Some(af) = auth_file() else {
        return Err("未找到当前登录态文件，无法生成快照".into());
    };
    let s = std::fs::read_to_string(&af).map_err(|e| format!("读取登录态失败: {e}"))?;
    let v: Value = serde_json::from_str(&s).map_err(|e| format!("登录态解析失败: {e}"))?;

    // 优先取官方 allAccounts 里匹配 uid 的真实条目（含真实昵称）
    let entry = v.get("allAccounts").and_then(|a| a.as_array())
        .and_then(|arr| arr.iter().find(|x| x.get("uid").and_then(|u| u.as_str()) == Some(uid)))
        .cloned();

    // 仅当 allAccounts 里确实没有该 uid 时，才用最小占位（uid 真实，昵称留空，不编造假昵称）
    let entry = match entry {
        Some(e) => e,
        None => {
            // 再试 account（仅当 account.uid 正好等于目标 uid）
            if v.get("account").and_then(|a| a.get("uid")).and_then(|u| u.as_str()) == Some(uid) {
                v.get("account").cloned().unwrap_or_else(|| json!({ "uid": uid }))
            } else {
                json!({ "uid": uid })
            }
        }
    };

    let snap = vault.join(uid).join("snapshot");
    std::fs::create_dir_all(&snap).map_err(|e| e.to_string())?;
    // 保留官方 allAccounts 里所有真实账号条目（带真实昵称），不丢、不串
    let all_accounts = v.get("allAccounts").and_then(|a| a.as_array()).cloned()
        .unwrap_or_else(|| vec![entry.clone()]);
    let full = json!({
        "account": entry.clone(),
        "accounts": [entry.clone()],
        "allAccounts": all_accounts,
    });
    std::fs::write(snap.join("auth.info"), serde_json::to_string_pretty(&full).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;
    // #13 / #30：快照含 accessToken，写入后收紧为仅属主可读写（0o600），防越权读取
    // Unix 平台生效；Windows 下文件位于用户私有目录，best-effort 跳过。
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(snap.join("auth.info"), std::fs::Permissions::from_mode(0o600));
    }
    let ls = local_storage_dir();
    if ls.exists() {
        copy_dir_all(&ls, &snap.join("local_storage")).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// 从某账号的历史备份（vault/<uid>/history/<ts>/）中找最新一份含 auth.info 的备份，
/// 用于把「仅 materialize 的占位快照」升级为「含真实 token 的登录态快照」。
/// 历史备份由 snapshot_current / switch_account 在账号曾是当前账号时留存（真实 auth 拷贝）。
fn latest_hist_auth(vault: &Path, uid: &str) -> Option<PathBuf> {
    let hist = vault.join(uid).join("history");
    let mut ts: Vec<String> = std::fs::read_dir(&hist).ok()?
        .flatten()
        .filter(|e| e.path().is_dir())
        .filter_map(|e| e.file_name().to_str().map(|s| s.to_string()))
        .collect();
    // 13 位毫秒时间戳，字符串倒序即最新在前
    ts.sort_by(|a, b| b.cmp(a));
    for t in ts {
        let p = hist.join(t).join("auth.info");
        if p.exists() {
            return Some(p);
        }
    }
    None
}

/// 切换账号：切换前先【完整备份】当前账号，再换入目标登录态并合并目标登记表。
///
/// 四个动作（用户核心诉求：切账号时，原账号的会话/自动化跟着搬到目标账号名下，
/// 在目标登录态下能直接看到并继续原对话，用目标账号的额度/积分；且切换前自动备份）：
///   1. 切换前自动完整备份当前账号（local_storage 整目录 + 登录态 + workbuddy.db）到
///      vault/<cid>/history/<ts>/（多版本，可一键回滚），并刷新 canonical snapshot/ 作切回源；
///   2. 合并式切换登录态（改 workbuddy-desktop.info 的 account/accounts/allAccounts 指向目标，
///      保留所有账号登记），使额度/积分随目标 uid 走；
///   3. 合并目标账号登记表(entry_*.info)进当前 local_storage（仅目标 uid 那条，不破坏其他账号）；
///   4. 将会话库 workbuddy.db 里源账号的会话/自动化归属改写为目标 uid（"搬"语义，源视角下不可见，
///      回滚用 history/<ts>/workbuddy.db.bak）。
///
/// ⚠️ 与旧设计相反：旧版"按 uid 隔离、绝不碰会话库"会导致切账号后看不到原对话；
/// 现按用户需求主动搬迁会话归属，使"切账号会话跟着过去"成为现实。
pub fn switch_account(vault: &Path, key: &str) -> Result<SwitchResult, String> {
    switch_account_opts(vault, key, false)
}

/// `allow_unverified_write`：5.12+ 双层架构下 auth.info 的**写回**路径尚未经过端到端
/// 验证（反馈者只实测了读 + 切换启动）。前端在切换前弹确认框，用户明确接受后传 true
/// 放行；未确认时直接拒绝——不静默硬来（v0.6.36 安全阀第二层，issue #8）。
pub fn switch_account_opts(vault: &Path, key: &str, allow_unverified_write: bool) -> Result<SwitchResult, String> {
    switch_account_full(vault, key, allow_unverified_write, true)
}

/// v0.7.0 语义变更：会话归属改写（把源账号的会话"搬"给目标账号）从**默认行为**
/// 降级为 **opt-in**。理由：
/// 1. 官方从未设计过这种归并——客户端按 token \`sub\`(uid) 查 sessions，改写归属
///    是在官方机制之外叠的私有行为，官方改 schema 就会出 issue #6 那类连锁 bug。
/// 2. 「对话历史 100% 保留」的承诺在搬移语义下并不成立（源账号视角下对话消失）。
/// 3. 会话库是用户最高价值数据，默认动它风险收益不成比例。
///
/// 默认（migrate_sessions=false）= 官方语义：只换登录态，各账号会话留在原 uid 名下。
/// 想要「会话跟着走」的用户在设置里显式开启。
pub fn switch_account_full(
    vault: &Path,
    key: &str,
    allow_unverified_write: bool,
    migrate_sessions: bool,
) -> Result<SwitchResult, String> {
    let t_switch_start = now_ms();
    // ===== 安全阀（v0.6.34，issue #8）=====
    // 官方 5.12+ 改成「.NET 启动器 + versions/<ver>/WorkBuddy-app.exe」双层架构：
    // 启动器带完整性校验/激活门禁，失败会弹 "cannot start safely"，且不再输出旧劫持协议
    // 依赖的 stdout 握手。若既没有可直启的 app.exe、又只有启动器，切换会半失效
    // （登录态已换但客户端拉不起来），必须拒绝而不是硬来。
    let arch = wb_api::client_arch();
    let is_launcher = arch.get("launcher").and_then(|x| x.as_bool()).unwrap_or(false);
    let has_app_exe = arch.get("app_exe").and_then(|x| x.as_str()).map(|s| !s.is_empty()).unwrap_or(false);
    if is_launcher && !has_app_exe {
        let ver = arch.get("version").and_then(|x| x.as_str()).unwrap_or("5.12+");
        return Err(format!(
            "检测到客户端 {ver} 的新启动架构，但未找到可直启的 WorkBuddy-app.exe，已拒绝切换以避免登录态损坏。             请确认客户端完整安装（<安装目录>\\versions\\<版本>\\WorkBuddy-app.exe 应存在），             或在设置里手动指定该文件路径后重试。"
        ));
    }
    // ===== 安全阀第二层（v0.6.36）：写回路径未验证 =====
    if is_launcher && !allow_unverified_write {
        let ver = arch.get("version").and_then(|x| x.as_str()).unwrap_or("5.12+");
        // 前端识别 UNVERIFIED_WRITE: 前缀后弹确认框，用户接受则带 allow=true 重试
        return Err(format!(
            "UNVERIFIED_WRITE:{ver}|客户端 {ver} 的新架构下，登录态写回路径尚未经过端到端验证。Hub 已自动备份当前登录态，但写回失败时该账号可能需要在客户端重新登录。是否继续？"
        ));
    }
    // ===== 安全阀第三层（v0.7.6）：目标账号登录态体检 =====
    // 真实事故：切到 token 已被服务端吊销的账号 → 客户端 401 → 直接掉登录。
    // 状态机借鉴 WorkBuddy Manager 的 account_risk_events（失败计数 + 熔断 + 待复核）。
    guard_target(vault, key)?;

    // ⚠️ 账号键 ≠ uid：key 用于 vault 路径（企业版是 `<uid>@<eid>`），
    // 而 workbuddy.db / local_storage 里存的始终是纯 uid。
    // v0.6.24 曾把 key 直接写进 sessions.user_id，会让客户端按 uid 查不到、对话整体消失。
    let (target_uid, _eid) = parse_key(key);
    let target_uid = target_uid.to_string();

    // 切换前若 WorkBuddy 在运行，先优雅退出（避免退出时回写覆盖 local_storage/登录态）
    let was_running = is_workbuddy_running();
    if was_running {
        quit_workbuddy()?;
    }

    // 目标账号快照缺失：先即时生成占位快照（materialize），若 history 里有该账号
    // 真实登录态备份，则用它覆盖占位快照的 auth.info（含真实 token，切换才有效）。
    let src = vault.join(key).join("snapshot");
    if !src.exists() {
        materialize_snapshot_for(vault, key)?;
        if let Some(hist_auth) = latest_hist_auth(vault, key) {
            let _ = std::fs::copy(&hist_auth, src.join("auth.info"));
        }
    }

    // 切换前自动【完整备份】当前账号：local_storage 整目录 + 登录态文件，
    // 写入 vault/<cid>/history/<ts>/（多版本，可一键回滚），并同步刷新 canonical snapshot/
    // 作为"切回源"。用户明确要求切换前完整备份，故此处用 take_snapshot_to 而非轻量版。
    // canonical snapshot/ 必须在每次切换时同步刷新，否则切到别处后原账号没有
    // 登录态源（vault/<uid>/snapshot），永远切不回来。这正是"一键切回"的关键。
    let cur_key = current_account_key();
    let cur_uid = cur_key.as_deref().map(|k| parse_key(k).0.to_string());
    if let Some(cid) = &cur_uid {
        if *cid != target_uid {
            let ts = chrono_now();
            let hist_dest = vault.join(cur_key.as_deref().unwrap_or("")).join("history").join(&ts);
            std::fs::create_dir_all(&hist_dest).map_err(|e| e.to_string())?;
            let _ = take_snapshot_to(cid, &hist_dest);
            // 额外备份会话库 workbuddy.db（搬迁前兜底，便于一键回滚会话归属）。
            // 备份失败必须中止——接下来要改写该库，没有备份就没有回滚点。
            if let Some(db) = workbuddy_db_path() {
                std::fs::copy(&db, hist_dest.join("workbuddy.db.bak"))
                    .map_err(|e| format!("备份会话库失败（已中止切换，未改动任何数据）: {e}"))?;
            }
            // 同步刷新 canonical snapshot/（含完整 local_storage + workbuddy.db + auth.info）
            let snap_dest = vault.join(cur_key.as_deref().unwrap_or("")).join("snapshot");
            let _ = std::fs::remove_dir_all(&snap_dest);
            if std::fs::create_dir_all(&snap_dest).is_ok() {
                let ls_src = hist_dest.join("local_storage");
                if ls_src.exists() {
                    let _ = copy_dir_all(&ls_src, &snap_dest.join("local_storage"));
                }
                let db_src = hist_dest.join("workbuddy.db");
                if db_src.exists() {
                    let _ = std::fs::copy(&db_src, snap_dest.join("workbuddy.db"));
                }
                let auth_src = hist_dest.join("auth.info");
                if auth_src.exists() {
                    let _ = std::fs::copy(&auth_src, snap_dest.join("auth.info"));
                }
            }
            cleanup_history(vault, cid);
        }
    }

    // 写入目标登录态：合并式切换（保留 allAccounts 所有账号登记，只把 account 指向目标账号）
    let src_auth = src.join("auth.info");
    if !src_auth.exists() {
        return Err("目标账号没有可用的登录态快照（auth.info 缺失），已中止切换。请先在官方客户端登录该账号，再点「保存当前登录态」".into());
    }
    switch_auth_to(vault, &src_auth, key)?;

    // 合并目标账号的登记表(entry_*.info)进当前 local_storage：让"当前账号身份"真正换成目标账号
    // （用它的积分/额度），同时保留其他账号的登记表条目（合并而非覆盖）。
    if let Some(cid) = &cur_uid {
        if *cid != target_uid {
            merge_local_storage_entries(&src.join("local_storage"), &target_uid);
        }
    }

    // ===== 会话归属搬迁（用户核心诉求：切账号，会话跟着过去）=====
    // WorkBuddy 以登录态 token 的 `sub`(=uid) 查询 workbuddy.db 的 sessions.user_id 来显示对话。
    // 切换登录态后，WorkBuddy 只会显示「目标 uid」名下的会话——源账号的对话就看不见了。
    // 因此此处主动把源账号在会话库里的全部归属改写为目标 uid，使源账号的对话/自动化
    // 在目标登录态下直接可见并可持续（用目标账号的额度/积分）。
    //
    // 关键修复：v0.5.0 之前用系统 sqlite3 CLI 执行搬迁，Windows 通常没有 sqlite3.exe 导致
    // "调用 sqlite3 失败: program not found"。现改用 Rust 内嵌 rusqlite（bundled 特征），
    // 零外部依赖，Windows/macOS 均可用。
    //
    // ⚠️ 语义（用户已确认）：这是「搬」而非「复制」——搬迁后源账号视角下这些对话不再可见
    // （切回源账号时也看不到）。回滚方式：从 vault/<cid>/history/<ts>/workbuddy.db.bak 还原。
    let mut migrated_sessions: i64 = 0;
    let mut migrated_autos: i64 = 0;
    // 国际版走「复制」语义时的统计（见 copy_sessions_to_user_id）
    let mut copied_files: i64 = 0;
    let mut is_copy_mode = false;
    // pin_warn 提前声明：既承载会话置顶迁移告警，也承载会话归属迁移失败告警（见下）
    let mut pin_warn: Option<String> = None;
    if !migrate_sessions {
        // v0.7.0 默认路径：不动会话库。各账号会话留在原 uid，切回去还能看到。
        // （登录态已换，客户端按目标 uid 查 sessions——看不到源账号会话是**预期行为**，
        //  与官方客户端原生切换一致。）
    } else if let Some(cid) = &cur_uid {
        if *cid != target_uid {
            // v0.7.15：切到**国际版**时改用「复制」语义。
            // 国内/国际是两套互不通用的网关，用户常需「带历史去国际版，之后再切回国内」；
            // 搬移会让源账号永久看不到这些对话，复制则给目标插新 id 副本，源行一行不动。
            let to_intl = account_region(vault, key) == "intl";
            if to_intl {
                match copy_sessions_to_user_id(cid, &target_uid) {
                    Ok((sc, sf)) => {
                        migrated_sessions = sc;
                        copied_files = sf;
                        is_copy_mode = true;
                    }
                    Err(e) => {
                        // 同搬迁：失败不中止切换，只告警（登录态已换，可稍后重试）
                        pin_warn = Some(format!("会话复制失败（登录态已切换，但会话未复制，可稍后重试）: {e}"));
                    }
                }
            } else {
            match migrate_sessions_user_id(cid, &target_uid) {
                Ok((s, a)) => { migrated_sessions = s; migrated_autos = a; }
                Err(e) => {
                    // ⚠️ 改为告警而非中止：会话迁移失败不应让整次切换卡死
                    // （否则 WB 已被杀、不重启、登录态已切走，用户进退两难）。
                    // 登录态已切换，WB 随后由 Rust 直接重启；会话可稍后手动重试迁移。
                    pin_warn = Some(format!("会话迁移失败（登录态已切换，但会话未搬迁，可稍后重试）: {e}"));
                }
            }
            }
        }
    }

    // ===== 分组空间归属修复（issue #6）=====
    // 官方 5.11.2 切换时只把 sessions.user_id 归并到当前账号，spaces 不跟随 →
    // 输入框「选择分组」下拉按 user_id 过滤后恒为空。这里在切换后顺手对齐
    // （旧客户端没有 spaces 表则自动跳过）。失败不阻断切换。
    let spaces_fix = match workbuddy_db_path() {
        Some(db) => repair_spaces(&db, &target_uid).unwrap_or_else(|e| json!({ "ok": false, "error": e })),
        None => json!({ "ok": true, "skipped": true, "reason": "未找到 workbuddy.db" }),
    };

    // 会话置顶（Pinned）状态迁移：把渲染层 localStorage 里 `u:<旧uid>` 键复制为 `u:<新uid>`。
    // best-effort：失败时仅记录警告，不阻断账号切换（置顶丢失只是体验问题，可手动重新置顶）。
    if let Some(cid) = &cur_uid {
        if *cid != target_uid {
            if let Err(e) = migrate_renderer_pin_state(cid, &target_uid) {
                pin_warn = Some(e);
            }
        }
    }

    // ⚠️ v0.7.17 关键修复（5.12.3 掉登录根因）：
    // 官方 5.11.x 起在 auth 目录旁写三类别名文件，切换后残留会让客户端把"文件被替换"
    // 识别成「当前会话被顶掉」，进而走 auth.loss 强制登出（renderer.auth_expired →
    // confirmed_expiry），严重时还会调 /v2/auth/logout 把**上一个账号**的服务端会话吊销
    // （实测：切一次号，另一个账号的 refreshToken 变成 invalid_grant: refresh token revoked）。
    //   1. `<auth>.observation.json`（5.12 起带 origin hash 后缀，{sessionId,identity,active}）
    //   2. `<auth>.logout-origin.json`（登出归因，含 reason/trigger/marker）
    //   3. `<auth>.logged-out`（退出标记，优先级高于 auth.info 内容 —— 见 workbuddy-switch#138）
    // 必须在**启动客户端之前**清掉，让客户端按新的登录态从零重建（走官方自己的路径最稳）。
    // 旧实现在 launch_workbuddy() 之后才删，存在竞态：客户端启动第一件事就读到了旧 identity。
    let sidecar_dir = auth_file().and_then(|p| p.parent().map(|x| x.to_path_buf()));
    let sidecar_removed = clean_auth_sidecars(sidecar_dir.as_deref(), &target_uid);

    // ⚠️ 关键修复：切换成功后由 Rust 直接重启 WorkBuddy，不再依赖前端 setTimeout。
    // 避免前端定时器未触发/异常时 WB 被杀了却不重启（用户报告的「闪退/不重启」根因之一）。
    // 仅当初次在运行时才重启（保持原有语义，不误开未运行的 WB）；启动失败忽略，用户可手动打开。
    if was_running {
        let _ = launch_workbuddy();
    }

    // 切换后由前端在确认 WorkBuddy 无任务运行后，调用 restart_workbuddy 重启 WorkBuddy 生效
    // （不是重启中枢——中枢重启会丢当前界面状态，且 WorkBuddy 自身需以新登录态重启）。
    log_event(vault, "switch", key, true, None, now_ms().saturating_sub(t_switch_start), "");
    Ok(SwitchResult {
        restart_required: true,
        restart_workbuddy: true,
        aggregate_id: String::new(),
        message: {
            let session_note = if is_copy_mode {
                format!(
                    "已复制会话 {} 条给该账号（【复制】语义：源账号数据一行未动，切回后仍可见；正文缓存 {} 个）",
                    migrated_sessions, copied_files
                )
            } else if migrate_sessions {
                format!("搬迁会话 {} 条、自动化 {} 条（【搬移】语义，切回原账号时这些会话不再显示；可在设置关闭会话跟随）", migrated_sessions, migrated_autos)
            } else {
                "会话保留在各自账号名下（官方语义；如需会话跟随可在设置开启）".to_string()
            };
            let mut m = format!(
                "已切换到目标账号（{}）：{}，准备重启 WorkBuddy 生效",
                key, session_note
            );
            if let Some(w) = &pin_warn {
                m.push_str(&format!("（⚠️ 会话置顶状态迁移未完成: {w}）"));
            }
            // issue #6：分组空间修复摘要（旧客户端 skipped，不打扰）
            if spaces_fix.get("skipped").is_none() {
                let a = spaces_fix.get("aligned").and_then(|x| x.as_u64()).unwrap_or(0);
                let mm = spaces_fix.get("dup_merged").and_then(|x| x.as_u64()).unwrap_or(0);
                let rr = spaces_fix.get("session_redirected").and_then(|x| x.as_u64()).unwrap_or(0);
                let aa = spaces_fix.get("automations_aligned").and_then(|x| x.as_u64()).unwrap_or(0);
                if a > 0 || mm > 0 || rr > 0 || aa > 0 {
                    m.push_str(&format!("；分组空间已对齐（归属 {a}、合并重名 {mm}、重定向会话 {rr}、任务归位 {aa}）"));
                }
            }
            // v0.7.17：把"清掉了几份客户端状态别名"透出来，方便确认防掉登录是否生效
            if sidecar_removed > 0 {
                m.push_str(&format!("；已清理 {sidecar_removed} 份旧会话标记（防止客户端误判登录过期）"));
            }
            m
        },
        uid: key.to_string(),
    })
}

/// RT 静默续期结果（返回给前端展示）
#[derive(Serialize)]
pub struct RefreshResult {
    pub uid: String,
    pub nickname: Option<String>,
    pub at_days_before: f64,
    pub at_days_after: f64,
    pub rt_days_after: f64,
    /// refreshToken 是否被服务端轮换（轮换后旧 RT 立即失效）
    pub rotated: bool,
    /// 续期前快照备份目录（出问题时可从它还原旧 RT）
    pub backup: String,
    pub message: String,
}

/// 用快照里的 refreshToken 做一次静默续期（issue #3 问题 C）。
///
/// 安全设计（每一条都对应一个真实毁灭性风险）：
///   1. **先备份**：续期前把快照 auth.info 整份复制到 `vault/<uid>/history/<ts>/auth.info`。
///      RT 一旦被服务端轮换，旧 RT 就彻底作废；备份是唯一回退点。
///   2. **不碰正在使用的登录态**：若目标是"当前登录账号"且客户端正在运行，直接拒绝 ——
///      客户端自身也会 refresh，两边用同一个 RT 抢，先到者成功、后到者 401，
///      等于主动把客户端踢下线。
///   3. **成功即写**：拿到响应后立刻解密 → 合并 → 重封信封 → 原子写（tmp+rename）。
///      写失败意味着新 RT 丢失，必须明确告知用户「需重新登录」，不能静默。
///   4. **不写明文**：原文件是 `$wbEncrypted` 加密落盘时，写回前重新封装（同 switch 链路）。
///
/// 返回 Ok 表示「续期成功且已落盘」，任何一步失败都返回 Err 且不修改原快照。
pub fn refresh_account(vault: &Path, uid: &str) -> Result<RefreshResult, String> {
    let snap_auth = vault.join(uid).join("snapshot").join("auth.info");
    if !snap_auth.exists() {
        return Err("该账号没有登录态快照，无法续期".into());
    }
    let raw = std::fs::read_to_string(&snap_auth).map_err(|e| format!("读取快照失败: {e}"))?;
    let original: Value = serde_json::from_str(&raw).map_err(|e| format!("快照不是合法 JSON: {e}"))?;

    // 原文件是否为加密落盘形态（决定写回时是否重新封装）
    let was_sealed = original
        .get("auth")
        .and_then(|a| a.get("accessToken"))
        .map(|t| t.is_object() && t.get("$wbEncrypted").is_some())
        .unwrap_or(false);

    // 解密出明文视图（只用于读 rt / 合并，绝不直接落盘）
    let mut plain = original.clone();
    if was_sealed && !wb_api::decrypt_envelope_fields(&mut plain) {
        return Err("快照是加密格式，但 Hub 解不开（at-rest 密钥不匹配），已中止（未消耗 RT）".into());
    }
    let auth = plain.get("auth").cloned().unwrap_or(Value::Null);
    let rt = auth.get("refreshToken").and_then(|t| t.as_str()).unwrap_or("").to_string();
    if rt.is_empty() {
        return Err("该账号快照里没有 refreshToken（可能是占位快照），无法续期".into());
    }
    let domain = auth.get("domain").and_then(|d| d.as_str()).unwrap_or("").to_string();
    let at_before = auth
        .get("expiresAt")
        .and_then(|x| x.as_i64())
        .map(|ms| (ms - now_ms_i64()) as f64 / 86_400_000.0)
        .unwrap_or(0.0);

    // 风险 #2：与客户端抢同一个 refreshToken
    let is_current = current_account_key().as_deref() == Some(uid);
    if is_current && is_workbuddy_running() {
        return Err(
            "该账号是当前登录账号且 WorkBuddy 正在运行：此时续期会和客户端争抢同一个 refreshToken，\
             可能导致客户端被强制登出。请先退出 WorkBuddy 再执行续期"
                .into(),
        );
    }

    // 风险 #1：先备份（RT 轮换后旧 RT 永久失效，备份是唯一回退点）
    let ts = chrono_now();
    let backup_dir = vault.join(uid).join("history").join(&ts);
    std::fs::create_dir_all(&backup_dir).map_err(|e| format!("创建备份目录失败（已中止，未消耗 RT）: {e}"))?;
    std::fs::copy(&snap_auth, backup_dir.join("auth.info"))
        .map_err(|e| format!("备份快照失败（已中止，未消耗 RT）: {e}"))?;

    // 真正触发 RT 轮换的网络调用
    let new_auth = wb_api::refresh_tokens(&rt, &domain)?;

    // 合并新字段：只覆盖服务端确实返回的字段，未返回的保留旧值
    // （尤其 refreshToken：部分实现不轮换，若无脑覆盖会把 RT 清空 → 账号直接废掉）
    let new_rt = new_auth.get("refreshToken").and_then(|t| t.as_str()).unwrap_or("").to_string();
    let rotated = !new_rt.is_empty() && new_rt != rt;

    let now = now_ms_i64();
    {
        let target = plain
            .get_mut("auth")
            .ok_or("快照缺少 auth 节点")?;
        let obj = target.as_object_mut().ok_or("auth 不是对象")?;
        for k in [
            "accessToken", "refreshToken", "expiresIn", "refreshExpiresIn",
            "tokenType", "sessionState", "domain", "lastRefreshTime",
        ] {
            if let Some(v) = new_auth.get(k) {
                if !v.is_null() {
                    obj.insert(k.to_string(), v.clone());
                }
            }
        }
        // 重算绝对到期时间（官方 calculateExpiresAt 同口径：now + expiresIn*1000）
        let exp_in = obj.get("expiresIn").and_then(|x| x.as_i64());
        if let Some(sec) = exp_in {
            if sec > 0 {
                obj.insert("expiresAt".into(), json!(now + sec * 1000));
            }
        }
        let rexp_in = obj.get("refreshExpiresIn").and_then(|x| x.as_i64());
        if let Some(sec) = rexp_in {
            if sec > 0 {
                obj.insert("refreshExpiresAt".into(), json!(now + sec * 1000));
            }
        }
        if !obj.contains_key("lastRefreshTime") {
            obj.insert("lastRefreshTime".into(), json!(now));
        }
    }

    // 写回前按原形态重新封装（绝不落明文）
    if was_sealed {
        let (_n, errs) = wb_api::seal_sensitive_fields(&mut plain);
        if !errs.is_empty() {
            return Err(format!(
                "续期已成功但重新加密失败（旧 RT 可能已被服务端作废，请立刻重新登录该账号）: {}",
                errs.join("; ")
            ));
        }
    }

    let out = serde_json::to_string_pretty(&plain).map_err(|e| format!("序列化失败: {e}"))?;
    if let Err(e) = write_atomic(&snap_auth, &out) {
        return Err(format!(
            "续期成功但写回快照失败（旧 RT 可能已被服务端作废，请立刻重新登录该账号）: {e}"
        ));
    }

    // 若目标就是当前登录账号（客户端未运行），同步更新登录态文件，否则重启客户端仍用旧 token
    if is_current {
        if let Some(af) = auth_file() {
            if let Err(e) = write_atomic(&af, &out) {
                return Err(format!("快照已更新，但登录态文件写回失败: {e}"));
            }
        }
    }

    let at_after = plain
        .get("auth")
        .and_then(|a| a.get("expiresAt"))
        .and_then(|x| x.as_i64())
        .map(|ms| (ms - now) as f64 / 86_400_000.0)
        .unwrap_or(0.0);
    let rt_after = plain
        .get("auth")
        .and_then(|a| a.get("refreshExpiresAt"))
        .and_then(|x| x.as_i64())
        .map(|ms| (ms - now) as f64 / 86_400_000.0)
        .unwrap_or(0.0);

    Ok(RefreshResult {
        uid: uid.to_string(),
        nickname: None,
        at_days_before: (at_before * 10.0).round() / 10.0,
        at_days_after: (at_after * 10.0).round() / 10.0,
        rt_days_after: (rt_after * 10.0).round() / 10.0,
        rotated,
        backup: backup_dir.to_string_lossy().into_owned(),
        message: format!(
            "续期成功：AT {:.1} → {:.1} 天，RT 剩 {:.1} 天{}",
            at_before, at_after, rt_after,
            if rotated { "（refreshToken 已轮换，旧 RT 即刻作废）" } else { "（RT 未轮换）" }
        ),
    })
}

/// 批量登录态健康预检（issue #3 问题 B）：只读、无副作用，可随时调用。
///
/// 输出每个账号一条：
///   { uid, nickname, current, has_snapshot, state, label, at_days_left, http_status, detail }
///
/// state 三态（外加两个边界态）：
///   ok        正常，可签到
///   expiring  服务端仍接受，但 AT 不足 7 天 → 建议续期
///   revoked   服务端已吊销（JWT 未到期却 401）→ **需重新登录**，签到必然失败
///   expired   AT 自身已过期 → 需重新登录
///   error     网络/风控等临时问题，可重试
///
/// 账号之间串行 + 250ms 间隔，避免批量探测触发服务端风控。
/// 取某账号的登录态：**当前账号优先用实况文件**（快照可能已被吊销），其余读快照。
/// 真实事故：当前登录的 xmgz 显示"无法获取登录信息"——因为查额度读的是 11-07 的旧快照 token。
pub fn login_for_account(vault: &Path, a: &AccountInfo) -> Option<wb_api::LoginInfo> {
    if a.current {
        if let Some(l) = wb_api::load_login() {
            // 校验实况文件确实属于这个账号（防止切换瞬间读到别的号）
            if l.uid == a.uid || l.uid.is_empty() {
                return Some(l);
            }
        }
    }
    let snap = vault.join(&a.key).join("snapshot").join("auth.info");
    wb_api::login_from_file(&snap)
}

/// 同步当前账号快照（v0.7.10）：当前登录态是唯一真相，快照跟着刷新。
/// 否则「切走 → 再切回」会写回过期 token，直接掉登录（今天用户踩的就是这个）。
/// 返回 true 表示做了同步。
pub fn sync_current_snapshot(vault: &Path) -> bool {
    let Some(cur_key) = current_account_key() else { return false };
    let Some(live) = wb_api::load_login() else { return false };
    let snap_auth = vault.join(&cur_key).join("snapshot").join("auth.info");
    // 比对：快照 token 与实况不同才写（避免无谓 IO）
    if let Some(old) = wb_api::login_from_file(&snap_auth) {
        if old.token == live.token { return false; }
    } else if !snap_auth.exists() {
        return false;   // 没快照目录的账号不自动建，交给用户主动备份
    }
    snapshot_current(vault).is_ok()
}

pub fn preflight_accounts(vault: &Path) -> Vec<Value> {
    let accs = list_accounts(vault);
    let mut out = Vec::new();
    for (i, a) in accs.iter().enumerate() {
        let base = json!({
            "uid": a.uid,
            "key": a.key,
            "form": a.form,
            "enterprise_id": a.enterprise_id,
            "nickname": a.nickname,
            "current": a.current,
            "has_snapshot": a.has_snapshot,
        });
        let Some(login) = login_for_account(vault, a) else {
            let mut v = base;
            v["state"] = json!("no_login");
            v["label"] = json!("无可用登录态");
            v["at_days_left"] = Value::Null;
            v["http_status"] = Value::Null;
            v["region"] = Value::Null;
            v["detail"] = json!(if a.has_snapshot { "快照存在但解不出 token" } else { "没有登录态快照" });
            out.push(v);
            continue;
        };
        let mut merged = base;
        // 区域：cn=国内版，global=海外版（WorkBuddy AI）。两者的网关与凭据互不通用，
        // UI 上标出来，用户才知道某个账号为什么在另一套额度体系里（issue #4）。
        merged["region"] = json!(wb_api::region_of_domain(&login.domain));
        merged["domain"] = json!(login.domain);
        if let Value::Object(pf) = wb_api::preflight_login(&login) {
            // v0.7.6：探测结果落盘（状态机 + 熔断计数）
            let snap = Value::Object(pf.clone());
            record_probe(vault, &a.key, &snap);
            for (k, v) in pf {
                merged[k] = v;
            }
        }
        out.push(merged);
        // 最后一个不用等
        if i + 1 < accs.len() {
            std::thread::sleep(std::time::Duration::from_millis(250));
        }
    }
    out
}

// ============================================================
// 契约自检（v0.7.8）
//
// 官方一年加了三个新机制，Hub 全是事后追：spaces 归并(5.11.2)、accounts 数组(5.11.x)、
// observation.json(5.11.x)、双层启动(5.12+)。等到用户切号掉登录才发现，太晚。
//
// 契约自检的思路：不判断版本号，而是断言"我们依赖的结构还在"。
// 官方改结构 → 启动就报警，而不是运行时炸。每天/每次启动跑一次，几乎零成本。
// ============================================================
pub fn contract_check(vault: &Path) -> Value {
    let mut issues: Vec<String> = Vec::new();
    let mut notes: Vec<String> = Vec::new();

    // 1) 登录态文件必需字段
    if let Some(af) = auth_file() {
        match std::fs::read_to_string(&af).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok()) {
            Some(v) => {
                for (path, label) in [
                    ("/auth/accessToken", "accessToken"),
                    ("/auth/refreshToken", "refreshToken"),
                    ("/auth/expiresAt", "expiresAt"),
                    ("/auth/refreshExpiresAt", "refreshExpiresAt"),
                    ("/account/uid", "account.uid"),
                ] {
                    if v.pointer(path).is_none() {
                        issues.push(format!("auth.info 缺少字段 {label}（{path}）"));
                    }
                }
                if v.get("accounts").is_some() || v.get("allAccounts").is_some() {
                    notes.push("官方已启用多账号数组（accounts/allAccounts）".into());
                }
            }
            None => issues.push("当前登录态文件解析失败或不存在".into()),
        }
    } else {
        issues.push("定位不到登录态文件".into());
    }

    // 2) observation.json（官方 5.11.x 新机制）
    if let Some(dir) = wb_api::auth_candidates().iter().find(|p| p.exists()).and_then(|p| p.parent().map(|x| x.to_path_buf())) {
        if let Ok(rd) = std::fs::read_dir(&dir) {
            let has_obs = rd.flatten().any(|e| {
                e.file_name().to_str().map(|s| s.starts_with("workbuddy-desktop.info.") && s.ends_with(".observation.json")).unwrap_or(false)
            });
            if has_obs { notes.push("存在 observation.json（切换时应删除以免 identity 冲突）".into()); }
        }
    }

    // 3) 会话库关键结构
    if let Some(db) = workbuddy_db_path() {
        match rusqlite::Connection::open_with_flags(&db, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY) {
            Ok(c) => {
                let has = |sql: &str| c.query_row(sql, [], |r| r.get::<_, i64>(0)).unwrap_or(0) > 0;
                if !has("SELECT COUNT(*) FROM pragma_table_info('sessions') WHERE name='user_id'") {
                    issues.push("sessions 表缺少 user_id 列（会话归属迁移会失效）".into());
                }
                if !has("SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='automations'") {
                    notes.push("automations 表不存在（官方可能改名）".into());
                }
                if !has("SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='spaces'") {
                    notes.push("spaces 表不存在（分组修复不适用）".into());
                }
            }
            Err(e) => issues.push(format!("会话库只读打开失败: {e}")),
        }
    } else {
        issues.push("定位不到 workbuddy.db".into());
    }

    // 4) 客户端启动架构
    let arch = wb_api::client_arch();
    let ver = arch.get("version").and_then(|x| x.as_str()).unwrap_or("?");
    let is_launcher = arch.get("launcher").and_then(|x| x.as_bool()).unwrap_or(false);
    let has_exe = arch.get("app_exe").and_then(|x| x.as_str()).map(|s| !s.is_empty()).unwrap_or(false);
    if is_launcher && !has_exe {
        issues.push(format!("客户端 {ver} 为双层架构但未定位 app.exe（切换会被拒绝）"));
    } else if is_launcher {
        notes.push(format!("客户端 {ver} 双层架构，已定位 app.exe"));
    }

    json!({ "ok": issues.is_empty(), "version": ver, "issues": issues, "notes": notes,
            "vault": vault.to_string_lossy() })
}

// ============================================================
// 结构化事件日志（v0.7.8，借鉴 WorkBuddy Manager 的 request_logs）
//
// 现在"账号怎么了"只能靠现场跑测试，因为结论不落盘、不可查。
// 事件日志把每次 切换/探测/续期 记成一行 JSONL：可统计"这账号一周失败几次"、
// "切换平均耗时"，比 localStorage 的 100 条滚动通知强得多。
// 只追加不修改；超过 5000 行滚动截断（防止无限增长）。
// ============================================================
fn events_path(vault: &Path) -> std::path::PathBuf { vault.join("events.jsonl") }

pub fn log_event(vault: &Path, op: &str, key: &str, ok: bool, http: Option<i64>, ms: u64, err: &str) {
    let line = json!({
        "ts": now_ms(),
        "op": op,          // switch / probe / refresh / backup
        "key": key,
        "ok": ok,
        "http": http,
        "ms": ms,
        "err": if err.is_empty() { Value::Null } else { json!(err.chars().take(200).collect::<String>()) },
    });
    let p = events_path(vault);
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(&p) {
        use std::io::Write;
        let _ = writeln!(f, "{}", line);
    }
}

/// 读取最近 N 条事件（新的在前）。
pub fn read_events(vault: &Path, limit: usize) -> Vec<Value> {
    let Ok(txt) = std::fs::read_to_string(events_path(vault)) else { return Vec::new() };
    let mut v: Vec<Value> = txt.lines().rev().take(limit)
        .filter_map(|l| serde_json::from_str::<Value>(l).ok())
        .collect();
    // 超过 5000 行时压缩（保留最近 2000）——低频操作，启动时做一次即可
    let total = txt.lines().count();
    if total > 5000 {
        let keep: Vec<String> = txt.lines().rev().take(2000).map(|s| s.to_string()).collect();
        let body = keep.into_iter().rev().collect::<Vec<_>>().join("\n");
        let _ = std::fs::write(events_path(vault), body + "\n");
    }
    v.truncate(limit);
    v
}

// ============================================================
// 账号状态机 + 熔断（v0.7.6，借鉴 WorkBuddy Manager 的 account_risk_events）
//
// Manager 的设计要点（值得学）：
//   · failures / last_failure_at —— 连续失败计数，不是单次判定
//   · pause_until —— 熔断窗口，避免反复糟蹋同一账号
//   · needs_review —— 需人工复核，UI 不能静默略过
//   · http_status —— 保留原始状态码，便于区分 401/403/限流
// Hub 原本每次都现场 preflight，结论用完即弃：切换照样写回死 token，
// 于是"切换 → 掉登录 → 重新登录 → 再切 → 再掉"。状态必须落盘。
// ============================================================

fn state_path(vault: &Path) -> std::path::PathBuf { vault.join("account_state.json") }

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct AccountState {
    pub state: String,          // ok / expiring / revoked / expired / no_login / unknown
    pub http_status: Option<i64>,
    pub failures: u32,          // 连续失败次数
    pub last_verified: u64,     // 上次探测时间（毫秒）
    pub last_failure_at: u64,
    pub pause_until: u64,       // 熔断截止（毫秒），0=未熔断
    pub needs_review: bool,     // 需人工复核
}

pub fn load_states(vault: &Path) -> std::collections::HashMap<String, AccountState> {
    std::fs::read_to_string(state_path(vault))
        .ok()
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_default()
}

fn save_states(vault: &Path, m: &std::collections::HashMap<String, AccountState>) {
    if let Ok(t) = serde_json::to_string_pretty(m) { let _ = std::fs::write(state_path(vault), t); }
}

fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// 记录一次探测结果。401/403 计入失败并触发熔断（3 次失败 → 暂停 30 分钟）。
pub fn record_probe(vault: &Path, key: &str, pf: &Value) {
    let mut m = load_states(vault);
    let st = pf.get("state").and_then(|x| x.as_str()).unwrap_or("unknown").to_string();
    let http = pf.get("http_status").and_then(|x| x.as_i64());
    let e = m.entry(key.to_string()).or_default();
    e.state = st.clone();
    e.http_status = http;
    e.last_verified = now_ms();
    if st == "revoked" || st == "expired" || st == "no_login" {
        e.failures = e.failures.saturating_add(1);
        e.last_failure_at = now_ms();
        e.needs_review = true;
        if e.failures >= 3 {
            // 熔断：30 分钟内不再自动尝试该账号
            e.pause_until = now_ms() + 30 * 60 * 1000;
        }
    } else if st == "ok" {
        e.failures = 0;
        e.pause_until = 0;
        e.needs_review = false;
    }
    save_states(vault, &m);
}

/// 公开体检入口：供测试与前端"预检单账号"复用。
pub fn check_target_health(vault: &Path, key: &str) -> Result<(), String> { guard_target(vault, key) }

/// 切换前的目标账号体检：返回 Err(错误前缀:说明) 表示不可切。
/// 前缀供前端识别：TARGET_REVOKED / TARGET_PAUSED / TARGET_NO_LOGIN
fn guard_target(vault: &Path, key: &str) -> Result<(), String> {
    // v0.7.10：当前账号优先用实况文件（快照旧会导致自己的号被误判 revoked）
    let accs = list_accounts(vault);
    let target = accs.iter().find(|a| a.key == key);
    let login = target.and_then(|a| login_for_account(vault, a))
        .or_else(|| wb_api::login_from_file(&vault.join(key).join("snapshot").join("auth.info")));
    let Some(login) = login else {
        return Err(format!("TARGET_NO_LOGIN:{key}|该账号没有可用登录态快照，请先在官方客户端登录后回到 Hub 备份。"));
    };
    // 现场探测（一次只读请求，不轮换 token）
    let t0 = now_ms();
    let pf = wb_api::preflight_login(&login);
    record_probe(vault, key, &pf);
    let st = pf.get("state").and_then(|x| x.as_str()).unwrap_or("unknown");
    let http = pf.get("http_status").and_then(|x| x.as_i64()).unwrap_or(0);
    log_event(vault, "probe", key, st == "ok" || st == "expiring", Some(http), now_ms() - t0,
              if st == "ok" || st == "expiring" { "" } else { st });
    match st {
        "ok" | "expiring" => Ok(()),
        "revoked" => Err(format!(
            "TARGET_REVOKED:{key}|目标账号的登录态已被服务端吊销（HTTP {http}）。\
            切过去会直接掉登录。请在官方 WorkBuddy 客户端退出该账号并用它重新登录一次，\
            之后回 Hub 点「备份当前」再切换。"
        )),
        "expired" => Err(format!(
            "TARGET_REVOKED:{key}|目标账号的 accessToken 已本地过期，切过去无法使用。\
            请在官方客户端重新登录该账号后再试。"
        )),
        _ => {
            // v0.7.21：探测失败不再盲放行。
            // 此前 state=error（WAF 403 / 429 / 网络异常）会落到这里直接 Ok ——
            // 而本机已知 WAF 会拦缺 UA 的 rustls 请求（403），等于体检永远形同虚设：
            // 切到 RT 已吊销的号 → 客户端启动 401 → auth-loss-observer 强制登出
            // →「对话全没了」（2026-12-11 用户实测，preflight 明明一发就能发现 401）。
            // 保守拦截：探测不到健康证据就不切。探测是一发只读请求，重试即可恢复。
            if st == "error" {
                let label = pf.get("label").and_then(|x| x.as_str()).unwrap_or("未知");
                let detail = pf.get("detail").and_then(|x| x.as_str()).unwrap_or("");
                return Err(format!(
                    "TARGET_PROBE_FAILED:{key}|无法确认目标账号登录态健康（{label}：{detail}）。\
                    已拒绝盲切 —— 直接重试一次通常就能恢复；若持续失败请检查网络或代理设置。"
                ));
            }
            // 熔断检查兜底（本地过期但状态文件里已有连败记录）
            let m = load_states(vault);
            if let Some(e) = m.get(key) {
                if e.pause_until > now_ms() {
                    let mins = (e.pause_until - now_ms()) / 60000 + 1;
                    return Err(format!(
                        "TARGET_PAUSED:{key}|该账号连续失败 {} 次，已熔断 {} 分钟（防止进一步糟蹋登录态）。\
                        请先在官方客户端确认该账号能正常登录。",
                        e.failures, mins
                    ));
                }
            }
            Ok(())
        }
    }
}

/// 删除账号结果
#[derive(Serialize, Debug)]
pub struct DeleteResult {
    pub uid: String,
    pub nickname: Option<String>,
    /// 快照被移到哪里（空串 = 本来就没有快照，只做了隐藏）
    pub moved_to: String,
    /// 是否顺带移走了历史备份
    pub history_moved: bool,
}

fn ignored_file() -> PathBuf {
    hub_home().join("ignored_accounts.json")
}

/// 被用户主动隐藏/删除的 uid 集合。
///
/// 为什么需要它：账号列表的来源是三处合并（auth.allAccounts、local_storage 登记表、
/// vault 快照）。只删 vault 目录，另外两处仍会把它吐出来，表现为「删了还在，只是变成未登录」。
/// 所以删除 = 移走快照 + 把 uid 记进这个忽略表。
pub fn ignored_uids() -> std::collections::HashSet<String> {
    let mut set = std::collections::HashSet::new();
    let Ok(s) = std::fs::read_to_string(ignored_file()) else { return set; };
    let Ok(v) = serde_json::from_str::<Value>(&s) else { return set; };
    if let Some(arr) = v.get("uids").and_then(|x| x.as_array()) {
        for u in arr {
            if let Some(u) = u.as_str() {
                if !u.is_empty() { set.insert(u.to_string()); }
            }
        }
    }
    set
}

fn save_ignored(set: &std::collections::HashSet<String>) -> Result<(), String> {
    let f = ignored_file();
    if let Some(d) = f.parent() {
        std::fs::create_dir_all(d).map_err(|e| format!("创建目录失败: {e}"))?;
    }
    let mut uids: Vec<&String> = set.iter().collect();
    uids.sort();
    let body = json!({ "uids": uids, "updated_at": now_ms_i64() });
    let s = serde_json::to_string_pretty(&body).map_err(|e| e.to_string())?;
    std::fs::write(&f, s).map_err(|e| format!("写入忽略表失败: {e}"))
}

/// 删除一个已保存的账号（失效账号清理）。
///
/// 设计原则是「可后悔」，因为快照里含登录态，误删无法重建：
///   1. **当前登录账号直接拒绝** —— 那是正在用的账号，删掉只会让列表和真实状态脱节
///   2. 快照用 **rename 移到 `vault/.trash/<uid>.<ts>/`**，同盘瞬时、不占额外空间，
///      而不是 `rm -rf`；需要时用 `restore_account` 或手动移回即可
///   3. uid 记入 `ignored_accounts.json`，`list_accounts` 过滤掉它
///      （若不记，auth.allAccounts 与 local_storage 登记表仍会把它吐出来）
pub fn delete_account(vault: &Path, uid: &str) -> Result<DeleteResult, String> {
    if uid.trim().is_empty() {
        return Err("uid 为空".into());
    }
    if current_account_key().as_deref() == Some(uid) {
        return Err(
            "这是当前登录账号，不能删除。请先在 WorkBuddy 里切换到其他账号，或先切换 Hub 到别的账号再删".into(),
        );
    }

    // 昵称仅用于回执展示
    let nickname = list_accounts(vault)
        .into_iter()
        .find(|a| a.uid == uid)
        .and_then(|a| a.nickname);

    // 1) 移走快照（含 history）到回收站，可还原
    let src = vault.join(uid);
    let mut moved_to = String::new();
    let mut history_moved = false;
    if src.exists() {
        let trash = vault.join(".trash");
        std::fs::create_dir_all(&trash).map_err(|e| format!("创建回收站目录失败: {e}"))?;
        let dst = trash.join(format!("{}.{}", uid, chrono_now()));
        // 同盘 rename 是原子操作；跨设备时回退到复制后删除
        if let Err(_e) = std::fs::rename(&src, &dst) {
            copy_dir_all(&src, &dst).map_err(|e| format!("移动快照失败: {e}"))?;
            std::fs::remove_dir_all(&src).map_err(|e| format!("清理旧快照失败: {e}"))?;
        }
        history_moved = dst.join("history").exists();
        moved_to = dst.to_string_lossy().into_owned();
    }

    // 2) 记入忽略表
    let mut set = ignored_uids();
    set.insert(uid.to_string());
    save_ignored(&set)?;

    Ok(DeleteResult {
        uid: uid.to_string(),
        nickname,
        moved_to,
        history_moved,
    })
}

/// 恢复被删除的账号：解除忽略 + 把回收站里最近一份快照移回原位。
pub fn restore_account(vault: &Path, uid: &str) -> Result<Value, String> {
    let mut set = ignored_uids();
    set.remove(uid);
    save_ignored(&set)?;

    let src = vault.join(uid);
    let mut restored = false;
    if !src.exists() {
        let trash = vault.join(".trash");
        if let Ok(rd) = std::fs::read_dir(&trash) {
            // 目录名形如 <uid>.<ts>，取 ts 最大的一份
            let mut cands: Vec<(String, PathBuf)> = rd
                .flatten()
                .filter_map(|e| {
                    let p = e.path();
                    let n = p.file_name()?.to_str()?.to_string();
                    let (u, ts) = n.rsplit_once('.')?;
                    if u == uid { Some((ts.to_string(), p)) } else { None }
                })
                .collect();
            cands.sort_unstable_by_key(|b| std::cmp::Reverse(b.0.clone()));
            if let Some((_, p)) = cands.into_iter().next() {
                std::fs::rename(&p, &src).map_err(|e| format!("还原快照失败: {e}"))?;
                restored = true;
            }
        }
    } else {
        restored = true;
    }
    Ok(json!({ "uid": uid, "restored": restored }))
}

/// 检测 spaces 归属是否与当前登录 uid 一致（表不存在 → false，即无需修复）
fn spaces_need_repair(db: &Path, uid: &str) -> Result<bool, String> {
    let conn = Connection::open(db).map_err(|e| format!("打开 workbuddy.db 失败: {e}"))?;
    let has: i64 = conn
        .query_row("SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='spaces'", [], |r| r.get(0))
        .unwrap_or(0);
    if has == 0 { return Ok(false); }
    let mismatched: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM spaces WHERE deleted_at = -1 AND user_id != ?1",
            [uid],
            |r| r.get(0),
        )
        .map_err(|e| format!("查询 spaces 失败: {e}"))?;
    Ok(mismatched > 0)
}

/// 修复「分组空间」归属（issue #6）：官方 5.11.2 切换账号时只把 `sessions.user_id`
/// 归并到当前账号，`spaces` 不跟随 —— 导致输入框「选择分组」下拉按
/// `user_id = 当前账号` 过滤后恒为空（表现为"分组全没了"）。issue 反馈者给了
/// 三段已验证 SQL，这里按同样语义实现，并做三件官方没做的事：
///   1) 把 spaces.user_id 对齐到目标账号
///   2) 同名分组去重：保留目标账号名下的那个（没有则保留最新），其余会话引用重定向后软删
///   3) 补 primary_folder_path（seed 出来的空间只有 create_folder_path）
///
/// 兼容性：旧客户端（如 5.9.3）没有 spaces 表 → 直接返回 skipped，不报错。
/// 安全性：只碰 deleted_at = -1 的行；切换前已有整库备份；调用发生在客户端退出后（WAL 安全）。
pub fn repair_spaces(db: &Path, uid: &str) -> Result<Value, String> {
    let conn = Connection::open(db).map_err(|e| format!("打开 workbuddy.db 失败: {e}"))?;
    let _ = conn.execute("PRAGMA busy_timeout=8000", []);

    let has_spaces: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='spaces'",
            [],
            |r| r.get(0),
        )
        .unwrap_or(0);
    if has_spaces == 0 {
        return Ok(json!({ "ok": true, "skipped": true, "reason": "当前客户端版本没有 spaces 表（5.11.2 之前无分组空间功能）" }));
    }

    // 1) 归属对齐
    let aligned = conn
        .execute("UPDATE spaces SET user_id = ?1 WHERE deleted_at = -1 AND user_id != ?1", [uid])
        .map_err(|e| format!("对齐 spaces.user_id 失败: {e}"))?;

    // 1.5) 定时任务归属对齐（用户反馈「切换后对话过去了，账号/任务没过去」）
    //
    // migrate_sessions_user_id() 只迁 from_uid 名下的 automations —— 历史残留
    //（如已被吊销、此后再没当过切换源的账号）的任务会永远挂在旧 uid 下。
    // 与 spaces 的宽语义保持一致：本机就是「一人多号、一次激活一个」，任务全归当前号。
    // 客户端旧版本无此表则忽略。
    let auto_aligned = conn
        .execute("UPDATE automations SET owner_user_id = ?1 WHERE owner_user_id != ?1", [uid])
        .unwrap_or(0);

    // 2) 同名去重（优先保留当前账号名下的，其次保留最新创建的）
    let mut rows: Vec<(String, String)> = Vec::new();
    {
        let mut stmt = conn
            .prepare("SELECT id, name FROM spaces WHERE deleted_at = -1 ORDER BY (user_id = ?1) DESC, rowid DESC")
            .map_err(|e| format!("读取 spaces 失败: {e}"))?;
        let it = stmt
            .query_map([uid], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
            .map_err(|e| format!("查询 spaces 失败: {e}"))?;
        for x in it.flatten() { rows.push(x); }
    }
    let mut keep: std::collections::HashMap<String, String> = std::collections::HashMap::new();
    let mut dupes: Vec<(String, String)> = Vec::new(); // (dup_id, keep_id)
    for (id, name) in rows {
        match keep.get(&name) {
            None => { keep.insert(name, id); }
            Some(k) => { dupes.push((id, k.clone())); }
        }
    }
    let now_ms = now_ms_i64();
    let mut redirected = 0usize;
    let mut merged = 0usize;
    for (dup_id, keep_id) in &dupes {
        // 会话引用重定向（失败不致命，继续处理其它分组）
        if let Ok(n) = conn.execute("UPDATE sessions SET space_id = ?1 WHERE space_id = ?2", [keep_id, dup_id]) {
            redirected += n;
        }
        if conn
            .execute("UPDATE spaces SET deleted_at = ?1 WHERE id = ?2", rusqlite::params![now_ms, dup_id])
            .is_ok()
        {
            merged += 1;
        }
    }

    // 3) 补主文件夹路径（下拉疑似要求非空）
    let filled = conn
        .execute(
            "UPDATE spaces SET primary_folder_path = create_folder_path \
             WHERE deleted_at = -1 AND primary_folder_path IS NULL AND create_folder_path IS NOT NULL",
            [],
        )
        .unwrap_or(0);

    Ok(json!({
        "ok": true,
        "aligned": aligned,
        "dup_merged": merged,
        "session_redirected": redirected,
        "primary_filled": filled,
        "spaces_total": keep.len(),
        "automations_aligned": auto_aligned,
    }))
}

/// 会话复制（跨账号，源不受影响）——v0.6.29，自 changexbc/workbuddy-switch 的
/// "会话复制"启发：与切换时的**搬移**不同，这里为每个会话生成新 id 的副本，
/// user_id 指向目标账号，源账号照常可见。
/// 只处理本地 workbuddy.db；云端会话由客户端启动后自行同步。
pub fn copy_sessions(from_key: &str, to_key: &str) -> Result<Value, String> {
    let (from_uid, _) = parse_key(from_key);
    let (to_uid, _) = parse_key(to_key);
    if from_uid == to_uid {
        return Err("源账号与目标账号 uid 相同（同账号的个人/企业版共用会话），无需复制".into());
    }
    let db = workbuddy_db_path().ok_or("未找到 workbuddy.db")?;
    let bak = db.with_extension(format!("copy-backup.{}", chrono_now()));
    std::fs::copy(&db, &bak).map_err(|e| format!("备份 workbuddy.db 失败（已中止，未做任何修改）: {e}"))?;

    let conn = Connection::open(&db).map_err(|e| format!("打开数据库失败: {e}"))?;
    let _ = conn.execute("PRAGMA busy_timeout=8000", []);
    let sql = "INSERT INTO sessions (id, cwd, user_id, title, custom_title, status, created_at, updated_at, deleted_at)
               SELECT id || '-copy-' || abs(random() % 100000), cwd, ?1,
                      COALESCE(title, ''),
                      COALESCE(custom_title, '') || '（副本）',
                      status, created_at, updated_at, deleted_at
               FROM sessions WHERE user_id = ?2";
    let n = conn
        .execute(sql, rusqlite::params![to_uid, from_uid])
        .map_err(|e| format!("复制失败: {e}"))?;
    Ok(json!({ "ok": true, "copied": n, "backup": bak.to_string_lossy() }))
}

/// 当前被隐藏/删除的账号清单（供 UI 展示与恢复）
pub fn list_ignored(vault: &Path) -> Vec<Value> {
    let set = ignored_uids();
    let mut out = Vec::new();
    for uid in set {
        // 回收站里是否还有可还原的快照
        let mut trash_items = 0usize;
        if let Ok(rd) = std::fs::read_dir(vault.join(".trash")) {
            for e in rd.flatten() {
                if let Some(n) = e.file_name().to_str() {
                    if n.rsplit_once('.').map(|(u, _)| u == uid).unwrap_or(false) {
                        trash_items += 1;
                    }
                }
            }
        }
        out.push(json!({
            "uid": uid,
            "nickname": Value::Null,
            "restorable": trash_items > 0,
            "trash_items": trash_items,
        }));
    }
    out.sort_by(|a, b| a["uid"].as_str().unwrap_or("").cmp(b["uid"].as_str().unwrap_or("")));
    out
}

fn now_ms_i64() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// 用 Rust 内嵌 SQLite（rusqlite，bundled 特征）把 workbuddy.db 中属于 from_uid 的
/// 会话/自动化归属改写到 to_uid。避免 WorkBuddy 在 Windows 上自行调用系统 `sqlite3` CLI
/// 导致"program not found"失败（这正是 v0.5.0 用户报告的根因）。
///
/// 涉及表（均按 user_id / owner_user_id 标记归属，无外键、无触发器，可安全改写）：
/// - sessions.user_id                         会话列表（对话）——改写归属
/// - automations.owner_user_id                定时任务归属——改写归属
/// - automation_delivery_outbox.owner_user_id 自动化投递记录归属——改写归属
/// - memory.user_id                           用户记忆库归属——改写归属
///
/// 迁移前会备份原 db 到同目录 `.workbuddy.db.migrate-backup.<from>.<ts>`，失败不破坏原文件。
/// 返回 (搬迁的会话数, 搬迁的自动化数)；出错时返回 Err（由调用方决定是否中止切换）。
pub fn migrate_sessions_user_id(from_uid: &str, to_uid: &str) -> Result<(i64, i64), String> {
    let Some(db) = workbuddy_db_path() else {
        // 本机没有会话库（极少见），视为无需搬迁，不报错中断切换
        return Ok((0, 0));
    };

    // 先备份（带时间戳，避免覆盖）
    let ts = chrono_now();
    let backup = db.with_extension(format!("migrate-backup.{}.{}", from_uid, ts));
    std::fs::copy(&db, &backup).map_err(|e| format!("备份 workbuddy.db 失败: {e}"))?;

    let conn = Connection::open(&db).map_err(|e| format!("打开 workbuddy.db 失败: {e}"))?;
    // 兜底：若 WorkBuddy 仍残留锁，等待而非立即失败（配合 quit_workbuddy 轮询退出，基本不会触发）
    let _ = conn.execute("PRAGMA busy_timeout=8000", []);

    // 会话归属改写（核心诉求：切账号，会话跟着过去）
    let s_changed = conn
        .execute(
            "UPDATE sessions SET user_id = ?1 WHERE user_id = ?2",
            [to_uid, from_uid],
        )
        .map_err(|e| format!("更新 sessions.user_id 失败: {e}"))?;

    // 自动化归属改写（失败不致命，仍尝试继续）
    let a_changed = conn
        .execute(
            "UPDATE automations SET owner_user_id = ?1 WHERE owner_user_id = ?2",
            [to_uid, from_uid],
        )
        .unwrap_or(0);

    // 自动化投递记录归属改写（不存在该表则忽略）
    let _ = conn.execute(
        "UPDATE automation_delivery_outbox SET owner_user_id = ?1 WHERE owner_user_id = ?2",
        [to_uid, from_uid],
    );

    // 用户记忆库归属改写（不存在该表则忽略）
    let _ = conn.execute(
        "UPDATE memory SET user_id = ?1 WHERE user_id = ?2",
        [to_uid, from_uid],
    );

    // 分组空间归属改写（issue #10 现象二）
    //
    // 症状：sessions 跟着走了、spaces 全挂在旧 uid 下 → 客户端按当前 uid 过滤分组时
    // 下拉恒为空，那批带 space_id 的会话在分组视图里看不到，用户感知就是「对话没带过来」。
    //
    // 为什么不只依赖切换后的 repair_spaces()：
    //   1. repair_spaces 只在 switch_account 成功时被调用；一旦切换中途报错就整段跳过
    //   2. 它做的是「所有活跃 space 全归当前 uid」，语义比这里更宽 —— 迁移只该动本账号的
    // 这里只把 from_uid 名下的转过去，与 sessions 的迁移口径保持一致（不会误抢别人的分组）。
    // 旧客户端（5.11.2 之前）没有 spaces 表 → 忽略错误。
    let _ = conn.execute(
        "UPDATE spaces SET user_id = ?1 WHERE user_id = ?2",
        [to_uid, from_uid],
    );

    Ok((s_changed as i64, a_changed as i64))
}

// ---------------------------------------------------------------------------
// 会话「复制」语义（v0.7.15）—— 仅用于「切到国际版」
//
// 为什么需要它：上面的 migrate_sessions_user_id 是**搬移**（UPDATE user_id）。
// 搬完后源账号视角下这些对话永久消失（它们已属于目标 uid）。
// 国内版与国际版是两套互不通用的网关，用户经常是「带历史去国际版看看，之后还要切回国内」
// → 搬移语义不可接受。
//
// 复制语义：给目标 uid 插一份**新 id** 的副本，源行一行不动 → 切回国内照常可见。
// 代价：会话条数翻倍（可按需只复制选中的 id）。
// 参考：changexbc/workbuddy-switch 的「会话复制：以新 id 复制，源账号数据不受影响」。
//
// ⚠️ 为什么不能简单 UPDATE 回去：两次搬移后，国际版原生会话也会被搬到国内，
// 归属彻底混淆、无法再区分「原本属于谁」。复制不产生这个问题。
// ---------------------------------------------------------------------------

/// 会话正文缓存目录（每个会话一个 `<session_id>.json`，与 sessions.id 同名）。
pub fn conversations_dir() -> PathBuf {
    workbuddy_home().join("space-history").join("conversations")
}

/// 取 sessions 表的全部列名（用于动态构造 INSERT ... SELECT，避免官方加列后失效）。
/// 判断某账号属于国内版还是国际版（读 vault 快照里的 `auth.domain`）。
///
/// 依据登录态自身：国内登录域 `workbuddy.cn`、国际 `workbuddy.ai` / `codebuddy.ai`。
/// 快照缺失或字段为空时按国内处理（历史行为，最保守）。
pub fn account_region(vault: &Path, key: &str) -> &'static str {
    let f = vault.join(key).join("snapshot").join("auth.info");
    let Ok(txt) = std::fs::read_to_string(&f) else {
        return "cn";
    };
    let Ok(d) = serde_json::from_str::<serde_json::Value>(&txt) else {
        return "cn";
    };
    let domain = d
        .get("auth")
        .and_then(|a| a.get("domain"))
        .and_then(|v| v.as_str())
        .unwrap_or("");
    wb_api::region_of_domain(domain)
}

fn sessions_columns(conn: &Connection) -> Result<Vec<String>, String> {
    let mut stmt = conn
        .prepare("PRAGMA table_info(sessions)")
        .map_err(|e| format!("读取 sessions 表结构失败: {e}"))?;
    let cols: Vec<String> = stmt
        .query_map([], |r| r.get::<_, String>(1))
        .map_err(|e| format!("解析 sessions 列失败: {e}"))?
        .filter_map(|r| r.ok())
        .collect();
    if cols.is_empty() {
        return Err("sessions 表不存在或无列".into());
    }
    Ok(cols)
}

/// 把 `from_uid` 名下的会话**复制**给 `to_uid`，源账号数据不改写。
///
/// 返回 `(复制的会话行数, 复制的正文缓存文件数)`。
/// 与 `migrate_sessions_user_id` 的语义区别：那个是 UPDATE（把会话搬走），
/// 这个是 INSERT 新行（给目标账号留一份副本，源账号原封不动）。
pub fn copy_sessions_to_user_id(from_uid: &str, to_uid: &str) -> Result<(i64, i64), String> {
    let Some(db) = workbuddy_db_path() else {
        return Ok((0, 0));
    };
    copy_sessions_in_db(&db, from_uid, to_uid)
}

/// 复制会话的核心实现（db 路径可注入 → 单元测试能用临时库，绝不碰真实数据）。
///
/// 返回 `(复制的会话行数, 同步复制的正文缓存文件数)`。
pub fn copy_sessions_in_db(db: &Path, from_uid: &str, to_uid: &str) -> Result<(i64, i64), String> {
    if from_uid == to_uid {
        return Ok((0, 0));
    }
    if !db.exists() {
        return Ok((0, 0));
    }

    // 动库前先备份（复制虽然不改源行，但仍是写操作；留后悔药）
    let ts = chrono_now();
    let backup = db.with_extension(format!("copy-backup.{}.{}", from_uid, ts));
    std::fs::copy(db, &backup).map_err(|e| format!("备份 workbuddy.db 失败: {e}"))?;

    let conn = Connection::open(db).map_err(|e| format!("打开 workbuddy.db 失败: {e}"))?;
    let _ = conn.execute("PRAGMA busy_timeout=8000", []);

    // 源账号的会话 id 列表
    let mut stmt = conn
        .prepare("SELECT id FROM sessions WHERE user_id = ?1")
        .map_err(|e| format!("查询源会话失败: {e}"))?;
    let old_ids: Vec<String> = stmt
        .query_map([from_uid], |r| r.get::<_, String>(0))
        .map_err(|e| format!("读取源会话 id 失败: {e}"))?
        .filter_map(|r| r.ok())
        .collect();
    drop(stmt);

    if old_ids.is_empty() {
        return Ok((0, 0));
    }

    // 动态列：除 id / user_id 外原样复制
    let all_cols = sessions_columns(&conn)?;
    let copy_cols: Vec<String> = all_cols
        .into_iter()
        .filter(|c| c != "id" && c != "user_id")
        .collect();
    let col_list = copy_cols.join(", ");
    let sql = format!(
        "INSERT INTO sessions (id, user_id, {col_list}) \
         SELECT ?1, ?2, {col_list} FROM sessions WHERE id = ?3"
    );

    let conv_dir = conversations_dir();
    let mut rows_copied: i64 = 0;
    let mut files_copied: i64 = 0;

    for old_id in &old_ids {
        let new_id = uuid::Uuid::new_v4().to_string();
        let n = conn
            .execute(&sql, rusqlite::params![new_id, to_uid, old_id])
            .map_err(|e| format!("复制会话 {old_id} 失败: {e}"))?;
        if n > 0 {
            rows_copied += 1;
            // 正文缓存也要复制一份改名，否则新会话打开是空的（云端有则无妨，本地缓存丢了会慢）
            let src = conv_dir.join(format!("{old_id}.json"));
            let dst = conv_dir.join(format!("{new_id}.json"));
            if src.exists() && std::fs::copy(&src, &dst).is_ok() {
                files_copied += 1;
            }
        }
    }

    Ok((rows_copied, files_copied))
}

/// 迁移渲染层「会话置顶」状态（修复 v0.5.1 用户反馈：切账号后置顶会话不再置顶）。
///
/// 背景：WorkBuddy 的会话置顶（置顶/Pinned）状态**不**存在 workbuddy.db（sessions 表没有
/// pin 列），而是存在渲染层 Electron localStorage（leveldb），路径：
///   `~/.workbuddy/app/session/Local Storage/leveldb`
/// 键名形如 `wb:conversation-list:expanded-state:u:<uid>`，值 JSON 含 `{"pinned":true,...}`，
/// 且 `<uid>` 与 `sessions.user_id` 同 ID 空间。
///
/// 切换账号时 `migrate_sessions_user_id` 只改写了 workbuddy.db 的 user_id，没动这个
/// localStorage → 置顶映射仍挂在旧 `u:<from_uid>` 键下，新登录读 `u:<to_uid>`（空）→ 置顶丢失。
///
/// 本函数精确匹配两类渲染层键并 re-key 到 to_uid：
/// - `workbuddy-pinned-conversations:<uid>`（置顶会话列表，键以 `:<uid>` 结尾）
/// - `wb:conversation-list:expanded-state:u:<uid>`（面板展开状态，键以 `:u:<uid>` 结尾）
///
///  注意：v0.5.2 曾只用 `:u:<uid>` 后缀，导致**只迁了 expanded-state、漏迁真正的置顶列表**；
///
///  这里用两个精确前缀分别匹配，确保切账号后置顶会话真正随之迁移。
///
///  必须在 WorkBuddy 已退出（leveldb 锁释放）后调用（switch_account 开头已 quit_workbuddy）。
///
/// ⚠️ 设计为 best-effort：任何错误返回 Err(String) 作为【警告】，由调用方决定是否中止切换
///    （默认不中止——置顶丢失只是体验问题，不应阻断账号切换）。
/// 渲染层 leveldb 的字符串键包装类型。
///
/// leveldb 0.8.6 依赖 db-key 0.0.5，其 `Key` trait **只**为 `i32` 实现，
/// 不为 `&[u8]` / `Vec<u8>` / `String` 实现；因此不能用 `Database<&[u8]>` 当键类型，
/// 必须自己定义拥有 `Vec<u8>` 的新类型并为它实现 `db_key::Key`
/// （`from_u8` 拷贝字节入库、`as_slice` 把内部字节借给闭包读出）。
#[derive(Clone)]
struct BytesKey(Vec<u8>);

impl BytesKey {
    /// 取内部字节切片（inherent 方法，便于在遍历时读取键内容）
    fn as_bytes(&self) -> &[u8] {
        &self.0
    }
}

impl Key for BytesKey {
    fn from_u8(key: &[u8]) -> Self {
        BytesKey(key.to_vec())
    }
    fn as_slice<T, F: Fn(&[u8]) -> T>(&self, f: F) -> T {
        f(&self.0)
    }
}

/// 诊断日志：写入 %TEMP%/wb_pin_migrate.log，定位置顶迁移失败根因
fn pin_log(msg: &str) {
    let ts = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    if let Ok(mut f) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(std::env::temp_dir().join("wb_pin_migrate.log"))
    {
        let _ = std::io::Write::write_all(&mut f, format!("[{ts}] {msg}\n").as_bytes());
    }
}

pub fn migrate_renderer_pin_state(from_uid: &str, to_uid: &str) -> Result<(), String> {
    // v0.7.19：整个迁移再包一层 catch_unwind。
    //
    // 这个函数的设计语义是 best-effort ——「置顶丢失只是体验问题，失败仅记录警告，
    // 不阻断账号切换」。但 leveldb 0.8.6 在打开、迭代、put、以及错误格式化多处都
    // 可能 panic（错误体含非 UTF-8 字节即触发）。不兜住的话，一个本应只影响
    // 「置顶是否迁移」的次要问题，会直接把整个切换流程终止掉。
    match std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        migrate_renderer_pin_state_inner(from_uid, to_uid)
    })) {
        Ok(r) => r,
        Err(e) => {
            let msg = if let Some(s) = (*e).downcast_ref::<&str>() {
                (*s).to_string()
            } else if let Some(s) = (*e).downcast_ref::<String>() {
                s.clone()
            } else {
                "未知 panic（payload 不是字符串）".to_string()
            };
            pin_log(&format!("panic 已拦截: {msg}"));
            Err(format!("渲染层置顶迁移内部异常（已拦截，不影响切换）: {msg}"))
        }
    }
}

fn migrate_renderer_pin_state_inner(from_uid: &str, to_uid: &str) -> Result<(), String> {
    pin_log(&format!("=== migrate start from={from_uid} to={to_uid}"));
    // 兼容两种 uid 格式：当前版 account.uid=完整UUID；旧版可能仅用前8位短id
    let from_short = &from_uid[..from_uid.len().min(8)];
    let to_short = &to_uid[..to_uid.len().min(8)];
    let pairs: Vec<(String, String)> = vec![
        (
            format!("workbuddy-pinned-conversations:{from_uid}"),
            format!("workbuddy-pinned-conversations:{to_uid}"),
        ),
        (
            format!("workbuddy-pinned-conversations:{from_short}"),
            format!("workbuddy-pinned-conversations:{to_short}"),
        ),
        (
            format!("wb:conversation-list:expanded-state:u:{from_uid}"),
            format!("wb:conversation-list:expanded-state:u:{to_uid}"),
        ),
        (
            format!("wb:conversation-list:expanded-state:u:{from_short}"),
            format!("wb:conversation-list:expanded-state:u:{to_short}"),
        ),
    ];

    let mut dir = workbuddy_home();
    dir.push("app");
    dir.push("session");
    dir.push("Local Storage");
    dir.push("leveldb");
    if !dir.exists() {
        pin_log("dir missing, skip (Ok)");
        return Ok(());
    }

    let db: Database<BytesKey> = match open_leveldb_with_retry(&dir) {
        Ok(d) => {
            pin_log("db open OK");
            d
        }
        Err(e) => {
            pin_log(&format!("db open FAIL: {e}"));
            return Err(format!("渲染层 leveldb 打开失败: {e}"));
        }
    };

    let read_opts = ReadOptions::new();
    let iter = db.iter(read_opts);
    iter.start();
    let mut total: usize = 0;
    let mut to_rename: Vec<(Vec<u8>, Vec<u8>)> = Vec::new();
    let mut dumped: usize = 0;
    for (key, val) in iter {
        total += 1;
        let kbytes = key.as_bytes().to_vec();
        let vbytes = val.to_vec();
        if let Ok(kstr) = std::str::from_utf8(&kbytes) {
            // 诊断：导出可能与置顶/会话相关的键与取值，便于定位真实键名与 uid 格式
            if dumped < 60
                && (kstr.contains("pinned")
                    || kstr.contains("conversation")
                    || kstr.contains("expanded")
                    || kstr.contains("uid")
                    || kstr.contains("user")
                    || kstr.contains("account")
                    || kstr.contains("session"))
            {
                pin_log(&format!(
                    "KEY[{dumped}] {kstr} => {:.240}",
                    String::from_utf8_lossy(&vbytes)
                ));
                dumped += 1;
            }
            for (from_pat, to_pat) in &pairs {
                if let Some(base) = kstr.strip_suffix(from_pat) {
                    let nk = format!("{base}{to_pat}");
                    to_rename.push((nk.clone().into_bytes(), vbytes.clone()));
                    pin_log(&format!("MATCH via from_pat={from_pat} -> new={nk}"));
                    break;
                }
            }
        }
    }
    pin_log(&format!(
        "iter done total_keys={total} candidates={}",
        to_rename.len()
    ));
    if to_rename.is_empty() {
        pin_log("no candidates -> no-op OK");
        return Ok(());
    }

    let mut done: usize = 0;
    for (new_key, val) in &to_rename {
        // 合并语义：先读目标键已有值，把源置顶去重追加，避免覆盖目标账号原本的置顶
        let merged: Vec<u8> = match db.get(ReadOptions::new(), BytesKey(new_key.clone())) {
            Ok(Some(existing)) => merge_pinned_json(val, &existing),
            _ => val.clone(),
        };
        // 反推源（旧）键：写成功后才删除，避免写入失败丢源数据
        let mut old: Option<Vec<u8>> = None;
        if let Ok(nstr) = std::str::from_utf8(new_key) {
            for (from_pat, to_pat) in &pairs {
                if let Some(base) = nstr.strip_suffix(to_pat) {
                    old = Some(format!("{base}{from_pat}").into_bytes());
                    break;
                }
            }
        }
        if let Some(old) = old {
            // put 带重试：应对 leveldb 偶发 IO/锁错误（强杀 WB 后库状态可能瞬时不一致）
            let mut put_ok = false;
            let mut last_err = String::new();
            for attempt in 0..6 {
                match db.put(WriteOptions::new(), BytesKey(new_key.clone()), &merged) {
                    Ok(_) => {
                        put_ok = true;
                        break;
                    }
                    Err(e) => {
                        // 同 open_leveldb_with_retry：错误格式化本身可能 panic，必须走安全路径
                        last_err = leveldb_err_str(&e);
                        pin_log(&format!("put attempt {attempt} FAIL: {last_err}"));
                        std::thread::sleep(std::time::Duration::from_millis(400));
                    }
                }
            }
            if put_ok {
                let d = WriteOptions::new();
                let _ = db.delete(d, BytesKey(old));
                done += 1;
                pin_log(&format!("renamed OK new_len={}", merged.len()));
            } else {
                pin_log(&format!("put ALL FAIL: {last_err} (源键保留，可下次重试)"));
            }
        }
    }
    pin_log(&format!("done={done}"));
    if done == 0 {
        return Err("渲染层置顶键已找到但写入失败（leveldb 可能无法写入）".into());
    }
    Ok(())
}

/// 合并两个置顶列表（PinnedItem[] JSON）：目标原有项在前，源新增项按 `id` 去重追加在后。
/// 任一解析失败则回退为 `dst`（尽量不丢数据）。用于切换账号时把源账号置顶并入目标账号，
/// 同时保留目标账号原本的置顶，避免"覆盖即丢失"。
fn merge_pinned_json(src: &[u8], dst: &[u8]) -> Vec<u8> {
    let parse_arr = |b: &[u8]| -> Vec<serde_json::Value> {
        match serde_json::from_slice::<serde_json::Value>(b) {
            Ok(serde_json::Value::Array(a)) => a,
            _ => Vec::new(),
        }
    };
    let mut dst_arr = parse_arr(dst);
    let src_arr = parse_arr(src);
    let mut seen: std::collections::HashSet<String> = dst_arr
        .iter()
        .filter_map(|v| v.get("id").and_then(|x| x.as_str()).map(|s| s.to_string()))
        .collect();
    for item in src_arr {
        let id = item.get("id").and_then(|x| x.as_str()).unwrap_or("").to_string();
        if !id.is_empty() && !seen.contains(&id) {
            dst_arr.push(item);
            seen.insert(id);
        }
    }
    serde_json::to_vec(&dst_arr).unwrap_or_else(|_| dst.to_vec())
}

/// ⚠️ leveldb 0.8.6 的错误格式化本身会 panic，绝不可直接 `e.to_string()` / `{e}`。
///
/// 该版本 `src/database/error.rs:29` 在 `Display` 实现里用
/// `str::from_utf8(..).unwrap()` 拼接错误详情。而 Chromium 的 Local Storage
/// 键值天然是二进制（UTF-16 等），只要错误体里带一个非 UTF-8 字节，
/// 格式化错误这一步就会抛 `Utf8Error { valid_up_to: 73, error_len: Some(1) }`。
///
/// 后果极隐蔽：本来只是「库被 WorkBuddy 锁住 / 数据损坏」这种**可重试的普通错误**，
/// 却在打印它的一刻把整个进程 abort 掉（release 曾配 panic=abort），
/// 用户看到的是「切换成功了但 Hub 没了」，而崩溃偏移指向 abort 实现，
/// 与真正的出错点完全无关。此前的重试循环也因此从未真正生效 —— 第一次 Err 就炸了。
///
/// 拿不到错误详情，永远好过崩掉进程。
fn leveldb_err_str<E: std::fmt::Display>(e: &E) -> String {
    match std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| e.to_string())) {
        Ok(s) => s,
        Err(_) => "leveldb 错误（详情无法解码：内部含非 UTF-8 字节）".to_string(),
    }
}

/// 带重试地打开渲染层 leveldb（应对 WorkBuddy 刚退出、文件锁释放的极小时间窗）。
fn open_leveldb_with_retry(dir: &Path) -> Result<Database<BytesKey>, String> {
    let mut last_err = String::new();
    for _ in 0..15 {
        let mut opts = Options::new();
        opts.create_if_missing = false;
        match Database::open(dir, opts) {
            Ok(db) => return Ok(db),
            Err(e) => {
                // 必须走 leveldb_err_str：直接 to_string() 会在错误含非 UTF-8 字节时 panic
                last_err = leveldb_err_str(&e);
                std::thread::sleep(std::time::Duration::from_millis(200));
            }
        }
    }
    Err(format!("打开渲染层 localStorage 失败（已重试）: {last_err}"))
}

/// 把当前登录态切换为快照 auth（目标账号）。
///
/// ⚠️ 关键约束（修复「切换后还是原账号 / 昵称被覆盖」）：
///   登录态文件里的 **uid 必须与 accessToken.sub 完全一致**（WorkBuddy 以 token.sub 认人）。
///   因此本函数【绝不改写 uid】，只把 account/accounts/allAccounts 指向目标账号【真实 uid】，
///   并保留 allAccounts 中其他账号的【真实 uid + 真实昵称】条目（合并而非覆盖），
///   使两个账号在登录态里都真实存在、可互相切回，且昵称不被污染。
/// 清理 auth 目录旁的客户端状态别名文件（v0.7.17）。
///
/// 官方 5.11~5.12 在 `<auth>.info` 同目录额外写这些文件，它们是**按会话/身份**生成的：
///   · `<auth>.info.<hash>.observation.json` —— 观测台账（sessionId / identity / active）
///   · `<auth>.info.logout-origin.json`      —— 上一次登出的归因（reason / trigger / marker）
///   · `<auth>.info.logged-out`              —— 显式退出标记（存在即优先于 auth 内容）
/// 切换账号后身份已变，这些残留会被客户端当成「当前会话被替换」的证据：
/// 轻则弹「登录已过期」并清空本地登录态，重则调 `/v2/auth/logout` 用**旧账号的 RT**
/// 吊销它的服务端会话（实测把另一个号直接打成 invalid_grant: refresh token revoked）。
///
/// 因此写回 auth.info 之后、启动客户端之前必须清干净，让客户端从零重建。
/// 返回删除的文件数（诊断用）。
fn clean_auth_sidecars(dir: Option<&Path>, _uid: &str) -> usize {
    let Some(dir) = dir else { return 0 };
    let Ok(rd) = std::fs::read_dir(dir) else { return 0 };
    let mut removed = 0usize;
    for e in rd.flatten() {
        let Some(name) = e.file_name().to_str().map(|s| s.to_string()) else { continue };
        let is_auth_family = name.starts_with("workbuddy-desktop.info")
            || name.starts_with("Tencent-Cloud.coding-copilot.info");
        if !is_auth_family { continue; }
        // 注意：.logout-origin.json 的写入是 tmp + rename，也可能留下 `<名>.<pid>.tmp`
        let stale = name.contains(".observation.json")
            || name.contains(".logout-origin.json")
            || name.ends_with(".logged-out")
            || name.ends_with(".tmp");
        if stale && std::fs::remove_file(e.path()).is_ok() {
            removed += 1;
        }
    }
    removed
}

/// v0.7.22：扫描 vault 全部账号快照，汇总登记表条目（allAccounts 条目 + 各快照的
/// account 段兜底），按 uid 去重、保留字段最多的版本。用于切换写回时止血 allAccounts
/// 收缩（官方强制登出会把登记表砍到只剩当前号，见 switch_auth_to 内注释）。
fn collect_vault_accounts(vault: &Path) -> Vec<serde_json::Value> {
    let mut best: std::collections::HashMap<String, serde_json::Value> = std::collections::HashMap::new();
    let consider = |acc: &serde_json::Value, best: &mut std::collections::HashMap<String, serde_json::Value>| {
        if let Some(u) = acc.get("uid").and_then(|x| x.as_str()) {
            if u.is_empty() { return; }
            let n = acc.as_object().map(|o| o.len()).unwrap_or(0);
            let better = match best.get(u) {
                None => true,
                Some(cur) => n > cur.as_object().map(|o| o.len()).unwrap_or(0),
            };
            if better {
                best.insert(u.to_string(), acc.clone());
            }
        }
    };
    if let Ok(rd) = std::fs::read_dir(vault) {
        for e in rd.flatten() {
            let f = e.path().join("snapshot").join("auth.info");
            let Ok(s) = std::fs::read_to_string(&f) else { continue };
            let Ok(v) = serde_json::from_str::<serde_json::Value>(&s) else { continue };
            if let Some(arr) = v.get("allAccounts").and_then(|x| x.as_array()) {
                for a in arr {
                    consider(a, &mut best);
                }
            }
            if let Some(a) = v.get("account") {
                if a.is_object() {
                    consider(a, &mut best);
                }
            }
        }
    }
    best.into_values().collect()
}

fn switch_auth_to(vault: &Path, src_auth: &Path, uid: &str) -> Result<(), String> {
    let src_s = std::fs::read_to_string(src_auth).map_err(|e| format!("读取目标登录态失败: {e}"))?;
    let target: serde_json::Value =
        serde_json::from_str(&src_s).map_err(|e| format!("目标登录态 JSON 解析失败: {e}"))?;

    // v0.7.28（对标 workbuddy-shift 0.10.4「原样写回」）：切换路径**不再解密/重封 auth**。
    // auth 信封（$wbEncrypted）逐字节来自目标快照，避免任何重封装差异触发服务端
    // token 重用检测（12153）。仅做结构校验：accessToken 必须是非空字符串或信封对象。
    let tok = target.get("auth").and_then(|a| a.get("accessToken"));
    let tok_sealed = tok.map(|t| t.is_object() && t.get("$wbEncrypted").is_some()).unwrap_or(false);
    let tok_plain_ok = tok.and_then(|t| t.as_str()).map(|t| !t.is_empty()).unwrap_or(false);
    if !tok_sealed && !tok_plain_ok {
        return Err("目标账号没有保存过登录态 token（accessToken），无法切换。请先在官方客户端登录该账号，再在 Hub 点「保存当前登录态」".into());
    }

    // 目标账号真实身份（快照里的 account 条目，uid 保持真实值，不改写）
    let acc_entry = target.get("account")
        .cloned()
        .unwrap_or_else(|| json!({ "uid": uid }));

    // 目标账号真实 uid（来自快照，不修正、不聚合）
    let target_uid = target.get("account").and_then(|a| a.get("uid")).and_then(|u| u.as_str())
        .unwrap_or(uid).to_string();

    // 目标账号在快照 allAccounts 中的完整条目（带真实昵称等）
    let target_entry = target.get("allAccounts").and_then(|a| a.as_array())
        .and_then(|arr| arr.iter().find(|x| x.get("uid").and_then(|u| u.as_str()) == Some(target_uid.as_str())))
        .cloned()
        .unwrap_or_else(|| acc_entry.clone());

    // 读取【当前登录态】里已经登记过的所有账号条目（保留其他账号的真实 uid + 昵称）
    let mut all: Vec<serde_json::Value> = Vec::new();
    if let Some(af) = auth_file() {
        if let Ok(cur_s) = std::fs::read_to_string(&af) {
            if let Ok(cur_v) = serde_json::from_str::<serde_json::Value>(&cur_s) {
                if let Some(cur_arr) = cur_v.get("allAccounts").and_then(|x| x.as_array()) {
                    all = cur_arr.clone();
                }
            }
        }
    }
    // 合并：按真实 uid 去重，目标账号用快照里的最新真实条目覆盖，其余账号原样保留
    all.retain(|x| x.get("uid").and_then(|u| u.as_str()) != Some(target_uid.as_str()));
    all.push(target_entry.clone());

    // ===== v0.7.22：登记表收缩止血（实测事故：10 账号被官方收缩到 2 个）=====
    // 官方客户端在强制登出（401 → auth-loss-observer）等场景会把 allAccounts 砍到只剩
    // 当前号；Hub 写回时若只以这份被污染的实况为底（上方 `all`），收缩会随每次切换
    // 持续传播且不可恢复。因此并入 vault 各账号快照里的登记表条目：按 uid 并集、
    // **只增不删**（缺的补回；已有的保留实况版本，避免覆盖更新的 lastLogin 等字段）。
    {
        let have: std::collections::HashSet<String> = all.iter()
            .filter_map(|x| x.get("uid").and_then(|u| u.as_str()).map(|s| s.to_string()))
            .collect();
        let mut restored = 0usize;
        for va in collect_vault_accounts(vault) {
            let vu = va.get("uid").and_then(|u| u.as_str()).unwrap_or("").to_string();
            if !vu.is_empty() && !have.contains(&vu) {
                all.push(va);
                restored += 1;
            }
        }
        if restored > 0 {
            eprintln!("[account-hub] allAccounts 收缩止血：从 vault 补回 {restored} 个缺失账号条目");
        }
    }

    // 构造写回的登录态：以目标快照为骨架（含目标真实 token），仅 allAccounts 合并了其他账号
    let mut out = target.clone();
    out["allAccounts"] = Value::Array(all);
    out["account"] = acc_entry.clone();
    // accounts 数组：放目标账号真实条目（单元素；WorkBuddy 多账号切换实际看 allAccounts）
    out["accounts"] = Value::Array(vec![target_entry.clone()]);

    // v0.7.28（workbuddy-shift 0.10.2 实测）：客户端按 accounts[] 里 lastLogin=true 的条目
    // 选当前账号；旧账号保留 true 时即使写对位置也会停在旧号。目标以外条目统一归一为 false。
    {
        if let Some(acc) = out.get_mut("account").and_then(|v| v.as_object_mut()) {
            acc.insert("lastLogin".into(), json!(true));
        }
        if let Some(arr) = out.get_mut("allAccounts").and_then(|v| v.as_array_mut()) {
            for a in arr.iter_mut() {
                let is_target = a.get("uid").and_then(|u| u.as_str()) == Some(target_uid.as_str());
                if let Some(o) = a.as_object_mut() {
                    o.insert("lastLogin".into(), json!(is_target));
                }
            }
        }
        if let Some(arr) = out.get_mut("accounts").and_then(|v| v.as_array_mut()) {
            for a in arr.iter_mut() {
                if let Some(o) = a.as_object_mut() {
                    o.insert("lastLogin".into(), json!(true));
                }
            }
        }
    }
    // v0.7.28（workbuddy-hub 0.1.35 / 客户端 5.13.2）：displayName 必须是 string|null，
    // 缺失或其它类型会触发 10000 SchemaError。补全为 nickname（字符串）或 null。
    {
        fn fix_display_name(v: &mut Value) {
            if let Some(o) = v.as_object_mut() {
                let ok = matches!(o.get("displayName"), Some(Value::String(_)) | Some(Value::Null));
                if !ok {
                    let nn = o.get("nickname").and_then(|n| n.as_str()).map(|s| s.to_string());
                    o.insert("displayName".into(), match nn { Some(s) => json!(s), None => Value::Null });
                }
            }
        }
        if let Some(a) = out.get_mut("account") { fix_display_name(a); }
        for key in ["allAccounts", "accounts"] {
            if let Some(arr) = out.get_mut(key).and_then(|v| v.as_array_mut()) {
                for a in arr.iter_mut() { fix_display_name(a); }
            }
        }
    }

    // v0.7.17：把 auth.lastRefreshTime 对齐到当前时刻。
    // 客户端启动后按它算 refresh 冷却；若快照里是"几天前"的时间，客户端会在启动 1 秒内
    // 抢着 refresh——一旦该账号 RT 已被轮换/吊销，这次 401 会立刻触发强制登出。
    // 对齐后客户端会先用现有 AT 正常工作，把 refresh 推迟到冷却结束（AT 剩余有效期通常足够）。
    if let Some(a) = out.get_mut("auth").and_then(|v| v.as_object_mut()) {
        a.insert("lastRefreshTime".to_string(), json!(now_ms() as i64));
    }

    // 写回当前登录态文件（uid 保持真实，token 为目标真实 token）
    let Some(af) = auth_file() else {
        return Err("未找到当前登录态文件".into());
    };

    // v0.7.28：按目标快照与实况文件的形态组合决定处理：
    //  - 两端都是信封（5.13.x 常态）→ **原样写回**，auth 逐字节不动，零解密零重封
    //  - 明文快照 → 加密落盘 → 重封
    //  - 信封快照 → 明文环境 → 解出明文再写
    let live_sealed = std::fs::read_to_string(&af)
        .ok()
        .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
        .and_then(|v| v.get("auth").and_then(|a| a.get("accessToken")).cloned())
        .map(|t| t.is_object() && t.get("$wbEncrypted").is_some())
        .unwrap_or(false);

    if tok_sealed && !live_sealed {
        wb_api::decrypt_envelope_fields(&mut out);
    } else if !tok_sealed && live_sealed {
        if !wb_api::at_rest_seal_ready() {
            return Err(
                "当前登录态是加密落盘格式（$wbEncrypted），但 Hub 取不到可用的本机 at-rest 密钥。\
                 写回明文会导致客户端读不出登录态，已中止切换（未改动任何登录数据）。\
                 请先运行 scripts/extract-mac-at-rest-key.mjs 重新提取密钥后重试"
                    .into(),
            );
        }
        let (_sealed_count, errs) = wb_api::seal_sensitive_fields(&mut out);
        if !errs.is_empty() {
            return Err(format!(
                "写回前重新加密敏感字段失败，已中止切换（不写明文、未改动登录态）: {}",
                errs.join("; ")
            ));
        }
    }

    let s = serde_json::to_string_pretty(&out).map_err(|e| format!("序列化失败: {e}"))?;
    write_atomic(&af, &s).map_err(|e| format!("写入登录态失败: {e}"))?;

    // v0.7.24：写后回读校验（开源同类工具共同结论：客户端升级/路径迁移会让
    // 「写对文件」静默失效——写了客户端根本不读的路径，切换"报成功但没生效"）。
    // 回读刚写入的文件确认目标 uid 真实落盘；信封字段不解密，只比对 account.uid。
    {
        let ok = std::fs::read_to_string(&af)
            .ok()
            .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
            .and_then(|v| v.get("account").and_then(|a| a.get("uid")).cloned())
            .and_then(|u| u.as_str().map(|s| s.to_string()))
            .map(|u| u == target_uid)
            .unwrap_or(false);
        if !ok {
            return Err(format!(
                "写后回读校验失败：{af:?} 中 account.uid 与目标 {target_uid} 不一致，\
                 登录态可能被并发写入覆盖，已中止（可重试）"
            ));
        }
    }
    Ok(())
}

/// 原子写：同目录临时文件 + rename，避免客户端在写入中途读到半个 JSON
/// （切换过程中客户端可能正好在启动/续签，半截文件会让它判定登录态损坏）。
fn write_atomic(path: &std::path::Path, content: &str) -> std::io::Result<()> {
    let dir = path.parent().unwrap_or_else(|| std::path::Path::new("."));
    let ts = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let tmp = dir.join(format!(
        "{}.hub-tmp.{}.{}",
        path.file_name().and_then(|n| n.to_str()).unwrap_or("auth"),
        std::process::id(),
        ts
    ));
    std::fs::write(&tmp, content)?;
    // Windows 上 rename 到已存在目标会失败，需先移除（失败可忽略，下一步 rename 会暴露真因）
    #[cfg(target_os = "windows")]
    let _ = std::fs::remove_file(path);
    match std::fs::rename(&tmp, path) {
        Ok(()) => Ok(()),
        Err(e) => {
            let _ = std::fs::remove_file(&tmp);
            Err(e)
        }
    }
}

/// Linux 登录态自动续期（Linux 适配）。
///
/// 背景：Linux 版 WorkBuddy 客户端**不回写登录态文件**——主认证走 session cookies，
/// `workbuddy-desktop.info` 是首次登录的一次性产物。mac/win 上「客户端续签即重写文件」
/// 的假设在这里不成立：文件里的 accessToken 会随时间过期，而官方接口一律 401
/// （实测：文件 mtime 停在首次登录日，JWT 已过期数十天，客户端却正常运行）。
///
/// 策略：检测到 AT 过期且文件带 refreshToken 时，调官方刷新端点换新 token 并**原子写回**；
/// 写回前先把旧文件备份进 vault history（复用既有布局与 MAX_BACKUPS 清理）。
/// RT 轮换语义见 wb_api::refresh_tokens：成功即旧 RT 作废、新 RT 只在响应里 —— 必须立即落盘。
///
/// 仅限明文落盘形态（Linux 实测均为明文）；$wbEncrypted 信封形态不处理，交回客户端体系。
/// 仅 Linux 调用：mac/win 客户端自己维护该文件，Hub 抢写会跟客户端打架。
pub fn renew_current_auth_file() -> Value {
    let Some(af) = wb_api::active_auth_file() else {
        return json!({ "ok": false, "state": "no-auth-file", "message": "未找到登录态文件" });
    };
    let Ok(s) = std::fs::read_to_string(&af) else {
        return json!({ "ok": false, "state": "read-failed", "message": "登录态文件不可读" });
    };
    let Ok(mut doc) = serde_json::from_str::<serde_json::Value>(&s) else {
        return json!({ "ok": false, "state": "parse-failed", "message": "登录态文件不是合法 JSON" });
    };

    // 密封形态（5.11+ Linux 客户端实测为 $wbEncrypted v1 信封）：走 mac 同款 at-rest 机器
    // 解密 → 明文续期 → 重新密封写回。密钥来源见 tests/../extract 说明：
    // ELECTRON_RUN_AS_NODE 跑官方客户端二进制，loggerGet() 取 atRestSecretKey 落
    // ~/.workbuddy-account-hub/at-rest-key（非 Windows 分支的 key 文件约定）。
    let sealed = doc.get("auth").and_then(|a| a.get("accessToken"))
        .map(|t| t.is_object() && t.get("$wbEncrypted").is_some())
        .unwrap_or(false);
    if sealed {
        if !wb_api::at_rest_seal_ready() {
            return json!({ "ok": false, "state": "key-missing",
                "message": "登录态是 $wbEncrypted 信封格式但缺少 at-rest 密钥：用 ELECTRON_RUN_AS_NODE=1 跑官方客户端二进制，从 loggerGet() 取 atRestSecretKey 写入 ~/.workbuddy-account-hub/at-rest-key（chmod 600）后重试" });
        }
        if !wb_api::decrypt_envelope_fields(&mut doc) {
            return json!({ "ok": false, "state": "decrypt-failed",
                "message": "信封解密失败（密钥与文件 keyId 不匹配或 AAD 校验失败）：确认密钥来自当前客户端 loggerGet()" });
        }
        // 解密成功 → 继续走明文路径；写回前重新 seal
    }

    // AT 还有效 → 直通返回（本函数在每次拉数据前都会被调，必须零网络开销）
    let now_ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    let expired = doc.get("auth").and_then(|a| a.get("accessToken"))
        .and_then(|t| t.as_str())
        .and_then(wb_api::jwt_payload)
        .and_then(|pl| pl.get("exp").and_then(|x| x.as_u64()))
        .map(|exp| exp.saturating_mul(1000) <= now_ms)
        .unwrap_or(false);
    if !expired {
        return json!({ "ok": true, "state": "valid", "sealed": sealed });
    }

    let Some(rt) = doc.get("auth").and_then(|a| a.get("refreshToken"))
        .and_then(|t| t.as_str()).map(|x| x.to_string())
        .filter(|x| !x.trim().is_empty())
    else {
        return json!({ "ok": false, "state": "relogin-required",
            "message": "accessToken 已过期且登录态文件里没有 refreshToken：请在 WorkBuddy 客户端退出账号后重新登录，再回到中枢点「刷新全部」" });
    };
    let domain = doc.get("auth").and_then(|a| a.get("domain"))
        .and_then(|x| x.as_str()).unwrap_or("www.workbuddy.cn").to_string();

    let backup_ts = chrono_now();
    match wb_api::refresh_tokens(&rt, &domain) {
        Ok(data) => {
            let new_at = data.get("accessToken").and_then(|t| t.as_str()).unwrap_or("").to_string();
            if new_at.is_empty() {
                return json!({ "ok": false, "state": "relogin-required",
                    "message": "刷新响应缺少 accessToken：请在 WorkBuddy 客户端重新登录" });
            }
            // 备份旧文件（复用 vault history 布局 + MAX_BACKUPS 清理）
            let key = current_account_key().unwrap_or_else(|| "unknown".into());
            let hist = vault_dir().join(&key).join("history").join(&backup_ts);
            if std::fs::create_dir_all(&hist).is_ok() {
                let _ = std::fs::write(hist.join("auth.info"), &s);
                cleanup_history(&vault_dir(), &key);
            }
            // 换入新 token。RT 轮换语义：成功即旧 RT 作废；若响应未带新 RT，保留旧值并如实标注
            doc["auth"]["accessToken"] = json!(new_at);
            let rt_renewed = data.get("refreshToken")
                .and_then(|t| t.as_str()).map(|t| !t.is_empty()).unwrap_or(false);
            if rt_renewed {
                doc["auth"]["refreshToken"] = data.get("refreshToken").cloned().unwrap_or(Value::Null);
            }
            // 密封来源：写回前按 mac 同款流程重新封装敏感字段（明文来源保持明文）
            if sealed {
                let (n, fields) = wb_api::seal_sensitive_fields(&mut doc);
                if n == 0 {
                    return json!({ "ok": false, "state": "seal-failed",
                        "message": format!("重新封装失败（字段: {:?}）——未写回，登录态保持原状", fields) });
                }
            }
            if let Err(e) = write_atomic(&af, &doc.to_string()) {
                return json!({ "ok": false, "state": "write-failed",
                    "message": format!("新 token 落盘失败: {e} —— 请在 WorkBuddy 客户端重新登录") });
            }
            let days = wb_api::jwt_payload(&new_at)
                .and_then(|pl| pl.get("exp").and_then(|x| x.as_u64()))
                .map(|exp| (exp.saturating_mul(1000).saturating_sub(now_ms)) / 86_400_000);
            json!({ "ok": true, "state": "renewed", "at_days_left": days,
                "rt_renewed": rt_renewed,
                "backup": hist.join("auth.info").to_string_lossy() })
        }
        Err(e) => json!({ "ok": false, "state": "relogin-required",
            "message": format!("{e} —— Linux 客户端不回写登录态文件，请在 WorkBuddy 客户端退出账号后重新登录，再回到中枢点「刷新全部」") }),
    }
}

/// 合并目标账号的登记表(entry_*.info)进当前 local_storage。
///
/// 行为（保守合并，绝不破坏其他账号）：
/// - 遍历目标快照 `snapshot/local_storage` 下的 `entry_*.info`；
/// - 仅挑出 `userId == uid`（目标账号）的条目复制进当前 local_storage（覆盖同名 hash 文件，新增则创建）；
/// - 其他账号的 entry 不动；若目标快照里没有该 uid 的 entry（常见，因为快照是共享登记表），
///
///  则跳过——交给 WorkBuddy 重启后以新登录态自建当前账号 entry。
///
/// 会话/记忆(workbuddy.db、sessions、memory)是全局共享的，本函数不触碰，切换登录态后自然可见，
/// 这正是"用别的账号积分继续原对话"的实现路径（额度随登录态 uid 走，对话随共享库走）。
fn merge_local_storage_entries(src_ls: &Path, uid: &str) {
    let target_uid = uid.to_string();
    let dst = local_storage_dir();
    if !src_ls.exists() { return; }
    if let Ok(rd) = std::fs::read_dir(src_ls) {
        for e in rd.flatten() {
            let p = e.path();
            if p.extension().and_then(|s| s.to_str()) != Some("info") { continue; }
            let name = p.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
            // 只处理 entry_ 开头（账号登记表），跳过 wb_entry_ 等
            if !name.starts_with("entry_") { continue; }
            let Ok(s) = std::fs::read_to_string(&p) else { continue; };
            let Ok(arr) = serde_json::from_str::<Vec<serde_json::Value>>(&s) else { continue; };
            let mut is_target = false;
            for item in &arr {
                if item.get("userId").and_then(|x| x.as_str()) == Some(target_uid.as_str()) {
                    is_target = true;
                    break;
                }
            }
            if is_target {
                let _ = std::fs::create_dir_all(&dst);
                let _ = std::fs::copy(&p, dst.join(&name));
            }
        }
    }
}

/// WorkBuddy 主进程可执行文件路径（macOS）。
/// ⚠️ 必须用精确路径匹配，不能用 `pgrep -f "WorkBuddy"`——本工具自身位于
/// `/Applications/WorkBuddy Account Hub.app`，路径含 "WorkBuddy"，模糊匹配会把
/// 自己（Hub）也当成 WorkBuddy 杀掉，导致切换写入登录态/重启流程中断（切换不过去的根因）。
const WB_EXE: &str = "/Applications/WorkBuddy.app/Contents/MacOS/Electron";

/// Linux：flatpak 应用 ID 与原生安装主程序（官方 deb 实锤 .desktop Exec=/opt/WorkBuddy/workbuddy）
///
/// ⚠️ WB_LINUX_FLATPAK_ID 必须带 cfg：它只被 `#[cfg(target_os = "linux")]` 的函数使用，
/// 在 macOS/Windows 上编译时若不加守卫会触发 dead_code 警告。
/// WB_LINUX_EXE 不能加 cfg——有非 Linux 守卫的调用点（配置探测）会引用它。
#[cfg(target_os = "linux")]
const WB_LINUX_FLATPAK_ID: &str = "com.tencent.WorkBuddy";
const WB_LINUX_EXE: &str = "/opt/WorkBuddy/workbuddy";

/// Linux 是否以 flatpak 形态安装（`flatpak info <id>` 成功即视为已安装）
#[cfg(target_os = "linux")]
fn is_flatpak_install() -> bool {
    Command::new("flatpak")
        .args(["info", WB_LINUX_FLATPAK_ID])
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
}

#[cfg(target_os = "linux")]
fn is_workbuddy_running_linux() -> bool {
    // ① flatpak：`flatpak ps` 精确匹配应用 ID（不会误伤 Hub 自身）
    if let Ok(o) = Command::new("flatpak").args(["ps", "--columns=application"]).output() {
        if String::from_utf8_lossy(&o.stdout)
            .split_whitespace()
            .any(|s| s == WB_LINUX_FLATPAK_ID)
        {
            return true;
        }
    }
    // ② 原生：精确匹配进程名 workbuddy（pgrep -x 不会命中 Hub 的 workbuddy-account-hub）
    Command::new("pgrep")
        .args(["-x", "workbuddy"])
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
}

#[cfg(windows)]
fn is_workbuddy_running_windows() -> bool {
    // 使用 Windows 原生 ToolHelp32 API 枚举进程。
    // 5.12+ 双层架构下实际运行的主进程是 versions/<ver>/WorkBuddy-app.exe
    // （WorkBuddy.exe 只是启动器，拉起后即退出），只匹配 WorkBuddy.exe 会恒判
    // 「未运行」→ 切换前不退出客户端、切换后不重启 → 客户端界面毫无反应。
    unsafe {
        let snapshot = match CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) {
            Ok(h) => h,
            Err(_) => return false,
        };
        let mut entry = PROCESSENTRY32W::default();
        entry.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
        if Process32FirstW(snapshot, &mut entry).is_ok() {
            loop {
                let len = entry
                    .szExeFile
                    .iter()
                    .position(|&c| c == 0)
                    .unwrap_or(entry.szExeFile.len());
                let name = String::from_utf16_lossy(&entry.szExeFile[..len]);
                if name.eq_ignore_ascii_case("WorkBuddy.exe")
                    || name.eq_ignore_ascii_case("WorkBuddy-app.exe")
                {
                    let _ = CloseHandle(snapshot);
                    return true;
                }
                if Process32NextW(snapshot, &mut entry).is_err() {
                    break;
                }
            }
        }
        let _ = CloseHandle(snapshot);
        false
    }
}

/// v0.7.23（macOS 专用）：按二进制路径精确定位 WorkBuddy 主进程 PID。
/// 实测事故：主进程 argv[0] 是短名 "Electron"（不带全路径），`pgrep -f <全路径>`
/// 永远匹配不到它 → 旧检测恒 false → 退出轮询第一时间误判"已退出"就返回，
/// Hub 抢在客户端死透前写 auth.info，垂死的客户端退出时把旧身份写回覆盖
/// →「账号没过去、对话过去了」的写回竞态。lsof 按 txt 段定位不依赖 argv 形态。
#[cfg(target_os = "macos")]
fn workbuddy_main_pids_macos() -> Vec<u32> {
    Command::new("lsof")
        .args(["-t", WB_EXE])
        .output()
        .map(|o| {
            String::from_utf8_lossy(&o.stdout)
                .split_whitespace()
                .filter_map(|s| s.parse::<u32>().ok())
                .collect()
        })
        .unwrap_or_default()
}

/// WorkBuddy 是否正在运行（精确匹配主进程，排除 Hub 自身）
pub fn is_workbuddy_running() -> bool {
    if cfg!(target_os = "macos") {
        // macOS 专用函数被 #[cfg(target_os = "macos")] 门控，同 Linux/Windows 分支：
        // 必须用编译期 #[cfg] 包裹，否则 Linux/Windows 构建时 not found in this scope。
        #[cfg(target_os = "macos")]
        {
            // v0.7.23：主进程 PID（lsof 按二进制路径）为准；Helper 子进程带全路径、
            // pgrep 可匹配，作为主进程短暂不可见时的兜底（子进程随主进程存活）。
            if !workbuddy_main_pids_macos().is_empty() {
                return true;
            }
            Command::new("pgrep")
                .args(["-f", "/Applications/WorkBuddy.app/Contents/Frameworks/"])
                .output()
                .map(|o| o.status.success())
                .unwrap_or(false)
        }
        #[cfg(not(target_os = "macos"))]
        { false }
    } else if cfg!(target_os = "linux") {
        // Linux 专用检测函数被 #[cfg] 门控，逻辑同 Windows 分支的编译期包裹写法
        #[cfg(target_os = "linux")]
        { is_workbuddy_running_linux() }
        #[cfg(not(target_os = "linux"))]
        { false }
    } else {
        // Windows 专用检测函数被 #[cfg(windows)] 门控，macOS/Linux 编译时不在此作用域，
        // 因此必须用编译期 #[cfg] 包裹调用，不能用运行时 cfg!() 直接引用。
        #[cfg(windows)]
        { is_workbuddy_running_windows() }
        #[cfg(not(windows))]
        { false }
    }
}

/// 优雅退出 WorkBuddy 并等待其完全退出（防止退出时回写覆盖登录态）。
/// macOS: 先 osascript 优雅退出，轮询等待退出；超时再按精确路径 pkill 兜底。
/// Linux: 先 flatpak kill（SIGTERM）/ 原生 pkill -TERM，轮询等待；超时 pkill -KILL 兜底。
pub fn quit_workbuddy() -> Result<(), String> {
    if cfg!(target_os = "macos") {
        // v0.7.23 关键修复：先抓主进程 PID，轮询以 kill -0 确认**死透**再返回。
        // 旧逻辑靠 pgrep -f 全路径判活，主进程 argv[0] 是短名 "Electron" 永远匹配不到，
        // 第一轮轮询就误判"已退出"立即返回 → 客户端还在优雅退出中，Hub 抢写 auth.info，
        // 垂死的客户端退出时又把旧身份写回覆盖 → 切换"成功"但账号没换（写回竞态）。
        //
        // macOS 专属函数/命令必须编译期 #[cfg] 包裹（同 Linux/Windows 分支写法），
        // 否则 Linux/Windows 构建时 `workbuddy_main_pids_macos` not found in this scope
        //（CI v0.7.24 实测失败根因）。
        #[cfg(target_os = "macos")]
        {
        let mut pids = workbuddy_main_pids_macos();
        let _ = Command::new("osascript")
            .args(["-e", "tell application \"WorkBuddy\" to quit"])
            .output();
        // 轮询等待完全退出（最多 ~10s）：初始 PID 全部消失才算死透；
        // 若初始就没抓到 PID（lsof 失败等），退回 is_workbuddy_running 判活
        for _ in 0..34 {
            if pids.is_empty() {
                if !is_workbuddy_running() { return Ok(()); }
            } else {
                let alive = pids.iter().any(|p| {
                    Command::new("kill").args(["-0", &p.to_string()]).output()
                        .map(|o| o.status.success()).unwrap_or(false)
                });
                if !alive { return Ok(()); }
                // 每轮顺带刷新 PID 集合（覆盖 lsof 首查漏抓的情况）
                pids = workbuddy_main_pids_macos();
            }
            std::thread::sleep(std::time::Duration::from_millis(300));
        }
        // 兜底：对精确 PID 依次 SIGTERM → SIGKILL（osascript 优雅退出已给过机会）
        let alive: Vec<u32> = workbuddy_main_pids_macos();
        for p in &alive {
            let _ = Command::new("kill").args([&p.to_string()]).output();
        }
        std::thread::sleep(std::time::Duration::from_millis(1200));
        let alive2 = workbuddy_main_pids_macos();
        for p in &alive2 {
            let _ = Command::new("kill").args(["-9", &p.to_string()]).output();
        }
        std::thread::sleep(std::time::Duration::from_millis(800));
        if workbuddy_main_pids_macos().is_empty() {
            Ok(())
        } else {
            Err("WorkBuddy 未能完全退出，已中止切换（请手动关闭后重试）".into())
        }
        }
        #[cfg(not(target_os = "macos"))]
        { Err("当前平台不支持退出 WorkBuddy".into()) }
    } else if cfg!(target_os = "linux") {
        // ① 优雅退出：flatpak kill 发 SIGTERM 给整个应用；原生安装 pkill -TERM 精确进程名。
        //    Electron 对 SIGTERM 会正常走退出流程、释放 workbuddy.db 与 leveldb 锁。
        #[cfg(target_os = "linux")]
        if is_flatpak_install() {
            let _ = Command::new("flatpak").args(["kill", WB_LINUX_FLATPAK_ID]).output();
        } else {
            let _ = Command::new("pkill").args(["-TERM", "-x", "workbuddy"]).output();
        }
        // 轮询等待完全退出（最多 ~10s）
        for _ in 0..34 {
            if !is_workbuddy_running() { return Ok(()); }
            std::thread::sleep(std::time::Duration::from_millis(300));
        }
        // ② 兜底：SIGKILL（flatpak 内主进程名同为 workbuddy，宿主对同用户进程可发信号）
        #[cfg(target_os = "linux")]
        let _ = Command::new("pkill").args(["-KILL", "-x", "workbuddy"]).output();
        std::thread::sleep(std::time::Duration::from_millis(800));
        if !is_workbuddy_running() {
            Ok(())
        } else {
            Err("WorkBuddy 未能完全退出，已中止切换（请手动关闭后重试）".into())
        }
    } else if cfg!(target_os = "windows") {
        // 先强制结束 WorkBuddy 进程。5.12+ 实际主进程名为 WorkBuddy-app.exe
        // （启动器 WorkBuddy.exe 已退场），只杀 WorkBuddy.exe 杀不到任何进程。
        #[cfg(windows)]
        fn taskkill_workbuddy_images() {
            for image in ["WorkBuddy.exe", "WorkBuddy-app.exe"] {
                let mut c = Command::new("taskkill");
                c.args(["/IM", image, "/F"]);
                c.creation_flags(0x08000000);
                let _ = c.output();
            }
        }
        #[cfg(windows)]
        taskkill_workbuddy_images();
        // ⚠️ 关键修复：taskkill /F 是异步的，WorkBuddy 可能仍未释放 workbuddy.db 锁。
        // 必须轮询等待其完全退出（最多 ~12s），否则紧随其后的会话迁移会撞上
        // "database is locked" 而中止，表现为「WB 被杀却不重启、会话不迁移」。
        for _ in 0..40 {
            if !is_workbuddy_running() { return Ok(()); }
            std::thread::sleep(std::time::Duration::from_millis(300));
        }
        // 兜底再杀一次，再等 2s
        #[cfg(windows)]
        taskkill_workbuddy_images();
        std::thread::sleep(std::time::Duration::from_millis(2000));
        if !is_workbuddy_running() {
            Ok(())
        } else {
            Err("WorkBuddy 未能完全退出，已中止切换（请手动关闭 WorkBuddy 后重试）".into())
        }
    } else {
        Err("当前平台不支持退出 WorkBuddy".into())
    }
}

/// 解析成真实路径（跟随符号链接 / 目录联接），并去掉 Windows 的 `\\?\` 前缀
/// （`cmd start` 不认 verbatim 路径）。解析失败时原样返回。
fn real_path(path: &Path) -> PathBuf {
    let resolved = std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let text = resolved.to_string_lossy();
    match text.strip_prefix(r"\\?\") {
        // UNC 去掉前缀后语义会变（\\?\UNC\server\share → \\server\share），保持原样
        Some(rest) if !rest.starts_with("UNC\\") => PathBuf::from(rest),
        _ => resolved,
    }
}

/// 启动 WorkBuddy（切换后由用户点击「重启」触发）
/// 定位 WorkBuddy 主程序可执行文件（用于切换后启动）。
/// - macOS:   /Applications/WorkBuddy.app/Contents/MacOS/Electron（精确匹配，避免误杀 Hub 自身）
/// - Windows: WORKBUDDY_EXE 环境变量 → 已定位的安装根下的 WorkBuddy.exe（自定义安装位置）
///   → %LOCALAPPDATA%/Programs/WorkBuddy/WorkBuddy.exe（本机实际安装位置），
///
///  候选回退到 ProgramFiles / ProgramFiles(x86) 下的 WorkBuddy/WorkBuddy.exe。
pub fn workbuddy_exe() -> Option<PathBuf> {
    if cfg!(target_os = "macos") {
        let p = PathBuf::from(WB_EXE);
        if p.exists() { Some(p) } else { None }
    } else if cfg!(target_os = "linux") {
        // flatpak 安装没有宿主可直接执行的文件 → None（launch_workbuddy 走 `flatpak run`）
        #[cfg(target_os = "linux")]
        if is_flatpak_install() { return None; }
        // 环境变量覆盖（AppImage / 自定义解压路径场景，约定同 Windows）
        if let Ok(p) = std::env::var("WORKBUDDY_EXE") {
            let p = PathBuf::from(p.trim());
            if !p.as_os_str().is_empty() && p.exists() {
                return Some(p);
            }
        }
        let p = PathBuf::from(WB_LINUX_EXE);
        if p.exists() { Some(p) } else { None }
    } else if cfg!(target_os = "windows") {
        // 自定义安装路径支持：WORKBUDDY_EXE 环境变量优先（如 D 盘安装 / junction 映射）
        if let Ok(p) = std::env::var("WORKBUDDY_EXE") {
            let p = PathBuf::from(p.trim());
            if !p.as_os_str().is_empty() && p.exists() {
                return Some(p);
            }
        }
        // 自定义安装位置（如 D:\Program\WorkBuddy）：从已定位的安装根推导启动器。
        // 安装根可能来自目录联接（junction）映射，而启动器不接受经由联接路径启动
        // （实测约 2 秒静默退出、不派生 app.exe）——所以取 versions 目录的真实路径再上跳一级。
        if let Some(root) = wb_api::client_arch().get("install_root").and_then(|v| v.as_str()) {
            let real_root = real_path(&PathBuf::from(root).join("versions"));
            if let Some(dir) = real_root.parent() {
                let launcher = dir.join("WorkBuddy.exe");
                if launcher.is_file() {
                    return Some(launcher);
                }
            }
        }
        let local = PathBuf::from(
            std::env::var("LOCALAPPDATA").unwrap_or_else(|_| {
                std::env::var("USERPROFILE")
                    .map(|u| PathBuf::from(u).join("AppData").join("Local").to_string_lossy().into_owned())
                    .unwrap_or_else(|_| ".".into())
            }),
        );
        let program_files = std::env::var("ProgramFiles").unwrap_or_else(|_| "C:\\Program Files".into());
        let program_files_x86 =
            std::env::var("ProgramFiles(x86)").unwrap_or_else(|_| "C:\\Program Files (x86)".into());
        let candidates = vec![
            local.join("Programs").join("WorkBuddy").join("WorkBuddy.exe"),
            PathBuf::from(program_files).join("WorkBuddy").join("WorkBuddy.exe"),
            PathBuf::from(program_files_x86).join("WorkBuddy").join("WorkBuddy.exe"),
        ];
        candidates.into_iter().find(|p| p.exists())
    } else {
        None
    }
}

pub fn launch_workbuddy() -> Result<(), String> {
    if cfg!(target_os = "macos") {
        // `open -a` 异步启动，不阻塞
        Command::new("open").args(["-a", "WorkBuddy"]).spawn().map(|_| ()).map_err(|e| e.to_string())
    } else if cfg!(target_os = "linux") {
        // ⚠️ 同 Windows 的关键教训：必须 spawn() 异步启动，绝不能 .output()/.status()
        // 同步等待 —— WorkBuddy 是常驻 GUI，同步等待会卡死整个 IPC。
        #[cfg(target_os = "linux")]
        let mut c = if is_flatpak_install() {
            let mut c = Command::new("flatpak");
            c.args(["run", WB_LINUX_FLATPAK_ID]);
            c
        } else if let Some(exe) = workbuddy_exe() {
            Command::new(exe)
        } else {
            return Err("未找到 WorkBuddy：支持 flatpak（com.tencent.WorkBuddy）或 deb/rpm 安装（/opt/WorkBuddy/workbuddy）；也可设 WORKBUDDY_EXE 环境变量指定主程序路径".into());
        };
        // 与父进程解绑 stdio：Hub 是 GUI 进程，客户端输出不应挂在本进程管道上
        #[cfg(target_os = "linux")]
        {
            use std::process::Stdio;
            c.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
            c.spawn()
                .map(|_| ())
                .map_err(|e| format!("启动 WorkBuddy 失败: {}", e))
        }
        #[cfg(not(target_os = "linux"))]
        Err("当前平台不支持启动 WorkBuddy".into())
    } else if cfg!(target_os = "windows") {
        // ⚠️ 关键修复：必须用 spawn() 异步启动，绝不能 .output()/.status() —— 后者会
        // 同步等待 WorkBuddy 子进程退出，而 WorkBuddy 是常驻 GUI 不会退出，导致后端
        // 命令卡死、整个中枢 IPC 无响应，表现为「点切换后 WorkBuddy 没启动」。
        //
        // 方案：优先用精确 exe 路径 + `cmd /c start "" "exe"` 启动（start 会立即返回，
        // 真正把 WB 放到独立进程树里，不受本进程退出影响）；找不到路径时退回
        // `cmd /c start WorkBuddy` 走系统关联。
        if let Some(exe) = workbuddy_exe() {
            let exe_str = exe.to_string_lossy().into_owned();
            // 工作目录与开始菜单快捷方式一致（启动器按自身所在目录定位安装根）
            let dir = exe.parent().map(|p| p.to_string_lossy().into_owned()).unwrap_or_default();
            let mut args: Vec<String> = vec!["/c".into(), "start".into(), String::new()];
            if !dir.is_empty() {
                args.extend(["/D".into(), dir]);
            }
            args.push(exe_str);
            let mut c = Command::new("cmd");
            c.args(&args);
            #[cfg(windows)]
            c.creation_flags(0x08000000);
            c.spawn()
                .map(|_| ())
                .map_err(|e| format!("启动 WorkBuddy 失败（{}）: {}", args.last().unwrap(), e))
        } else {
            // 兜底：靠系统关联 / PATH 启动
            let mut c = Command::new("cmd");
            c.args(["/c", "start", "", "WorkBuddy"]);
            #[cfg(windows)]
            c.creation_flags(0x08000000);
            c.spawn()
                .map(|_| ())
                .map_err(|e| format!("启动 WorkBuddy 失败（未找到安装路径）: {}", e))
        }
    } else {
        Err("当前平台不支持启动 WorkBuddy".into())
    }
}

/// 诊断会话存储一致性（运维 / 自助修复用，best-effort，不修改任何数据）。
///
/// 返回 JSON 报告：
/// - db_sessions_by_user: 各 user_id 的会话总数与软删数
/// - deleted_sessions:    被软删（deleted_at 非空）的会话列表（最多 50 条）
/// - renderer_leveldb_exists: 渲染层 leveldb 是否存在
///
/// 用途：用户遇到"会话不见了"时，先跑这个判断是「真删除 / 归属其他账号 / 仅是渲染层不显示」，
/// 避免盲目改库。配合 `restore_deleted_session` 可一键恢复软删会话。
pub fn diagnose_sessions() -> String {
    let mut report = serde_json::Map::new();
    if let Some(db) = workbuddy_db_path() {
        if let Ok(conn) = Connection::open_with_flags(&db, OpenFlags::SQLITE_OPEN_READ_ONLY) {
            if let Ok(mut stmt) = conn.prepare("SELECT user_id, COUNT(*), COALESCE(SUM(CASE WHEN deleted_at IS NOT NULL THEN 1 ELSE 0 END),0) FROM sessions GROUP BY user_id") {
                if let Ok(rows) = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?, r.get::<_, i64>(2)?))) {
                    let mut by_user = serde_json::Map::new();
                    for (uid, total, deleted) in rows.flatten() {
                        by_user.insert(uid, serde_json::json!({"total": total, "deleted": deleted}));
                    }
                    report.insert("db_sessions_by_user".into(), serde_json::Value::Object(by_user));
                }
            }
            if let Ok(mut stmt) = conn.prepare("SELECT id, title, deleted_at, user_id FROM sessions WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC LIMIT 50") {
                if let Ok(rows) = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, Option<String>>(1)?, r.get::<_, i64>(2)?, r.get::<_, String>(3)?))) {
                    let mut list = Vec::new();
                    for (id, title, del, uid) in rows.flatten() {
                        list.push(serde_json::json!({"id": id, "title": title, "deleted_at": del, "user_id": uid}));
                    }
                    report.insert("deleted_sessions".into(), serde_json::Value::Array(list));
                }
            }
            // 空标题会话（标题为 NULL 或空串）：主程序列表里显示为空白条目，用户易误以为"丢失"。
            if let Ok(mut stmt) = conn.prepare("SELECT id, user_id, last_activity_at, status FROM sessions WHERE (title IS NULL OR TRIM(title) = '') AND deleted_at IS NULL ORDER BY last_activity_at DESC LIMIT 100") {
                if let Ok(rows) = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, i64>(2)?, r.get::<_, Option<String>>(3)?))) {
                    let mut ids = Vec::new();
                    let mut cnt = 0usize;
                    for (id, uid, la, st) in rows.flatten() {
                        cnt += 1;
                        if ids.len() < 60 {
                            ids.push(serde_json::json!({"id": id, "user_id": uid, "last_activity_at": la, "status": st}));
                        }
                    }
                    report.insert("empty_title_count".into(), serde_json::json!(cnt));
                    report.insert("empty_title_sessions".into(), serde_json::Value::Array(ids));
                }
            }
            // 异常终止（status='terminated'）的会话：用户口中"说到一半不见了"的典型元凶。
            if let Ok(mut stmt) = conn.prepare("SELECT id, title, user_id, last_activity_at FROM sessions WHERE status = 'terminated' AND deleted_at IS NULL ORDER BY last_activity_at DESC LIMIT 100") {
                if let Ok(rows) = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, Option<String>>(1)?, r.get::<_, String>(2)?, r.get::<_, i64>(3)?))) {
                    let mut ids = Vec::new();
                    let mut cnt = 0usize;
                    for (id, title, uid, la) in rows.flatten() {
                        cnt += 1;
                        if ids.len() < 60 {
                            ids.push(serde_json::json!({"id": id, "title": title, "user_id": uid, "last_activity_at": la}));
                        }
                    }
                    report.insert("terminated_count".into(), serde_json::json!(cnt));
                    report.insert("terminated_sessions".into(), serde_json::Value::Array(ids));
                }
            }
        }
    }
    let mut dir = workbuddy_home();
    dir.push("app");
    dir.push("session");
    dir.push("Local Storage");
    dir.push("leveldb");
    report.insert("renderer_leveldb_exists".into(), serde_json::json!(dir.exists()));
    serde_json::to_string_pretty(&serde_json::Value::Object(report)).unwrap_or_else(|_| "{}".to_string())
}

/// 恢复一条被软删的会话（清空 deleted_at，无损还原到会话列表）。
///
/// ⚠️ 调用前请确保 WorkBuddy 已退出（否则其回写可能再次覆盖 deleted_at）。
pub fn restore_deleted_session(id: &str) -> Result<(), String> {
    let Some(db) = workbuddy_db_path() else {
        return Err("未找到会话库 workbuddy.db".into());
    };
    let conn = Connection::open(&db).map_err(|e| e.to_string())?;
    let n = conn.execute("UPDATE sessions SET deleted_at = NULL WHERE id = ?1", [id]).map_err(|e| e.to_string())?;
    if n == 0 {
        return Err(format!("未找到会话 {id}（或该会话未被软删）"));
    }
    Ok(())
}

/// 把一个会话追加进指定账号的「置顶会话列表」（渲染层 `workbuddy-pinned-conversations:<uid>`）。
///
/// 用途：当用户手动取消置顶、或希望把某个会话重新置顶时，无需打开主应用 UI，
/// 由账号中枢直接改写渲染层 leveldb 即可（与 `migrate_renderer_pin_state` 共用同一套
/// 已验证兼容的 Rust leveldb 读写逻辑）。本次即用于把某个会话重新加回某账号置顶。
///
/// ⚠️ 必须在 WorkBuddy 已退出（leveldb 锁释放）后调用，否则打开会失败。
///
/// 实现采用「字节级安全插入」而非 JSON 解析：
/// - 渲染层 value 是 JSON 数组（可能带前导/外层包裹字节）；
/// - 不解析、不假设编码，只在最后一个 `]`（数组闭合）前插入 `"<sid>"`，
///
///  若数组非空则补前导逗号，空数组则直接构造 `["<sid>"]`；
/// - 保留 `]` 之前/之后的所有原始字节（包裹字节原样不动），避免破坏 Chromium/WorkBuddy 的存储格式；
/// - 若 sid 已存在于置顶列表（字节级子串匹配）则幂等跳过。
pub fn add_pinned_session(uid: &str, sid: &str) -> Result<(), String> {
    let mut dir = workbuddy_home();
    dir.push("app");
    dir.push("session");
    dir.push("Local Storage");
    dir.push("leveldb");
    if !dir.exists() {
        return Err("渲染层 localStorage 不存在，无需置顶".into());
    }
    let db: Database<BytesKey> = open_leveldb_with_retry(&dir)?;
    let key = format!("workbuddy-pinned-conversations:{uid}");
    let read_opts = ReadOptions::new();
    let existing: Option<Vec<u8>> = db
        .get(read_opts, BytesKey(key.clone().into_bytes()))
        .map_err(|e| leveldb_err_str(&e))?;  // v0.7.25：同 #12 坑，错误体可能非 UTF-8
    let value = existing.unwrap_or_default();

    // 幂等：sid 已在该置顶列表中则跳过（字节级子串匹配，避免重复插入）
    if value.len() >= sid.len() && value.windows(sid.len()).any(|w| w == sid.as_bytes()) {
        return Ok(());
    }

    // 字节级插入：定位最后一个 ']'（数组闭合）
    let new_bytes = if value.is_empty() {
        format!("[\"{}\"]", sid).into_bytes()
    } else if let Some(pos) = value.iter().rposition(|&b| b == b']') {
        let mut out = value[..pos].to_vec();
        // 若 ']' 前一个字节是 '['（空数组）则无需逗号
        if pos > 0 && value[pos - 1] == b'[' {
            out.extend_from_slice(format!("\"{}\"", sid).as_bytes());
        } else {
            out.extend_from_slice(format!(",\"{}\"", sid).as_bytes());
        }
        out.extend_from_slice(&value[pos..]); // 保留 ']' 及之后所有字节（包裹字节原样）
        out
    } else {
        // 现有值非空但不含 ']'，说明不是合法 JSON 数组，避免覆盖破坏原数据
        return Err("现有置顶列表值不是合法 JSON 数组，已中止写入以免破坏数据".into());
    };

    let write_opts = WriteOptions::new();
    db.put(write_opts, BytesKey(key.into_bytes()), &new_bytes)
        // v0.7.25（issue #14）：leveldb 错误体可能含非 UTF-8，直接 to_string() 会 panic（#12 同坑）
        .map_err(|e| leveldb_err_str(&e))?;
    Ok(())
}

/// 导出某账号的全部会话清单（元数据）为 JSON 字符串，供用户留档 / 自助检索。
///
/// 只读取 workbuddy.db 的 sessions 表（含 id/标题/状态/时间），不涉及渲染层、不修改任何数据。
/// 这是「会话防丢失」的底层保障：用户可随时导出一份可读清单，即使主程序某天显示异常，
/// 也能凭此核对"会话是否真的还在库里"。`include_deleted=true` 时连软删会话一并导出。
pub fn export_sessions(uid: &str, include_deleted: bool) -> String {
    let mut out = serde_json::Map::new();
    out.insert("uid".into(), serde_json::json!(uid));
    out.insert("exported_at".into(), serde_json::json!(chrono_now()));
    let mut list = Vec::new();
    if let Some(db) = workbuddy_db_path() {
        if let Ok(conn) = Connection::open_with_flags(&db, OpenFlags::SQLITE_OPEN_READ_ONLY) {
            let sql = if include_deleted {
                "SELECT id, title, custom_title, status, created_at, updated_at, last_activity_at, deleted_at, user_id \
                 FROM sessions WHERE user_id = ?1 ORDER BY last_activity_at DESC"
            } else {
                "SELECT id, title, custom_title, status, created_at, updated_at, last_activity_at, deleted_at, user_id \
                 FROM sessions WHERE user_id = ?1 AND deleted_at IS NULL ORDER BY last_activity_at DESC"
            };
            if let Ok(mut stmt) = conn.prepare(sql) {
                if let Ok(rows) = stmt.query_map([uid], |r| Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, Option<String>>(1)?,
                    r.get::<_, Option<String>>(2)?,
                    r.get::<_, Option<String>>(3)?,
                    r.get::<_, i64>(4)?,
                    r.get::<_, i64>(5)?,
                    r.get::<_, i64>(6)?,
                    r.get::<_, Option<i64>>(7)?,
                    r.get::<_, String>(8)?,
                ))) {
                    for (id, title, custom_title, status, created, updated, last, deleted, _u) in rows.flatten() {
                        list.push(serde_json::json!({
                            "id": id,
                            "title": title,
                            "custom_title": custom_title,
                            "status": status,
                            "created_at": created,
                            "updated_at": updated,
                            "last_activity_at": last,
                            "deleted_at": deleted,
                        }));
                    }
                }
            }
        }
    }
    out.insert("count".into(), serde_json::json!(list.len()));
    out.insert("sessions".into(), serde_json::Value::Array(list));
    serde_json::to_string_pretty(&serde_json::Value::Object(out)).unwrap_or_else(|_| "{}".to_string())
}

/// 从字节串中提取所有被双引号包裹的子串（用于从渲染层 value 里抽取会话 id 列表，
/// 兼容可能的前导/包裹字节，不依赖 JSON 解析）。
fn extract_quoted_strings(b: &[u8]) -> Vec<String> {
    let mut out = Vec::new();
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'"' {
            let mut j = i + 1;
            let mut s: Vec<u8> = Vec::new();
            while j < b.len() && b[j] != b'"' {
                if b[j] == b'\\' && j + 1 < b.len() {
                    s.push(b[j + 1]);
                    j += 2;
                    continue;
                }
                s.push(b[j]);
                j += 1;
            }
            if j < b.len() {
                let st = String::from_utf8_lossy(&s).to_string();
                if !st.is_empty() {
                    out.push(st);
                }
            }
            i = j + 1;
        } else {
            i += 1;
        }
    }
    out
}

/// 重建置顶列表字节：保持 `[` 之前与 `]` 之后的原始字节（包裹字节），中间重建为合法 JSON 数组。
/// 若原值不含 `[`（极异常，不是数组），则直接覆盖为纯数组（等价于重建），仍可接受。
fn rebuild_pinned_value(original: &[u8], keep: &[String]) -> Vec<u8> {
    let open = original.iter().position(|&b| b == b'[').unwrap_or(0);
    let close = original.iter().rposition(|&b| b == b']').unwrap_or(original.len());
    let mut out = original[..open].to_vec();
    out.extend_from_slice(b"[");
    let body = keep
        .iter()
        .enumerate()
        .map(|(i, s)| format!("{}\"{}\"", if i == 0 { "" } else { "," }, s))
        .collect::<String>();
    out.extend_from_slice(body.as_bytes());
    out.extend_from_slice(&original[close..]); // 保留 ']' 及之后包裹字节
    out
}

/// 诊断某账号的渲染层置顶列表（只读）：读取 `workbuddy-pinned-conversations:<uid>`，
/// 比对会话库，标出"悬空置顶"（pinned 里引用了 db 中不存在 / 已软删的会话）。
///
/// ⚠️ 须在 WorkBuddy 退出后调用（否则 leveldb 锁导致只读打开也可能失败）。
pub fn diagnose_pinned(uid: &str) -> String {
    let mut report = serde_json::Map::new();
    report.insert("uid".into(), serde_json::json!(uid));

    // 1) 收集 db 中该 uid 的有效会话 id 与软删 id
    let mut valid = std::collections::HashSet::new();
    let mut soft_deleted = std::collections::HashSet::new();
    if let Some(db) = workbuddy_db_path() {
        if let Ok(conn) = Connection::open_with_flags(&db, OpenFlags::SQLITE_OPEN_READ_ONLY) {
            if let Ok(mut stmt) = conn.prepare("SELECT id, deleted_at FROM sessions WHERE user_id = ?1") {
                if let Ok(rows) = stmt.query_map([uid], |r| Ok((r.get::<_, String>(0)?, r.get::<_, Option<i64>>(1)?))) {
                    for (id, del) in rows.flatten() {
                        if del.is_some() {
                            soft_deleted.insert(id);
                        } else {
                            valid.insert(id);
                        }
                    }
                }
            }
        }
    }

    // 2) 读渲染层置顶列表（兼容可能的前导/包裹字节，用引号提取 sid）
    let mut dir = workbuddy_home();
    dir.push("app");
    dir.push("session");
    dir.push("Local Storage");
    dir.push("leveldb");
    let mut pinned: Vec<String> = Vec::new();
    if dir.exists() {
        if let Ok(db_lv) = open_leveldb_with_retry(&dir) {
            let key = format!("workbuddy-pinned-conversations:{uid}");
            if let Ok(Some(val)) = db_lv.get(ReadOptions::new(), BytesKey(key.into_bytes())) {
                pinned = extract_quoted_strings(&val);
            }
        } else {
            report.insert("leveldb_error".into(), serde_json::json!("渲染层 leveldb 打开失败（WorkBuddy 可能仍在运行，请先退出）"));
        }
    }

    // 3) 比对
    let mut orphan = Vec::new();
    let mut ok_list = Vec::new();
    for s in &pinned {
        if valid.contains(s) {
            ok_list.push(s.clone());
        } else {
            orphan.push(serde_json::json!({
                "sid": s,
                "reason": if soft_deleted.contains(s) { "已软删" } else { "db 中不存在" }
            }));
        }
    }
    report.insert("pinned_total".into(), serde_json::json!(pinned.len()));
    report.insert("valid".into(), serde_json::json!(ok_list));
    report.insert("orphan".into(), serde_json::Value::Array(orphan.clone()));
    report.insert("orphan_count".into(), serde_json::json!(orphan.len()));
    serde_json::to_string_pretty(&serde_json::Value::Object(report)).unwrap_or_else(|_| "{}".to_string())
}

/// 清理某账号置顶列表里的"悬空项"（pinned 引用了 db 中不存在 / 已软删的会话）。
///
/// 字节级安全：仅移除悬空 sid，保留合法项与原 `[` 前 / `]` 后的包裹字节；
/// 须在 WorkBuddy 退出后调用。返回清理掉的条数。
pub fn cleanup_orphan_pinned(uid: &str) -> Result<usize, String> {
    let mut dir = workbuddy_home();
    dir.push("app");
    dir.push("session");
    dir.push("Local Storage");
    dir.push("leveldb");
    if !dir.exists() {
        return Err("渲染层 localStorage 不存在".into());
    }
    let db_lv: Database<BytesKey> = open_leveldb_with_retry(&dir)?;
    let key = format!("workbuddy-pinned-conversations:{uid}");
    let existing: Option<Vec<u8>> = db_lv
        .get(ReadOptions::new(), BytesKey(key.clone().into_bytes()))
        .map_err(|e| e.to_string())?;
    let value = existing.ok_or_else(|| "该账号无置顶列表，无需清理".to_string())?;
    if value.is_empty() {
        return Ok(0);
    }

    // 收集 db 中该 uid 的有效（未软删）会话 id
    let mut valid = std::collections::HashSet::new();
    if let Some(db) = workbuddy_db_path() {
        if let Ok(conn) = Connection::open(&db) {
            if let Ok(mut stmt) = conn.prepare("SELECT id FROM sessions WHERE user_id = ?1 AND deleted_at IS NULL") {
                if let Ok(rows) = stmt.query_map([uid], |r| r.get::<_, String>(0)) {
                    for id in rows.flatten() {
                        valid.insert(id);
                    }
                }
            }
        }
    }

    let pinned = extract_quoted_strings(&value);
    let keep: Vec<String> = pinned.iter().filter(|s| valid.contains(*s)).cloned().collect();
    let removed = pinned.len() - keep.len();
    if removed == 0 {
        return Ok(0);
    }

    let new_bytes = rebuild_pinned_value(&value, &keep);
    let write_opts = WriteOptions::new();
    db_lv
        .put(write_opts, BytesKey(key.into_bytes()), &new_bytes)
        .map_err(|e| e.to_string())?;
    Ok(removed)
}

/// 解析 `credit_json`（格式 `{"<hash>": <金额>, ...}`）求总费用（积分）。
/// 解析失败返回 0（不中断主流程）。
fn sum_credit_json(s: &str) -> f64 {
    match serde_json::from_str::<std::collections::HashMap<String, f64>>(s) {
        Ok(m) => m.values().sum(),
        Err(_) => 0.0,
    }
}

/// 查看某账号「最近对话消耗」（用量明细），只读，不修改任何数据。
///
/// 数据源：本地 `workbuddy.db` 的 `sessions` 表 LEFT JOIN `session_usage` 表。
/// `session_usage` 每条记录对应一个会话的消耗：
/// - `used`       累计消耗 token 数
/// - `size`       上下文窗口大小（token）
/// - `credit_json` 费用明细（各模型/能力 hash → 积分），求和得该会话总费用
///
///  这与官网 `profile/plans-usage` 用量明细页的底层数据一致，本函数把它在本地还原出来。
///
/// 返回 JSON：{ uid, count, total_used, total_credits, conversations:[...] }，
/// conversations 按「用量更新时间 / 最后活动时间」倒序，最多 `limit` 条。
/// 每个 conversation: id, title(优先 custom_title), model, status, used, size, credits, last_activity_at, usage_updated_at。
pub fn usage_summary(uid: &str, limit: i64) -> String {
    let mut out = serde_json::Map::new();
    out.insert("uid".into(), serde_json::json!(uid));
    let mut list = Vec::new();
    let mut total_used: i64 = 0;
    let mut total_credits: f64 = 0.0;
    let mut count: i64 = 0;
    if let Some(db) = workbuddy_db_path() {
        if let Ok(conn) = Connection::open_with_flags(&db, OpenFlags::SQLITE_OPEN_READ_ONLY) {
            let lim = if limit <= 0 { 100 } else { limit };
            // LEFT JOIN：即使某些会话暂无用量记录也列出（used/credits 记 0）
            let sql = "SELECT s.id, s.title, s.custom_title, s.model, s.status, s.last_activity_at, \
                       u.used, u.size, u.credit_json, u.updated_at \
                       FROM sessions s LEFT JOIN session_usage u ON u.session_id = s.id \
                       WHERE s.user_id = ?1 AND s.deleted_at IS NULL \
                       ORDER BY COALESCE(u.updated_at, s.last_activity_at) DESC LIMIT ?2";
            if let Ok(mut stmt) = conn.prepare(sql) {
                if let Ok(rows) = stmt.query_map(rusqlite::params![uid, lim], |r| Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, Option<String>>(1)?,
                    r.get::<_, Option<String>>(2)?,
                    r.get::<_, Option<String>>(3)?,
                    r.get::<_, Option<String>>(4)?,
                    r.get::<_, Option<i64>>(5)?,
                    r.get::<_, Option<i64>>(6)?,
                    r.get::<_, Option<i64>>(7)?,
                    r.get::<_, Option<String>>(8)?,
                    r.get::<_, Option<i64>>(9)?,
                ))) {
                    for (id, title, custom_title, model, status, last, used, size, cj, updu) in rows.flatten() {
                        let credits = cj.as_deref().map(sum_credit_json).unwrap_or(0.0);
                        let used_v = used.unwrap_or(0);
                        total_used += used_v;
                        total_credits += credits;
                        count += 1;
                        list.push(serde_json::json!({
                            "id": id,
                            "title": custom_title.or(title),
                            "model": model,
                            "status": status,
                            "used": used_v,
                            "size": size,
                            "credits": (credits * 100.0).round() / 100.0,
                            "last_activity_at": last,
                            "usage_updated_at": updu,
                        }));
                    }
                }
            }
        }
    }
    out.insert("count".into(), serde_json::json!(count));
    out.insert("total_used".into(), serde_json::json!(total_used));
    out.insert("total_credits".into(), serde_json::json!((total_credits * 100.0).round() / 100.0));
    out.insert("conversations".into(), serde_json::Value::Array(list));
    serde_json::to_string_pretty(&serde_json::Value::Object(out)).unwrap_or_else(|_| "{}".to_string())
}

/// 导出某账号「对话历史」（会话清单 + 可选消耗），JSON 字符串，供留档 / 自助核对。
///
/// 与 `export_sessions`（纯防丢元数据）不同，本函数面向「用量明细 / 对话历史」场景：
/// - 默认导出全部未软删会话（含 id/标题/模型/状态/时间）；
/// - `with_usage=true` 时额外 LEFT JOIN `session_usage`，附上每个会话的
///
///  used / size / credits（费用积分），并在顶层给出 total_used / total_credits 聚合；
/// - `include_deleted=true` 连软删会话一并导出。
///
///  全程只读，不修改任何数据，无需退出 WorkBuddy。
pub fn export_conversation_history(uid: &str, include_deleted: bool, with_usage: bool) -> String {
    let mut out = serde_json::Map::new();
    out.insert("uid".into(), serde_json::json!(uid));
    out.insert("exported_at".into(), serde_json::json!(chrono_now()));
    out.insert("include_deleted".into(), serde_json::json!(include_deleted));
    out.insert("with_usage".into(), serde_json::json!(with_usage));
    let mut list = Vec::new();
    let mut total_used: i64 = 0;
    let mut total_credits: f64 = 0.0;
    if let Some(db) = workbuddy_db_path() {
        if let Ok(conn) = Connection::open_with_flags(&db, OpenFlags::SQLITE_OPEN_READ_ONLY) {
            let sql = if include_deleted {
                "SELECT id, title, custom_title, model, status, created_at, updated_at, last_activity_at, deleted_at \
                 FROM sessions WHERE user_id = ?1 ORDER BY last_activity_at DESC"
            } else {
                "SELECT id, title, custom_title, model, status, created_at, updated_at, last_activity_at, deleted_at \
                 FROM sessions WHERE user_id = ?1 AND deleted_at IS NULL ORDER BY last_activity_at DESC"
            };
            if let Ok(mut stmt) = conn.prepare(sql) {
                if let Ok(rows) = stmt.query_map([uid], |r| Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, Option<String>>(1)?,
                    r.get::<_, Option<String>>(2)?,
                    r.get::<_, Option<String>>(3)?,
                    r.get::<_, Option<String>>(4)?,
                    r.get::<_, i64>(5)?,
                    r.get::<_, i64>(6)?,
                    r.get::<_, i64>(7)?,
                    r.get::<_, Option<i64>>(8)?,
                ))) {
                    for (id, title, custom_title, model, status, created, updated, last, deleted) in rows.flatten() {
                        let mut item = serde_json::json!({
                            "id": id,
                            "title": title,
                            "custom_title": custom_title,
                            "model": model,
                            "status": status,
                            "created_at": created,
                            "updated_at": updated,
                            "last_activity_at": last,
                            "deleted_at": deleted,
                        });
                        if with_usage {
                            let mut used: i64 = 0;
                            let mut size: i64 = 0;
                            let mut credits: f64 = 0.0;
                            if let Ok(mut us) = conn.prepare(
                                "SELECT used, size, credit_json FROM session_usage WHERE session_id = ?1",
                            ) {
                                if let Ok(r2) = us.query_map([&id], |r| Ok((
                                    r.get::<_, Option<i64>>(0)?,
                                    r.get::<_, Option<i64>>(1)?,
                                    r.get::<_, Option<String>>(2)?,
                                ))) {
                                    for (u, s, cj) in r2.flatten() {
                                        used = u.unwrap_or(0);
                                        size = s.unwrap_or(0);
                                        if let Some(c) = &cj {
                                            credits += sum_credit_json(c);
                                        }
                                    }
                                }
                            }
                            total_used += used;
                            total_credits += credits;
                            item["used"] = serde_json::json!(used);
                            item["size"] = serde_json::json!(size);
                            item["credits"] = serde_json::json!((credits * 100.0).round() / 100.0);
                        }
                        list.push(item);
                    }
                }
            }
        }
    }
    out.insert("count".into(), serde_json::json!(list.len()));
    if with_usage {
        out.insert("total_used".into(), serde_json::json!(total_used));
        out.insert("total_credits".into(), serde_json::json!((total_credits * 100.0).round() / 100.0));
    }
    out.insert("conversations".into(), serde_json::Value::Array(list));
    serde_json::to_string_pretty(&serde_json::Value::Object(out)).unwrap_or_else(|_| "{}".to_string())
}

