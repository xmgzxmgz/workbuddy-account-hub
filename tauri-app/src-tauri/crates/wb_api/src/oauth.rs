//! OAuth 扫码登录（对照 workbuddy-shift 0.10.4 的 modules/oauth.rs 流程）。
//!
//! 流程（国内版 endpoint `https://www.codebuddy.cn`，国际版 `https://www.workbuddy.ai`；
//! 前缀均为 `/v2/plugin`）：
//!   1. `POST /auth/state?platform=workbuddy` → `{ data: { state, authUrl } }`
//!   2. 前端把 `authUrl` 渲染成二维码，用户用官方 App 扫码确认
//!   3. 轮询 `GET /auth/token?state=<state>` → `code 0/200` 且 `data.accessToken` 非空即完成
//!   4. `GET /login/account?state=<state>`（Bearer token + X-Domain）→ 账号资料
//!
//! 纯新增会话：不发 refresh、不触碰本机登录态。

use serde_json::{json, Value};

const CN_ENDPOINT: &str = "https://www.codebuddy.cn";
const AI_ENDPOINT: &str = "https://www.workbuddy.ai";
const API_PREFIX: &str = "/v2/plugin";

fn endpoint(cn: bool) -> (&'static str, &'static str) {
    if cn {
        (CN_ENDPOINT, "workbuddy")
    } else {
        (AI_ENDPOINT, "workbuddy-ai")
    }
}

/// 申请一个登录 state，返回 `{ state, authUrl, platform }`。
pub fn oauth_start_state(cn: bool) -> Result<Value, String> {
    let (ep, platform) = endpoint(cn);
    let url = format!("{ep}{API_PREFIX}/auth/state?platform={platform}");
    let resp = crate::make_client()
        .post(&url)
        .header("Content-Type", "application/json")
        .header("Accept", "application/json")
        .body("{}")
        .send()
        .map_err(|e| format!("申请登录二维码失败（网络）: {e}"))?;
    let status = resp.status().as_u16();
    let text = resp.text().unwrap_or_default();
    let v: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
    let data = v.get("data").cloned().unwrap_or(Value::Null);
    let state = data
        .get("state")
        .and_then(|s| s.as_str())
        .unwrap_or("")
        .to_string();
    if state.is_empty() {
        let snippet: String = text.chars().take(200).collect();
        return Err(format!("申请登录 state 失败（HTTP {status}）: {snippet}"));
    }
    let auth_url = data
        .get("authUrl")
        .or_else(|| data.get("auth_url"))
        .or_else(|| data.get("url"))
        .and_then(|u| u.as_str())
        .map(|s| s.to_string())
        .unwrap_or_else(|| format!("{ep}/login?state={state}"));
    Ok(json!({
        "state": state,
        "authUrl": auth_url,
        "platform": platform,
        "endpoint": ep,
    }))
}

/// 轮询一次 token 接口。
/// 返回 `{ ready: false }`（未扫码）或 `{ ready: true, data: {...} }`（已拿到 token）。
pub fn oauth_poll_token(cn: bool, state: &str) -> Value {
    let (ep, _) = endpoint(cn);
    let url = format!("{ep}{API_PREFIX}/auth/token?state={state}");
    let resp = match crate::make_client()
        .get(&url)
        .header("Accept", "application/json")
        .send()
    {
        Ok(r) => r,
        Err(e) => return json!({ "ready": false, "transient": true, "message": e.to_string() }),
    };
    let status = resp.status().as_u16();
    let text = resp.text().unwrap_or_default();
    let v: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
    let code = v.get("code").and_then(|c| c.as_i64()).unwrap_or(-1);
    if code != 0 && code != 200 {
        return json!({ "ready": false, "http": status, "code": code });
    }
    let data = v.get("data").cloned().unwrap_or(Value::Null);
    let token = data
        .get("accessToken")
        .or_else(|| data.get("access_token"))
        .and_then(|t| t.as_str())
        .unwrap_or("")
        .to_string();
    if token.is_empty() {
        return json!({ "ready": false });
    }
    json!({ "ready": true, "data": data })
}

/// 用刚拿到的 accessToken 拉账号资料（昵称 / 手机号 / uid 等）。
pub fn oauth_fetch_account(cn: bool, state: &str, token: &str, domain: &str) -> Value {
    let (ep, _) = endpoint(cn);
    let url = format!("{ep}{API_PREFIX}/login/account?state={state}");
    let mut req = crate::make_client()
        .get(&url)
        .header("Authorization", format!("Bearer {token}"))
        .header("Accept", "application/json");
    if !domain.is_empty() {
        req = req.header("X-Domain", domain);
    }
    match req.send() {
        Ok(r) => {
            let text = r.text().unwrap_or_default();
            let v: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
            v.get("data").cloned().unwrap_or(v)
        }
        Err(_) => Value::Null,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn endpoint_switch() {
        assert_eq!(endpoint(true), ("https://www.codebuddy.cn", "workbuddy"));
        assert_eq!(endpoint(false), ("https://www.workbuddy.ai", "workbuddy-ai"));
    }
}
