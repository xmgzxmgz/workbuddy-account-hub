//! v0.9.0：用量 / Token 统计。
//!
//! 本地源（默认，零网络）：`workbuddy.db` 的 `session_usage`（`used` = token 用量）
//! 联 `sessions`（`user_id` / `model` / `title`）→ 总览 / 按账号 / 按模型 / 按日趋势 / Top 会话。
//! 官方源（手动按钮触发）：billing 接口的 credit 明细（`wb_api::billing`）。

use super::*;
use chrono::{Local, TimeZone};
use std::collections::{BTreeMap, HashMap};

fn date_of(ms: i64) -> String {
    Local
        .timestamp_millis_opt(ms)
        .single()
        .map(|d| d.format("%Y-%m-%d").to_string())
        .unwrap_or_else(|| "?".into())
}

/// 本地 token 用量统计（近 `days` 天；只读数据库）。
pub fn usage_stats(vault: &Path, days: u32) -> Value {
    let Some(db) = workbuddy_db_path() else {
        return json!({ "ok": false, "error": "找不到 workbuddy.db" });
    };
    if !db.exists() {
        return json!({ "ok": false, "error": "workbuddy.db 不存在" });
    }
    let conn = match Connection::open_with_flags(&db, OpenFlags::SQLITE_OPEN_READ_ONLY) {
        Ok(c) => c,
        Err(e) => return json!({ "ok": false, "error": format!("打开数据库失败: {e}") }),
    };
    let _ = conn.execute("PRAGMA busy_timeout=4000", []);

    let days = days.clamp(1, 365) as i64;
    let now = now_ms() as i64;
    let since = now - days * 86_400_000;

    // uid → 昵称
    let mut nick: HashMap<String, String> = HashMap::new();
    for a in list_accounts(vault) {
        nick.insert(a.uid.clone(), a.nickname.unwrap_or_else(|| a.key.clone()));
    }

    let mut total_tokens: i64 = 0;
    let mut total_size: i64 = 0;
    let mut total_sessions: i64 = 0;
    let mut by_account: HashMap<String, (i64, i64)> = HashMap::new();
    let mut by_model: HashMap<String, (i64, i64)> = HashMap::new();
    let mut daily: BTreeMap<String, (i64, i64)> = BTreeMap::new();

    // 预置近 days 天的日期桶（含 0）
    for i in (0..days).rev() {
        let d = date_of(now - i * 86_400_000);
        daily.entry(d).or_insert((0, 0));
    }

    if let Ok(mut stmt) = conn.prepare(
        "SELECT COALESCE(s.user_id,''), COALESCE(s.model,'(未知)'), COALESCE(u.used,0), \
                COALESCE(u.size,0), COALESCE(u.updated_at, s.updated_at) \
         FROM session_usage u JOIN sessions s ON s.id = u.session_id \
         WHERE s.deleted_at IS NULL",
    ) {
        let rows = stmt.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, i64>(2)?,
                r.get::<_, i64>(3)?,
                r.get::<_, i64>(4)?,
            ))
        });
        if let Ok(rows) = rows {
            for (uid, model, used, size, ts) in rows.flatten() {
                if ts < since {
                    continue;
                }
                total_tokens += used;
                total_size += size;
                total_sessions += 1;
                let e = by_account.entry(uid).or_insert((0, 0));
                e.0 += used;
                e.1 += 1;
                let m = by_model.entry(model).or_insert((0, 0));
                m.0 += used;
                m.1 += 1;
                let d = daily.entry(date_of(ts)).or_insert((0, 0));
                d.0 += used;
                d.1 += 1;
            }
        }
    }

    let mut acc_list: Vec<Value> = by_account
        .into_iter()
        .map(|(uid, (tokens, sessions))| {
            json!({
                "uid": uid,
                "name": nick.get(&uid).cloned().unwrap_or_else(|| uid.chars().take(8).collect::<String>()),
                "tokens": tokens,
                "sessions": sessions,
            })
        })
        .collect();
    acc_list.sort_by(|a, b| b["tokens"].as_i64().cmp(&a["tokens"].as_i64()));

    let mut model_list: Vec<Value> = by_model
        .into_iter()
        .map(|(model, (tokens, sessions))| {
            json!({ "model": model, "tokens": tokens, "sessions": sessions })
        })
        .collect();
    model_list.sort_by(|a, b| b["tokens"].as_i64().cmp(&a["tokens"].as_i64()));

    let daily_list: Vec<Value> = daily
        .into_iter()
        .map(|(date, (tokens, sessions))| json!({ "date": date, "tokens": tokens, "sessions": sessions }))
        .collect();

    // Top 会话（token 用量最大）
    let mut top_sessions: Vec<Value> = Vec::new();
    if let Ok(mut stmt) = conn.prepare(
        "SELECT COALESCE(s.title,'(无标题)'), COALESCE(s.user_id,''), COALESCE(u.used,0), \
                COALESCE(s.model,'(未知)'), COALESCE(u.updated_at, s.updated_at) \
         FROM session_usage u JOIN sessions s ON s.id = u.session_id \
         WHERE s.deleted_at IS NULL ORDER BY u.used DESC LIMIT 12",
    ) {
        if let Ok(rows) = stmt.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, i64>(2)?,
                r.get::<_, String>(3)?,
                r.get::<_, i64>(4)?,
            ))
        }) {
            for (title, uid, used, model, ts) in rows.flatten() {
                top_sessions.push(json!({
                    "title": title,
                    "account": nick.get(&uid).cloned().unwrap_or_else(|| uid.chars().take(8).collect::<String>()),
                    "tokens": used,
                    "model": model,
                    "updatedAt": date_of(ts),
                }));
            }
        }
    }

    let total_all_sessions: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM sessions WHERE deleted_at IS NULL",
            [],
            |r| r.get(0),
        )
        .unwrap_or(0);

    json!({
        "ok": true,
        "days": days,
        "totalTokens": total_tokens,
        "totalSize": total_size,
        "usageSessions": total_sessions,
        "allSessions": total_all_sessions,
        "byAccount": acc_list,
        "byModel": model_list,
        "daily": daily_list,
        "topSessions": top_sessions,
        "generatedAt": now,
    })
}

