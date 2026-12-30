//! v0.8.0：对标社区（workbuddy-shift / qoder-trae-workbuddy-switch / ai-work-assistant）的新增能力：
//! 凭据归属校验、待办清单、登录页准备、存储管理、账号库导入导出、前端错误落盘等。
use super::*;

// ── 设备标识 & 凭据归属 ──
fn hub_data_dir() -> PathBuf {
    let home = std::env::var("HOME").unwrap_or_default();
    let d = PathBuf::from(home).join(".workbuddy-account-hub");
    let _ = std::fs::create_dir_all(&d);
    d
}

fn host_name() -> String {
    std::process::Command::new("hostname").output().ok()
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "unknown-host".into())
}

pub fn machine_id() -> String {
    let f = hub_data_dir().join("device-id");
    if let Ok(s) = std::fs::read_to_string(&f) {
        if !s.trim().is_empty() { return s.trim().to_string(); }
    }
    let id = format!("{}-{:x}", host_name(), now_ms());
    let _ = std::fs::write(&f, &id);
    id
}

fn credential_owner_path(vault: &Path) -> PathBuf { vault.join("credential-owner.json") }

/// 把「凭据归属本机」写进 vault（保存快照时调用）。
pub fn ensure_credential_owner(vault: &Path) {
    let cur = json!({ "device": machine_id(), "host": host_name(), "updatedAt": now_ms() });
    let _ = std::fs::write(credential_owner_path(vault), serde_json::to_string_pretty(&cur).unwrap_or_default());
}

/// 凭据归属校验：无记录（旧库）视为本机；device 不符 → vault 来自别的电脑，拒绝用其 RT 续期。
pub fn credential_owner_ok(vault: &Path) -> bool {
    let Ok(s) = std::fs::read_to_string(credential_owner_path(vault)) else { return true; };
    let Ok(v) = serde_json::from_str::<Value>(&s) else { return true; };
    match v.get("device").and_then(|x| x.as_str()) {
        Some(d) => d == machine_id(),
        None => true,
    }
}

// ── 待办清单 ──
pub fn todo_list(vault: &Path) -> Value {
    let mut items: Vec<Value> = Vec::new();
    let states = load_states(vault);
    for a in list_accounts(vault) {
        let name = a.nickname.clone().unwrap_or_else(|| a.uid.chars().take(8).collect::<String>());
        let st = states.get(&a.key).map(|s| s.state.clone()).unwrap_or_default();
        if matches!(st.as_str(), "revoked" | "no_login" | "expired") {
            items.push(json!({
                "kind": "relogin", "severity": "err", "key": a.key, "uid": a.uid, "nickname": a.nickname,
                "title": format!("{name} 需要重新登录"),
                "hint": "登录态已失效：在官方客户端重新登录该账号后回 Hub 点「保存当前登录态」"
            }));
            continue;
        }
        if let Some(exp) = a.token_exp_ms {
            let left_ms = exp - now_ms() as i64;
            if left_ms > -86_400_000 && left_ms < 3 * 86_400_000 {
                let hrs = (left_ms as f64 / 3_600_000.0).max(0.0).round() as i64;
                items.push(json!({
                    "kind": "expiring", "severity": "warn", "key": a.key, "uid": a.uid, "nickname": a.nickname,
                    "title": format!("{name} 的 accessToken 约 {hrs} 小时后过期"),
                    "hint": "非当前账号可开启「自动续期」，或切到该账号使用一次"
                }));
            }
        }
        if a.has_snapshot {
            if let Some(age) = a.snapshot_age_ms {
                if age > 14 * 86_400_000 {
                    items.push(json!({
                        "kind": "stale", "severity": "warn", "key": a.key, "uid": a.uid, "nickname": a.nickname,
                        "title": format!("{name} 的快照已 {} 天未更新", age / 86_400_000),
                        "hint": "切到该账号并切回即可自动刷新快照"
                    }));
                }
            }
        }
    }
    if !is_workbuddy_running() {
        items.push(json!({
            "kind": "client_down", "severity": "info",
            "title": "WorkBuddy 客户端未在运行",
            "hint": "切换账号前请先启动客户端"
        }));
    }
    json!({ "items": items, "count": items.len(), "generatedAt": now_ms() })
}

