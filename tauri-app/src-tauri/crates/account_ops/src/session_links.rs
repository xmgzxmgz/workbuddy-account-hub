//! v0.9.0：会话关联（在 workbuddy-shift 0.10.x `session_link` 概念上的轻量落地）。
//!
//! 场景：同一个会话在多个账号下各有一份副本（如「复制会话」后的两台账号），
//! 但复制之后各自继续对话，副本会各自演化。本模块：
//!   - 扫描「跨账号、同标题」的会话副本候选（`session_links_scan`）
//!   - 把候选固化为关联组（`session_links_create`，存 `vault/session_links.json`）
//!   - 查看组内各成员状态（`session_links_list`：updated_at / token 用量 / 谁落后）
//!   - 一键同步（`session_links_sync`：以最新成员为源，把 sessions 元数据 + usage 复制到落后成员）
//!
//! 与 shift 的完整实现相比：不做正文级内容 diff / 预览凭据 / 跨进程锁，只在
//! 数据库元数据 + usage 层同步（副本已由复制链路生成）。写前自动备份 workbuddy.db。

use super::*;
use std::collections::HashMap;

fn links_file(vault: &Path) -> PathBuf {
    vault.join("session_links.json")
}

fn load_links(vault: &Path) -> Vec<Value> {
    let Ok(s) = std::fs::read_to_string(links_file(vault)) else {
        return Vec::new();
    };
    let Ok(v) = serde_json::from_str::<Value>(&s) else {
        return Vec::new();
    };
    v.get("groups")
        .and_then(|g| g.as_array())
        .cloned()
        .unwrap_or_default()
}

fn save_links(vault: &Path, groups: &[Value]) -> Result<(), String> {
    let doc = json!({ "version": 1, "groups": groups, "updatedAt": now_ms() });
    let s = serde_json::to_string_pretty(&doc).map_err(|e| e.to_string())?;
    write_atomic(&links_file(vault), &s).map_err(|e| format!("保存关联组失败: {e}"))
}

fn nick_map(vault: &Path) -> HashMap<String, String> {
    let mut m = HashMap::new();
    for a in list_accounts(vault) {
        m.insert(a.uid.clone(), a.nickname.unwrap_or_else(|| a.key.clone()));
    }
    m
}

/// 扫描候选：跨账号、同标题（custom_title 优先）且各账号取最新一条。
pub fn session_links_scan(vault: &Path) -> Value {
    let Some(db) = workbuddy_db_path() else {
        return json!({"ok": false, "error": "找不到 workbuddy.db"});
    };
    let Ok(conn) = Connection::open_with_flags(&db, OpenFlags::SQLITE_OPEN_READ_ONLY) else {
        return json!({"ok": false, "error": "打开 workbuddy.db 失败"});
    };
    let _ = conn.execute("PRAGMA busy_timeout=4000", []);

    // 已关联的 session id 排除
    let mut linked: std::collections::HashSet<String> = std::collections::HashSet::new();
    for g in load_links(vault) {
        if let Some(ms) = g.get("members").and_then(|m| m.as_array()) {
            for m in ms {
                if let Some(sid) = m.get("sessionId").and_then(|s| s.as_str()) {
                    linked.insert(sid.to_string());
                }
            }
        }
    }

    let names = nick_map(vault);
    // title → uid → (sessionId, updatedAt)
    let mut by_title: HashMap<String, HashMap<String, (String, i64)>> = HashMap::new();
    if let Ok(mut stmt) = conn.prepare(
        "SELECT id, COALESCE(user_id,''), COALESCE(NULLIF(custom_title,''), title, ''), updated_at \
         FROM sessions WHERE deleted_at IS NULL AND COALESCE(NULLIF(custom_title,''), title, '') <> ''",
    ) {
        if let Ok(rows) = stmt.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, i64>(3)?,
            ))
        }) {
            for (id, uid, title, ts) in rows.flatten() {
                if linked.contains(&id) || uid.is_empty() {
                    continue;
                }
                let e = by_title
                    .entry(title)
                    .or_default()
                    .entry(uid)
                    .or_insert((id.clone(), ts));
                if ts > e.1 {
                    *e = (id, ts);
                }
            }
        }
    }

    let mut cands: Vec<Value> = Vec::new();
    for (title, m) in by_title {
        if m.len() < 2 {
            continue;
        }
        let mut members: Vec<Value> = Vec::new();
        for (uid, (sid, ts)) in &m {
            let used: i64 = conn
                .query_row(
                    "SELECT COALESCE(used,0) FROM session_usage WHERE session_id = ?1",
                    [sid.as_str()],
                    |r| r.get(0),
                )
                .unwrap_or(0);
            members.push(json!({
                "uid": uid,
                "name": names.get(uid).cloned().unwrap_or_else(|| uid.chars().take(8).collect::<String>()),
                "sessionId": sid,
                "updatedAt": ts,
                "used": used,
            }));
        }
        members.sort_by(|a, b| b["updatedAt"].as_i64().cmp(&a["updatedAt"].as_i64()));
        cands.push(json!({ "title": title, "members": members }));
    }
    cands.sort_by(|a, b| a["title"].as_str().cmp(&b["title"].as_str()));
    cands.truncate(50);
    json!({ "ok": true, "candidates": cands, "count": cands.len() })
}