/// 官方 billing 积分消耗（credit）——手动触发，逐账号只读查询，结果缓存。
pub fn official_usage_fetch(vault: &Path, days: u32) -> Value {
    let days = days.clamp(1, 90) as i64;
    let accounts = list_accounts(vault);
    let mut acc_out: Vec<Value> = Vec::new();
    let mut by_model: HashMap<String, f64> = HashMap::new();
    let mut daily: BTreeMap<String, f64> = BTreeMap::new();
    let mut total_credit = 0.0f64;
    let mut total_requests = 0i64;
    let mut ok_count = 0usize;

    for a in &accounts {
        if !a.has_snapshot {
            continue;
        }
        let p = vault.join(&a.key).join("snapshot").join("auth.info");
        let Ok(s) = std::fs::read_to_string(&p) else { continue };
        let Ok(mut v) = serde_json::from_str::<Value>(&s) else { continue };
        wb_api::decrypt_envelope_fields(&mut v);
        let token = v
            .get("auth")
            .and_then(|x| x.get("accessToken"))
            .and_then(|x| x.as_str())
            .unwrap_or("")
            .to_string();
        let domain = v
            .get("auth")
            .and_then(|x| x.get("domain"))
            .and_then(|x| x.as_str())
            .unwrap_or("")
            .to_string();
        let uid = v
            .get("account")
            .and_then(|x| x.get("uid"))
            .and_then(|x| x.as_str())
            .unwrap_or(&a.uid)
            .to_string();
        if token.is_empty() {
            acc_out.push(json!({"uid": uid, "name": a.nickname, "error": "快照无 token"}));
            continue;
        }
        if let Some(left) = wb_api::at_exp_left_ms(&token) {
            if left <= 0 {
                acc_out.push(json!({"uid": uid, "name": a.nickname, "error": "accessToken 已过期"}));
                continue;
            }
        }
        let resp = wb_api::billing::fetch_request_usage(&token, &uid, &domain, days);
        if resp.get("ok").and_then(|x| x.as_bool()) != Some(true) {
            let err = resp
                .get("error")
                .and_then(|x| x.as_str())
                .unwrap_or("未知错误")
                .to_string();
            acc_out.push(json!({"uid": uid, "name": a.nickname, "error": err}));
            continue;
        }
        let rows = resp
            .get("rows")
            .and_then(|x| x.as_array())
            .cloned()
            .unwrap_or_default();
        let mut acc_credit = 0.0f64;
        let mut acc_requests = 0i64;
        for r in rows {
            let credit = r
                .get("credit")
                .and_then(|c| c.as_f64())
                .unwrap_or(0.0)
                .max(0.0);
            let model = r
                .get("model")
                .and_then(|m| m.as_str())
                .unwrap_or("(未知)")
                .to_string();
            let ts_str = r
                .get("requestTime")
                .or_else(|| r.get("request_time"))
                .and_then(|t| t.as_str())
                .unwrap_or("");
            let day = ts_str.chars().take(10).collect::<String>();
            acc_credit += credit;
            acc_requests += 1;
            *by_model.entry(model).or_insert(0.0) += credit;
            if day.len() == 10 {
                *daily.entry(day).or_insert(0.0) += credit;
            }
        }
        total_credit += acc_credit;
        total_requests += acc_requests;
        ok_count += 1;
        acc_out.push(json!({
            "uid": uid,
            "name": a.nickname,
            "credit": acc_credit,
            "requests": acc_requests,
        }));
    }

    let mut model_list: Vec<Value> = by_model
        .into_iter()
        .map(|(m, c)| json!({"model": m, "credit": c}))
        .collect();
    model_list.sort_by(|a, b| b["credit"].as_f64().partial_cmp(&a["credit"].as_f64()).unwrap_or(std::cmp::Ordering::Equal));

    let result = json!({
        "ok": ok_count > 0,
        "fetchedAt": now_ms(),
        "days": days,
        "totalCredit": total_credit,
        "totalRequests": total_requests,
        "okAccounts": ok_count,
        "accounts": acc_out,
        "byModel": model_list,
        "daily": daily.into_iter().map(|(d, c)| json!({"date": d, "credit": c})).collect::<Vec<_>>(),
    });
    // 缓存（供诊断 / 下次秒开）
    if ok_count > 0 {
        let cache = home().join(".workbuddy-account-hub");
        let _ = std::fs::create_dir_all(&cache);
        let _ = std::fs::write(
            cache.join("usage_official_cache.json"),
            serde_json::to_string_pretty(&result).unwrap_or_default(),
        );
    }
    result
}