// ── 「添加账号」：备份当前登录态 → 清本地登录态 → 重开登录页（不吊销服务端会话）──
pub fn prepare_login_page(vault: &Path) -> Result<Value, String> {
    let cur_key = current_account_key().unwrap_or_default();
    let snap = snapshot_current(vault).ok().map(|m| m.uid);
    let af = auth_file().ok_or_else(|| "未找到当前登录态文件".to_string())?;
    if is_workbuddy_running() { quit_workbuddy()?; }
    let trash = vault.join(".trash");
    std::fs::create_dir_all(&trash).ok();
    let dst = trash.join(format!("prep-login-{}.info", now_ms()));
    std::fs::rename(&af, &dst).map_err(|e| format!("移走登录态失败: {e}"))?;
    let _ = clean_auth_sidecars(af.parent(), "");
    let _ = launch_workbuddy();
    let short: String = cur_key.chars().take(8).collect();
    log_event(vault, "prepare_login", short.as_str(), true, None, 0, "已清本地登录态并重开登录页");
    Ok(json!({
        "ok": true,
        "backup": dst.to_string_lossy(),
        "snapshot": snap,
        "message": "已备份并清除本地登录态，客户端已重开登录页；请登录新账号，成功后点「保存当前登录态」。服务端会话未吊销，原账号不受影响。"
    }))
}

// ── 存储管理 ──
fn dir_usage(p: &Path, cap: usize) -> (u64, usize) {
    let mut total = 0u64;
    let mut files = 0usize;
    let mut stack = vec![p.to_path_buf()];
    while let Some(d) = stack.pop() {
        let Ok(rd) = std::fs::read_dir(&d) else { continue; };
        for e in rd.flatten() {
            files += 1;
            if files > cap { return (total, files); }
            let fp = e.path();
            if let Ok(m) = fp.metadata() {
                if m.is_dir() { stack.push(fp); } else { total += m.len(); }
            }
        }
    }
    (total, files)
}

pub fn storage_report(vault: &Path) -> Value {
    let mut snap_bytes = 0u64;
    let mut hist_bytes = 0u64;
    let mut trash_bytes = 0u64;
    let mut trash_count = 0usize;
    if let Ok(rd) = std::fs::read_dir(vault) {
        for e in rd.flatten() {
            let n = e.file_name().to_string_lossy().to_string();
            if n == ".trash" {
                if let Ok(td) = std::fs::read_dir(e.path()) {
                    for t in td.flatten() {
                        trash_count += 1;
                        trash_bytes += dir_usage(&t.path(), 20000).0;
                    }
                }
            } else if !n.starts_with('.') && e.path().is_dir() {
                snap_bytes += dir_usage(&e.path().join("snapshot"), 20000).0;
                hist_bytes += dir_usage(&e.path().join("history"), 20000).0;
            }
        }
    }
    let db = workbuddy_db_path().map(|p| std::fs::metadata(&p).map(|m| m.len()).unwrap_or(0)).unwrap_or(0);
    let (total, _) = dir_usage(vault, 200000);
    json!({
        "vaultBytes": snap_bytes, "historyBytes": hist_bytes,
        "trashBytes": trash_bytes, "trashCount": trash_count,
        "workbuddyDbBytes": db, "totalBytes": total,
    })
}

pub fn purge_trash(vault: &Path) -> Value {
    let trash = vault.join(".trash");
    let mut removed = 0usize;
    let mut bytes = 0u64;
    if let Ok(rd) = std::fs::read_dir(&trash) {
        for e in rd.flatten() {
            let p = e.path();
            let b = if p.is_dir() { dir_usage(&p, 50000).0 } else { std::fs::metadata(&p).map(|m| m.len()).unwrap_or(0) };
            let ok = if p.is_dir() { std::fs::remove_dir_all(&p).is_ok() } else { std::fs::remove_file(&p).is_ok() };
            if ok { removed += 1; bytes += b; }
        }
    }
    json!({"ok": true, "removed": removed, "bytes": bytes})
}

// ── 账号库导入导出（口令派生密钥 + AES-256-GCM）──
fn pass_key(pass: &str) -> [u8; 32] {
    wb_api::wb_enc::passphrase_key(pass)
}

