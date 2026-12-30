//! v0.9.0：OAuth 扫码登录——会话管理 + 快照入库。
//!
//! 流程与 workbuddy-shift 0.10.4 `modules/oauth.rs` 一致：
//!   start → 返回 qrContent（官方 authUrl，前端渲染成二维码）
//!   poll  → 每 2s 轮询 /auth/token，拿到 accessToken 后拉 /login/account，
//!           写入 vault/<uid>/snapshot/auth.info（规范化 lastLogin / displayName）。
//!
//! 只写 vault 快照，不碰本机实况登录态（切换仍走既有 switch 链路）。
//! 不调用任何 refresh 接口，不会吊销任何已有账号的登录态。

use super::*;
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};

struct OAuthSession {
    expected: Option<String>,
    cn: bool,
    state: String,
    expires_at_ms: i64,
    done: bool,
    result: Option<Value>,
    error: Option<String>,
}

const OAUTH_TIMEOUT_MS: i64 = 600_000;

fn sessions() -> &'static Mutex<HashMap<String, OAuthSession>> {
    static S: OnceLock<Mutex<HashMap<String, OAuthSession>>> = OnceLock::new();
    S.get_or_init(|| Mutex::new(HashMap::new()))
}

/// 发起扫码登录：向官方申请 state，返回登录 id 与二维码内容。
pub fn oauth_login_start(cn: bool) -> Result<Value, String> {
    oauth_start_for(cn, None)
}

pub fn oauth_start_for(cn: bool, expected: Option<String>) -> Result<Value, String> {
    let st = wb_api::oauth::oauth_start_state(cn)?;
    let state = st["state"].as_str().unwrap_or("").to_string();
    let auth_url = st["authUrl"].as_str().unwrap_or("").to_string();
    if state.is_empty() || auth_url.is_empty() {
        return Err("官方未返回 state / authUrl".into());
    }
    let login_id = format!("wb_{}", uuid::Uuid::new_v4().simple());
    let expires_at_ms = now_ms() as i64 + OAUTH_TIMEOUT_MS;
    sessions()
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .insert(
            login_id.clone(),
            OAuthSession {
                expected,
                cn,
                state,
                expires_at_ms,
                done: false,
                result: None,
                error: None,
            },
        );
    Ok(json!({
        "loginId": login_id,
        "qrContent": auth_url,
        "expiresIn": OAUTH_TIMEOUT_MS / 1000,
    }))
}

/// 轮询一次：未扫码返回 `{done:false}`；成功后写 vault 快照并返回账号信息。
pub fn oauth_login_poll(login_id: &str) -> Value {
    let (cn, state) = {
        let mut g = sessions().lock().unwrap_or_else(|e| e.into_inner());
        let Some(s) = g.get_mut(login_id) else {
            return json!({ "done": true, "error": "登录请求不存在（可能已取消或重启）" });
        };
        if s.done {
            return json!({ "done": true, "result": s.result.clone(), "error": s.error.clone() });
        }
        if now_ms() as i64 > s.expires_at_ms {
            s.done = true;
            s.error = Some("二维码已过期，请重新生成".into());
            return json!({ "done": true, "error": s.error });
        }
        (s.cn, s.state.clone())
    };

    let resp = wb_api::oauth::oauth_poll_token(cn, &state);
    if resp.get("ready").and_then(|v| v.as_bool()) != Some(true) {
        return json!({
            "done": false,
            "transient": resp.get("transient").cloned().unwrap_or(json!(false)),
        });
    }
    let data = resp.get("data").cloned().unwrap_or(Value::Null);
    let access = data
        .get("accessToken")
        .or_else(|| data.get("access_token"))
        .and_then(|t| t.as_str())
        .unwrap_or("")
        .to_string();
    if access.is_empty() {
        return json!({ "done": true, "error": "token 响应缺少 accessToken" });
    }
    let domain = data
        .get("domain")
        .and_then(|d| d.as_str())
        .unwrap_or("")
        .to_string();

    let profile = wb_api::oauth::oauth_fetch_account(cn, &state, &access, &domain);
    let uid = profile
        .get("uid")
        .and_then(|u| u.as_str())
        .unwrap_or("")
        .to_string();
    if uid.is_empty() {
        let msg = "已拿到 token 但拉取账号信息失败（uid 缺失），请重试".to_string();
        let mut g = sessions().lock().unwrap_or_else(|e| e.into_inner());
        if let Some(s) = g.get_mut(login_id) {
            s.done = true;
            s.error = Some(msg.clone());
        }
        return json!({ "done": true, "error": msg });
    }

    // Check cancellation and the full identity immediately before committing.
    let mut guard = sessions().lock().unwrap_or_else(|e| e.into_inner());
    let Some(session) = guard.get_mut(login_id) else {
        return json!({"done":true,"error":"已取消"});
    };
    if session.done || now_ms() as i64 > session.expires_at_ms {
        return json!({"done":true,"error":"登录请求已结束"});
    }
    session.done = true;
    let Some(key) = checked_key(&profile, session.expected.as_deref()) else {
        return json!({"done":true,"mismatch":true});
    };
    let vault = vault_dir();
    let added = match save_oauth_snapshot(&vault, &uid, &profile, &data, &domain, cn) {
        Ok(a) => a,
        Err(e) => {
            session.error = Some(e.clone());
            return json!({ "done": true, "error": e });
        }
    };
    // A newly authenticated identity must not inherit an old denial/cooldown.
    record_probe(&vault, &key, &json!({"state":"ok","http_status":200}));
    let nickname = profile
        .get("nickname")
        .and_then(|n| n.as_str())
        .unwrap_or("")
        .to_string();
    let phone = profile
        .get("phoneNumber")
        .and_then(|p| p.as_str())
        .unwrap_or("")
        .to_string();
    let short: String = uid.chars().take(8).collect();
    log_event(
        &vault,
        "oauth_login",
        &short,
        true,
        None,
        0,
        if added { "新账号已入库" } else { "已有账号已更新" },
    );

    let result = json!({
        "uid": uid,
        "nickname": nickname,
        "phoneNumber": phone,
        "key": key,
        "added": added,
    });
    session.result = Some(result.clone());
    json!({ "done": true, "result": result })
}

