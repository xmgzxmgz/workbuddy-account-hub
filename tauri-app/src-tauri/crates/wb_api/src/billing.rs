//! 官方请求用量（billing 接口）——对照 workbuddy-shift `official_usage` 的取数方式。
//!
//! 国内：`POST https://www.workbuddy.cn/billing/meter/get-user-request-usage`
//! 国际：`POST https://www.workbuddy.ai/billing/meter/get-user-request-usage`
//!
//! 请求头与用户中心一致：Authorization / X-User-Id / X-Domain / X-Client-Platform: web /
//! Origin / Referer。**只读查询，不刷新 token、不写任何文件。**

use serde_json::{json, Value};

fn usage_endpoint(domain: &str) -> &'static str {
    let d = domain.trim().to_ascii_lowercase();
    if d.contains("workbuddy.ai") || d.contains("codebuddy.ai") {
        "https://www.workbuddy.ai"
    } else {
        "https://www.workbuddy.cn"
    }
}

/// 取某账号近 `days` 天（含今天）的官方请求用量明细（单页 3000 条）。
/// 返回 `{ ok, rows: [...], rawLen, total, error }`。
pub fn fetch_request_usage(token: &str, uid: &str, domain: &str, days: i64) -> Value {
    use chrono::{Duration, Local};
    let ep = usage_endpoint(domain);
    let url = format!("{ep}/billing/meter/get-user-request-usage");
    let end = Local::now().date_naive();
    let start = end - Duration::days(days.max(1) - 1);
    let body = json!({
        "startTime": format!("{start} 00:00:00"),
        "endTime": format!("{end} 23:59:59"),
        "pageNum": 1,
        "pageSize": 3000,
    });
    let mut req = crate::make_client()
        .post(&url)
        .header("Content-Type", "application/json")
        .header("Accept", "application/json, text/plain, */*")
        .header("Authorization", format!("Bearer {token}"))
        .header("X-User-Id", uid)
        .header("X-Client-Platform", "web")
        .header("Origin", ep)
        .header("Referer", format!("{ep}/profile/plans-usage"));
    if !domain.is_empty() {
        req = req.header("X-Domain", domain);
    }
    let resp = match req.body(body.to_string()).send() {
        Ok(r) => r,
        Err(e) => {
            return json!({ "ok": false, "error": format!("网络错误: {e}"), "rows": [] });
        }
    };
    let status = resp.status().as_u16();
    let text = resp.text().unwrap_or_default();
    let v: Value = match serde_json::from_str(&text) {
        Ok(v) => v,
        Err(_) => {
            return json!({
                "ok": false, "http": status,
                "error": format!("响应非 JSON（HTTP {status}）: {}", text.chars().take(120).collect::<String>()),
                "rows": []
            });
        }
    };
    let code = v.get("code").and_then(|c| c.as_i64()).unwrap_or(-1);
    if code != 0 && code != 200 {
        let msg = v
            .get("message")
            .or_else(|| v.get("msg"))
            .and_then(|m| m.as_str())
            .unwrap_or("")
            .to_string();
        return json!({
            "ok": false, "http": status, "code": code,
            "error": format!("官方返回 code={code}{}", if msg.is_empty() { String::new() } else { format!("：{msg}") }),
            "rows": []
        });
    }
    let data = v.get("data").cloned().unwrap_or(Value::Null);
    let rows = data
        .get("data")
        .and_then(|d| d.as_array())
        .cloned()
        .unwrap_or_default();
    json!({
        "ok": true,
        "rows": rows,
        "rawLen": rows.len(),
        "total": data.get("total").cloned().unwrap_or(Value::Null),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn endpoint_by_domain() {
        assert_eq!(usage_endpoint("www.workbuddy.cn"), "https://www.workbuddy.cn");
        assert_eq!(usage_endpoint("www.workbuddy.ai"), "https://www.workbuddy.ai");
        assert_eq!(usage_endpoint("codebuddy.ai"), "https://www.workbuddy.ai");
        assert_eq!(usage_endpoint(""), "https://www.workbuddy.cn");
    }
}