/// 把同标题候选固化为关联组。
pub fn session_links_create(vault: &Path, title: &str) -> Result<Value, String> {
    let title = title.trim();
    if title.is_empty() {
        return Err("标题为空".into());
    }
    let scan = session_links_scan(vault);
    let cand = scan
        .get("candidates")
        .and_then(|c| c.as_array())
        .and_then(|arr| arr.iter().find(|c| c["title"].as_str() == Some(title)))
        .cloned()
        .ok_or_else(|| format!("未找到标题为「{title}」的跨账号会话副本"))?;
    let members = cand.get("members").cloned().unwrap_or(json!([]));
    let id = format!("link_{}", &uuid::Uuid::new_v4().simple().to_string()[..12]);
    let group = json!({
        "id": id,
        "title": title,
        "createdAt": now_ms(),
        "members": members,
    });
    let mut groups = load_links(vault);
    groups.push(group.clone());
    save_links(vault, &groups)?;
    Ok(group)
}

/// 列出关联组 + 每个成员的最新状态（updated_at / used / 是否落后）。
pub fn session_links_list(vault: &Path) -> Value {
    let Some(db) = workbuddy_db_path() else {
        return json!({"ok": false, "error": "找不到 workbuddy.db"});
    };
    let Ok(conn) = Connection::open_with_flags(&db, OpenFlags::SQLITE_OPEN_READ_ONLY) else {
        return json!({"ok": false, "error": "打开 workbuddy.db 失败"});
    };
    let _ = conn.execute("PRAGMA busy_timeout=4000", []);
    let names = nick_map(vault);
    let mut out: Vec<Value> = Vec::new();
    for g in load_links(vault) {
        let gid = g.get("id").cloned().unwrap_or(Value::Null);
        let mut members_out: Vec<Value> = Vec::new();
        let mut latest_ts: i64 = -1;
        if let Some(ms) = g.get("members").and_then(|m| m.as_array()) {
            for m in ms {
                let uid = m.get("uid").and_then(|x| x.as_str()).unwrap_or("").to_string();
                let sid = m
                    .get("sessionId")
                    .and_then(|x| x.as_str())
                    .unwrap_or("")
                    .to_string();
                let row: Option<(i64, String)> = conn
                    .query_row(
                        "SELECT COALESCE(updated_at,0), COALESCE(NULLIF(custom_title,''), title, '') FROM sessions WHERE id = ?1",
                        [sid.as_str()],
                        |r| Ok((r.get(0)?, r.get(1)?)),
                    )
                    .ok();
                let used: i64 = conn
                    .query_row(
                        "SELECT COALESCE(used,0) FROM session_usage WHERE session_id = ?1",
                        [sid.as_str()],
                        |r| r.get(0),
                    )
                    .unwrap_or(0);
                let ts = row.as_ref().map(|r| r.0).unwrap_or(0);
                latest_ts = latest_ts.max(ts);
                members_out.push(json!({
                    "uid": uid,
                    "name": names.get(&uid).cloned().unwrap_or_else(|| uid.chars().take(8).collect::<String>()),
                    "sessionId": sid,
                    "exists": row.is_some(),
                    "updatedAt": ts,
                    "used": used,
                    "title": row.as_ref().map(|r| r.1.clone()),
                }));
            }
        }
        // 标记落后成员（存在且 updated_at < latest）
        let mut lagging = 0;
        for m in members_out.iter_mut() {
            let ts = m["updatedAt"].as_i64().unwrap_or(0);
            let is_lag = m["exists"].as_bool().unwrap_or(false) && ts < latest_ts;
            if is_lag {
                lagging += 1;
            }
            m["lagging"] = json!(is_lag);
            m["isLatest"] = json!(ts == latest_ts && latest_ts > 0);
        }
        out.push(json!({
            "id": gid,
            "title": g.get("title").cloned().unwrap_or(Value::Null),
            "createdAt": g.get("createdAt").cloned().unwrap_or(Value::Null),
            "members": members_out,
            "inSync": lagging == 0,
            "lagging": lagging,
        }));
    }
    json!({ "ok": true, "groups": out, "count": out.len() })
}