pub fn oauth_login_cancel(login_id: &str) -> Value {
    sessions()
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .remove(login_id);
    json!({ "ok": true })
}

/// 时间戳归一（秒/毫秒 → 毫秒）。
fn oauth_ts(v: Option<&Value>) -> Option<i64> {
    let v = v?;
    let n = v
        .as_i64()
        .or_else(|| v.as_f64().map(|f| f as i64))
        .or_else(|| v.as_str().and_then(|s| s.trim().parse::<i64>().ok()))?;
    Some(if n.abs() < 10_000_000_000 {
        n * 1000
    } else {
        n
    })
}

/// 把扫码得到的凭据写成 vault 快照（合并 allAccounts，归一 lastLogin / displayName）。
fn checked_key(profile: &Value, expected: Option<&str>) -> Option<String> {
    let uid = profile["uid"].as_str()?;
    if uid.trim().is_empty() || uid.contains('@') || uid != uid.trim() { return None; }
    if !profile["enterpriseId"].is_null() && !profile["enterpriseId"].is_string() { return None; }
    let key = key_of_account(profile)?;
    if key.contains(['/', '\\', '\0', ':']) || matches!(key.as_str(), "." | "..")
        || expected.is_some_and(|k| k != key) { return None; }
    Some(key)
}

/// 返回 true = 新账号（此前无快照目录），false = 更新已有账号。
fn save_oauth_snapshot(
    vault: &Path,
    uid: &str,
    profile: &Value,
    token_data: &Value,
    domain: &str,
    _cn: bool,
) -> Result<bool, String> {
    let key = checked_key(profile, None).ok_or("无效账户")?;
    let dir = vault.join(&key).join("snapshot");
    std::fs::create_dir_all(&dir).map_err(|e| format!("创建快照目录失败: {e}"))?;
    let path = dir.join("auth.info");
    let existed = path.exists();
    let now = now_ms() as i64;

    let mut account_obj = profile.as_object().cloned().unwrap_or_default();
    account_obj.insert("uid".into(), json!(uid));
    account_obj.insert("lastLogin".into(), json!(true));
    // displayName 归一（5.13.2 要求 string|null）
    let dn_ok = matches!(
        account_obj.get("displayName"),
        Some(Value::String(_)) | Some(Value::Null)
    );
    if !dn_ok {
        let nn = account_obj
            .get("nickname")
            .and_then(|n| n.as_str())
            .map(|s| s.to_string());
        account_obj.insert(
            "displayName".into(),
            match nn {
                Some(s) => json!(s),
                None => Value::Null,
            },
        );
    }
    let account = Value::Object(account_obj);

    let mut auth = json!({
        "accessToken": token_data.get("accessToken").cloned()
            .or_else(|| token_data.get("access_token").cloned()).unwrap_or(Value::Null),
        "refreshToken": token_data.get("refreshToken").cloned()
            .or_else(|| token_data.get("refresh_token").cloned()).unwrap_or(Value::Null),
        "tokenType": token_data.get("tokenType").cloned()
            .or_else(|| token_data.get("token_type").cloned()).unwrap_or(json!("Bearer")),
        "domain": domain,
        "lastRefreshTime": now,
    });
    if let Some(v) = oauth_ts(token_data.get("expiresAt").or_else(|| token_data.get("expires_at"))) {
        auth["expiresAt"] = json!(v);
    }
    if let Some(v) =
        oauth_ts(token_data.get("refreshExpiresAt").or_else(|| token_data.get("refresh_expires_at")))
    {
        auth["refreshExpiresAt"] = json!(v);
    }
    if let Some(v) = token_data.get("expiresIn").and_then(|x| x.as_i64()) {
        auth["expiresIn"] = json!(v);
    }
    if let Some(v) = token_data
        .get("refreshExpiresIn")
        .or_else(|| token_data.get("refresh_expires_in"))
        .and_then(|x| x.as_i64())
    {
        auth["refreshExpiresIn"] = json!(v);
    }
    if let Some(v) = token_data.get("scope") {
        auth["scope"] = v.clone();
    }

    // allAccounts：vault 全部快照的并集 + 新账号
    let mut all = collect_vault_accounts(vault);
    all.retain(|a| key_of_account(a).as_ref() != Some(&key));
    all.push(account.clone());
    for a in all.iter_mut() {
        let is_target = key_of_account(a).as_ref() == Some(&key);
        if let Some(o) = a.as_object_mut() {
            o.insert("lastLogin".into(), json!(is_target));
            let ok = matches!(
                o.get("displayName"),
                Some(Value::String(_)) | Some(Value::Null)
            );
            if !ok {
                let nn = o
                    .get("nickname")
                    .and_then(|n| n.as_str())
                    .map(|s| s.to_string());
                o.insert(
                    "displayName".into(),
                    match nn {
                        Some(s) => json!(s),
                        None => Value::Null,
                    },
                );
            }
        }
    }

    // 保留原有快照里的其它顶层字段（如有）
    let mut doc = json!({
        "account": account,
        "accounts": [account],
        "allAccounts": all,
        "auth": auth,
    });
    if existed {
        let old: Value = serde_json::from_slice(&std::fs::read(&path).map_err(|_| "旧快照不可读")?)
            .map_err(|_| "旧快照格式不正确")?;
        let sealed = old["auth"]["accessToken"].is_object() || old["auth"]["refreshToken"].is_object();
        if sealed && (!wb_api::at_rest_seal_ready() || !wb_api::seal_sensitive_fields(&mut doc).1.is_empty()) {
            return Err("无法保持原登录快照的加密格式，未覆盖".into());
        }
    }
    let s = serde_json::to_string_pretty(&doc).map_err(|e| e.to_string())?;
    if existed {
        let history = vault.join(&key).join("history").join(now_ms().to_string());
        std::fs::create_dir_all(&history).map_err(|_| "无法建立备份目录")?;
        std::fs::copy(&path, history.join("auth.info")).map_err(|_| "无法备份旧快照")?;
    }
    write_atomic(&path, &s).map_err(|e| format!("写入快照失败: {e}"))?;
    Ok(!existed)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn oauth_ts_normalizes_seconds_and_millis() {
        assert_eq!(oauth_ts(Some(&json!(1700000000))), Some(1_700_000_000_000));
        assert_eq!(oauth_ts(Some(&json!(1700000000000i64))), Some(1_700_000_000_000));
        assert_eq!(oauth_ts(None), None);
    }

    #[test]
    fn save_snapshot_merges_allaccounts_and_normalizes() {
        let tmp = std::env::temp_dir().join(format!("hub-oauth-test-{}", now_ms()));
        let vault = tmp.join("vault");
        // 预置另一个账号快照
        let d = vault.join("u-old").join("snapshot");
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(
            d.join("auth.info"),
            json!({
                "account": {"uid": "u-old", "nickname": "旧号", "lastLogin": true},
                "auth": {"accessToken": "x", "refreshToken": "y"}
            })
            .to_string(),
        )
        .unwrap();

        let profile = json!({"uid": "u-new", "nickname": "新号", "phoneNumber": "13800000000"});
        let token = json!({
            "accessToken": "AT", "refreshToken": "RT", "domain": "www.workbuddy.cn",
            "expiresAt": 1700000000000i64, "refreshExpiresAt": 1700000000000i64
        });
        let added = save_oauth_snapshot(&vault, "u-new", &profile, &token, "www.workbuddy.cn", true)
            .unwrap();
        assert!(added);
        let doc: Value =
            serde_json::from_str(&std::fs::read_to_string(vault.join("u-new/snapshot/auth.info")).unwrap())
                .unwrap();
        assert_eq!(doc["account"]["uid"], json!("u-new"));
        assert_eq!(doc["account"]["displayName"], json!("新号"));
        assert_eq!(doc["allAccounts"].as_array().unwrap().len(), 2);
        let old = doc["allAccounts"]
            .as_array()
            .unwrap()
            .iter()
            .find(|a| a["uid"] == json!("u-old"))
            .unwrap();
        assert_eq!(old["lastLogin"], json!(false));
        assert_eq!(doc["auth"]["accessToken"], json!("AT"));

        // 再次保存 → added=false
        let added2 = save_oauth_snapshot(&vault, "u-new", &profile, &token, "www.workbuddy.cn", true)
            .unwrap();
        assert!(!added2);
        let org = json!({"uid":"u-new","enterpriseId":"org"});
        assert_eq!(checked_key(&org, Some("u-new")), None);
        assert_eq!(checked_key(&profile, Some("u-new@org")), None);
        assert_eq!(checked_key(&org, Some("u-new@org")).as_deref(), Some("u-new@org"));
        assert_eq!(checked_key(&json!({"uid":"../bad"}),None),None);
        assert!(save_oauth_snapshot(&vault,"u-new",&org,&token,"www.workbuddy.cn",true).unwrap());
        assert!(vault.join("u-new@org/snapshot/auth.info").is_file());
        assert!(vault.join("u-new/history").read_dir().unwrap().next().is_some());
        let _ = std::fs::remove_dir_all(&tmp);
    }
}