pub fn export_vault(vault: &Path, pass: &str) -> Result<String, String> {
    if pass.trim().len() < 4 { return Err("口令至少 4 位".into()); }
    let mut accs = Vec::new();
    for a in list_accounts(vault) {
        if !a.has_snapshot { continue; }
        let p = vault.join(&a.key).join("snapshot").join("auth.info");
        if let Ok(s) = std::fs::read_to_string(&p) {
            accs.push(json!({"key": a.key, "uid": a.uid, "nickname": a.nickname, "auth": s}));
        }
    }
    let plain = json!({"format": "wb-account-hub-vault-v1", "exportedAt": now_ms(), "accounts": accs}).to_string();
    let env = wb_api::wb_enc::seal_inner(&plain, &pass_key(pass))?;
    serde_json::to_string(&env).map_err(|e| e.to_string())
}

pub fn import_vault(vault: &Path, pass: &str, blob: &str) -> Result<Value, String> {
    let env: Value = serde_json::from_str(blob.trim()).map_err(|e| format!("导入内容不是合法 JSON: {e}"))?;
    let plain = wb_api::wb_enc::decrypt_envelope(&env, &pass_key(pass))
        .map_err(|e| format!("解密失败（口令错误或文件损坏）: {e}"))?;
    let v: Value = serde_json::from_str(&plain).map_err(|e| format!("明文格式错误: {e}"))?;
    if v.get("format").and_then(|x| x.as_str()) != Some("wb-account-hub-vault-v1") {
        return Err("不是本工具导出的账号库格式".into());
    }
    let mut imported = 0usize;
    let mut skipped = 0usize;
    for a in v.get("accounts").and_then(|x| x.as_array()).cloned().unwrap_or_default() {
        let Some(key) = a.get("key").and_then(|x| x.as_str()) else { continue; };
        let Some(auth) = a.get("auth").and_then(|x| x.as_str()) else { continue; };
        let has_uid = serde_json::from_str::<Value>(auth).ok()
            .and_then(|v| v.get("account").and_then(|x| x.get("uid")).and_then(|x| x.as_str()).map(|s| !s.is_empty()))
            .unwrap_or(false);
        if !has_uid || key.contains('/') || key.contains('\\') || key.contains("..") { skipped += 1; continue; }
        let dst_dir = vault.join(key).join("snapshot");
        let dst = dst_dir.join("auth.info");
        if dst.exists() { skipped += 1; continue; }
        std::fs::create_dir_all(&dst_dir).map_err(|e| e.to_string())?;
        std::fs::write(&dst, auth).map_err(|e| e.to_string())?;
        imported += 1;
    }
    Ok(json!({"ok": true, "imported": imported, "skipped": skipped}))
}

// ── 前端错误落盘（排障用；>200KB 轮转清空）──
pub fn log_frontend_error(msg: &str) -> Value {
    let p = hub_data_dir().join("frontend-errors.log");
    if let Ok(m) = std::fs::metadata(&p) { if m.len() > 200_000 { let _ = std::fs::write(&p, ""); } }
    let line = format!("[{}] {}\n", now_ms(), msg.replace('\n', " | "));
    use std::io::Write;
    let ok = std::fs::OpenOptions::new().create(true).append(true).open(&p)
        .and_then(|mut f| f.write_all(line.as_bytes())).is_ok();
    json!({"ok": ok})
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn export_import_roundtrip() {
        let tmp = std::env::temp_dir().join(format!("hub-vault-test-{}", now_ms()));
        let vault = tmp.join("vault");
        let kd = vault.join("u1").join("snapshot");
        std::fs::create_dir_all(&kd).unwrap();
        std::fs::write(kd.join("auth.info"), r#"{"account":{"uid":"u1"},"auth":{"accessToken":"x","refreshToken":"y"}}"#).unwrap();
        // 手工构造（绕开 list_accounts 对当前登录环境的依赖）
        let plain = json!({"format":"wb-account-hub-vault-v1","exportedAt":1,"accounts":[{"key":"u1","uid":"u1","auth":"{\"account\":{\"uid\":\"u1\"}}"}]}).to_string();
        let env = wb_api::wb_enc::seal_inner(&plain, &pass_key("test-pass")).unwrap();
        let blob = serde_json::to_string(&env).unwrap();
        // 用另一个空 vault 导入
        let v2 = tmp.join("vault2");
        std::fs::create_dir_all(&v2).unwrap();
        let r = import_vault(&v2, "test-pass", &blob).unwrap();
        assert_eq!(r["imported"], json!(1));
        assert!(v2.join("u1").join("snapshot").join("auth.info").exists());
        // 错口令必须失败
        assert!(import_vault(&v2, "wrong-pass", &blob).is_err());
        let _ = std::fs::remove_dir_all(&tmp);
    }
}