fn table_has(conn: &Connection, table: &str) -> bool {
    conn.query_row(
        "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name=?1",
        [table],
        |r| r.get::<_, i64>(0),
    )
    .map(|n| n > 0)
    .unwrap_or(false)
}

/// 同步：以 updated_at 最大的成员为源，把元数据 + usage 复制到其它成员。
pub fn session_links_sync(vault: &Path, group_id: &str) -> Result<Value, String> {
    let Some(db) = workbuddy_db_path() else {
        return Err("找不到 workbuddy.db".into());
    };
    let groups = load_links(vault);
    let g = groups
        .iter()
        .find(|g| g["id"].as_str() == Some(group_id))
        .cloned()
        .ok_or_else(|| "关联组不存在".to_string())?;
    let members = g
        .get("members")
        .and_then(|m| m.as_array())
        .cloned()
        .unwrap_or_default();
    if members.len() < 2 {
        return Err("关联组至少需要两个成员".into());
    }

    // 读源/成员时间戳（只读连接）
    let ro = Connection::open_with_flags(&db, OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(|e| format!("打开数据库失败: {e}"))?;
    let _ = ro.execute("PRAGMA busy_timeout=4000", []);
    let mut timestamps: Vec<(String, i64)> = Vec::new();
    for m in &members {
        let sid = m.get("sessionId").and_then(|x| x.as_str()).unwrap_or("");
        let ts: i64 = ro
            .query_row(
                "SELECT COALESCE(updated_at,0) FROM sessions WHERE id = ?1",
                [sid],
                |r| r.get(0),
            )
            .unwrap_or(0);
        timestamps.push((sid.to_string(), ts));
    }
    drop(ro);

    let (src_sid, _) = timestamps
        .iter()
        .max_by_key(|(_, ts)| *ts)
        .cloned()
        .ok_or_else(|| "读取会话时间戳失败".to_string())?;
    if timestamps.iter().all(|(_, ts)| *ts == 0) {
        return Err("成员会话均已不存在，无法同步".into());
    }

    // 备份
    let ts_s = chrono_now();
    let backup = db.with_extension(format!("link-backup.{ts_s}"));
    std::fs::copy(&db, &backup).map_err(|e| format!("备份 workbuddy.db 失败: {e}"))?;

    let conn = Connection::open(&db).map_err(|e| format!("打开数据库失败: {e}"))?;
    let _ = conn.execute("PRAGMA busy_timeout=8000", []);

    // 读源行（动态取列，兼容官方加列）
    let src_row: Option<HashMap<String, rusqlite::types::Value>> = {
        let mut stmt = conn
            .prepare("SELECT * FROM sessions WHERE id = ?1")
            .map_err(|e| e.to_string())?;
        let col_names: Vec<String> = stmt.column_names().iter().map(|s| s.to_string()).collect();
        let mut rows = stmt.query([src_sid.as_str()]).map_err(|e| e.to_string())?;
        if let Ok(Some(r)) = rows.next() {
            let mut m = HashMap::new();
            for (i, c) in col_names.iter().enumerate() {
                if let Ok(v) = r.get::<_, rusqlite::types::Value>(i) {
                    m.insert(c.clone(), v);
                }
            }
            Some(m)
        } else {
            None
        }
    };
    let src_row = src_row.ok_or_else(|| "源会话行不存在".to_string())?;

    // 只同步这些列（id / user_id 不动）
    const SYNC_COLS: &[&str] = &[
        "title",
        "custom_title",
        "updated_at",
        "last_activity_at",
        "model",
        "status",
        "space_id",
    ];

    let mut synced = 0usize;
    for (sid, _ts) in &timestamps {
        if sid == &src_sid {
            continue;
        }
        // sessions 元数据更新
        let mut sets: Vec<String> = Vec::new();
        let mut params: Vec<rusqlite::types::Value> = Vec::new();
        for c in SYNC_COLS {
            if let Some(v) = src_row.get(*c) {
                sets.push(format!("{c} = ?{}", params.len() + 1));
                params.push(v.clone());
            }
        }
        if !sets.is_empty() {
            let sql = format!("UPDATE sessions SET {} WHERE id = ?{}", sets.join(", "), params.len() + 1);
            params.push(rusqlite::types::Value::Text(sid.clone()));
            conn.execute(&sql, rusqlite::params_from_iter(params.iter()))
                .map_err(|e| format!("更新会话 {sid} 失败: {e}"))?;
        }

        // session_usage 复制
        if table_has(&conn, "session_usage") {
            let src_usage: Option<(i64, i64, i64, Option<String>)> = conn
                .query_row(
                    "SELECT used, size, updated_at, credit_json FROM session_usage WHERE session_id = ?1",
                    [src_sid.as_str()],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
                )
                .ok();
            if let Some((used, size, uts, cj)) = src_usage {
                let _ = conn.execute(
                    "INSERT INTO session_usage (session_id, used, size, updated_at, credit_json) \
                     VALUES (?1, ?2, ?3, ?4, ?5) \
                     ON CONFLICT(session_id) DO UPDATE SET used=excluded.used, size=excluded.size, \
                     updated_at=excluded.updated_at, credit_json=excluded.credit_json",
                    rusqlite::params![sid, used, size, uts, cj],
                );
            }
            if table_has(&conn, "session_usage_credit") {
                let _ = conn.execute("DELETE FROM session_usage_credit WHERE session_id = ?1", [sid.as_str()]);
                let _ = conn.execute(
                    "INSERT INTO session_usage_credit (session_id, request_id, amount) \
                     SELECT ?1, request_id, amount FROM session_usage_credit WHERE session_id = ?2",
                    rusqlite::params![sid, src_sid],
                );
            }
        }

        // 会话缓存文件（若存在）
        let conv = conversations_dir();
        let src_f = conv.join(format!("{src_sid}.json"));
        let dst_f = conv.join(format!("{sid}.json"));
        if src_f.exists() && !dst_f.exists() {
            let _ = std::fs::copy(&src_f, &dst_f);
        }
        synced += 1;
    }

    log_event(vault, "link_sync", group_id, true, None, 0, &format!("同步 {synced} 个成员"));
    Ok(json!({
        "ok": true,
        "synced": synced,
        "source": src_sid,
        "backup": backup.to_string_lossy(),
    }))
}

pub fn session_links_delete(vault: &Path, group_id: &str) -> Result<Value, String> {
    let mut groups = load_links(vault);
    let before = groups.len();
    groups.retain(|g| g["id"].as_str() != Some(group_id));
    if groups.len() == before {
        return Err("关联组不存在".into());
    }
    save_links(vault, &groups)?;
    Ok(json!({ "ok": true, "remaining": groups.len() }))
}
