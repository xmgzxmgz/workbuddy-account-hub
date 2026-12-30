//! 导出 vault 全部账号的明文 token（离线解密 $wbEncrypted 信封）→ JSON 到 stdout。
//! 供 scripts/sync_qinglong_tokens.py 同步青龙签到配置使用；不发起任何网络请求。
use serde_json::{json, Value};

fn main() {
    let home = std::env::var("HOME").unwrap_or_default();
    let vault = format!("{home}/.workbuddy-account-hub/vault");
    let rd = match std::fs::read_dir(&vault) {
        Ok(r) => r,
        Err(e) => { eprintln!("读 vault 失败: {e}"); std::process::exit(1); }
    };
    let mut dirs: Vec<String> = rd.flatten()
        .filter(|e| e.path().is_dir())
        .filter_map(|e| e.file_name().to_str().map(|s| s.to_string()))
        .filter(|n| !n.starts_with('.'))
        .collect();
    dirs.sort();
    let mut out: Vec<Value> = Vec::new();
    let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();
    for d in dirs {
        let p = format!("{vault}/{d}/snapshot/auth.info");
        let Ok(s) = std::fs::read_to_string(&p) else { continue };
        let Ok(mut v) = serde_json::from_str::<Value>(&s) else { continue };
        wb_api::decrypt_envelope_fields(&mut v);
        let auth = v.get("auth").cloned().unwrap_or(Value::Null);
        let acc = v.get("account").cloned().unwrap_or(Value::Null);
        let at = auth.get("accessToken").and_then(|x| x.as_str()).unwrap_or("");
        let rt = auth.get("refreshToken").and_then(|x| x.as_str()).unwrap_or("");
        let uid = acc.get("uid").and_then(|x| x.as_str()).unwrap_or("");
        if at.is_empty() || rt.is_empty() || uid.is_empty() { continue; }
        if !seen.insert(uid.to_string()) { continue; }
        out.push(json!({
            "key": d,
            "uid": uid,
            "nickname": acc.get("nickname"),
            "phoneNumber": acc.get("phoneNumber"),
            "accessToken": at,
            "refreshToken": rt,
            "domain": auth.get("domain"),
        }));
    }
    println!("{}", serde_json::to_string(&out).unwrap());
}
