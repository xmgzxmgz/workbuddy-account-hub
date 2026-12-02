//! 会话「复制」语义测试（v0.7.15）
//!
//! 背景：切到国际版时不能用「搬移」（UPDATE user_id），否则源账号永久看不到这些对话。
//! 复制 = 给目标 uid 插一份新 id 的副本，源行一行不动。
//!
//! 这些测试全部跑在临时 db 上，绝不触碰真实的 ~/.workbuddy/workbuddy.db。

use account_ops::copy_sessions_in_db;
use rusqlite::Connection;

/// 造一个最小 sessions 表（只含本测试关心的列；真实表列更多，实现用动态列所以兼容）
fn make_db(tag: &str) -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!("hub-copy-{}-{}", std::process::id(), tag));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let db = dir.join("workbuddy.db");
    let c = Connection::open(&db).unwrap();
    c.execute_batch(
        r#"
        CREATE TABLE sessions (
            id TEXT PRIMARY KEY,
            cwd TEXT NOT NULL,
            user_id TEXT NOT NULL,
            title TEXT,
            status TEXT NOT NULL DEFAULT 'Pending',
            created_at INTEGER NOT NULL
        );
        "#,
    )
    .unwrap();
    db
}

fn seed(db: &std::path::Path, rows: &[(&str, &str, &str)]) {
    let c = Connection::open(db).unwrap();
    for (id, uid, title) in rows {
        c.execute(
            "INSERT INTO sessions (id, cwd, user_id, title, created_at) VALUES (?1, '/tmp', ?2, ?3, 1)",
            rusqlite::params![id, uid, title],
        )
        .unwrap();
    }
}

fn count(db: &std::path::Path, uid: &str) -> i64 {
    let c = Connection::open(db).unwrap();
    c.query_row(
        "SELECT count(*) FROM sessions WHERE user_id = ?1",
        [uid],
        |r| r.get(0),
    )
    .unwrap()
}

#[test]
fn copy_keeps_source_rows_untouched() {
    let db = make_db("keep");
    seed(
        &db,
        &[("s1", "cn-uid", "国内会话A"), ("s2", "cn-uid", "国内会话B")],
    );

    let (rows, _files) = copy_sessions_in_db(&db, "cn-uid", "intl-uid").unwrap();

    assert_eq!(rows, 2, "应复制 2 条会话");
    assert_eq!(count(&db, "cn-uid"), 2, "源账号会话必须一条不少（这是复制的核心承诺）");
    assert_eq!(count(&db, "intl-uid"), 2, "目标账号应拿到 2 条副本");
}

#[test]
fn copy_uses_new_ids_not_reuse() {
    let db = make_db("newid");
    seed(&db, &[("s1", "cn-uid", "标题")]);

    copy_sessions_in_db(&db, "cn-uid", "intl-uid").unwrap();

    let c = Connection::open(&db).unwrap();
    let new_ids: Vec<String> = c
        .prepare("SELECT id FROM sessions WHERE user_id = 'intl-uid'")
        .unwrap()
        .query_map([], |r| r.get(0))
        .unwrap()
        .filter_map(|r| r.ok())
        .collect();

    assert_eq!(new_ids.len(), 1);
    assert_ne!(new_ids[0], "s1", "副本必须用新 id，不能复用源 id（否则主键冲突）");
    // UUID v4 形如 8-4-4-4-12
    assert_eq!(
        new_ids[0].split('-').count(),
        5,
        "新 id 应为 UUID v4 格式，实际: {}",
        new_ids[0]
    );
}

#[test]
fn copy_preserves_content_fields() {
    let db = make_db("content");
    seed(&db, &[("s1", "cn-uid", "重要对话")]);
    {
        // 补一个 created_at 便于比对
        let c = Connection::open(&db).unwrap();
        c.execute("UPDATE sessions SET created_at = 1700000000 WHERE id = 's1'", [])
            .unwrap();
    }

    copy_sessions_in_db(&db, "cn-uid", "intl-uid").unwrap();

    let c = Connection::open(&db).unwrap();
    let (title, ts): (String, i64) = c
        .query_row(
            "SELECT title, created_at FROM sessions WHERE user_id = 'intl-uid'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();

    assert_eq!(title, "重要对话", "标题应原样复制");
    assert_eq!(ts, 1700000000, "时间戳应原样复制");
}

#[test]
fn copy_same_uid_is_noop() {
    let db = make_db("noop");
    seed(&db, &[("s1", "cn-uid", "x")]);

    let (rows, files) = copy_sessions_in_db(&db, "cn-uid", "cn-uid").unwrap();
    assert_eq!((rows, files), (0, 0), "源与目标相同应直接跳过");
    assert_eq!(count(&db, "cn-uid"), 1);
}

#[test]
fn copy_missing_db_returns_zero() {
    let dir = std::env::temp_dir().join(format!("hub-copy-none-{}", std::process::id()));
    let db = dir.join("nope.db");
    let (rows, files) = copy_sessions_in_db(&db, "a", "b").unwrap();
    assert_eq!((rows, files), (0, 0), "库不存在应视为无需复制，不报错");
}

#[test]
fn copy_is_idempotent_by_accumulation() {
    // 复制两次会得到两份副本（每次新 id），语义上不合并——这是刻意设计：
    // 用户可能在不同时间点想要多份快照，静默去重反而危险。
    let db = make_db("twice");
    seed(&db, &[("s1", "cn-uid", "x")]);

    copy_sessions_in_db(&db, "cn-uid", "intl-uid").unwrap();
    copy_sessions_in_db(&db, "cn-uid", "intl-uid").unwrap();

    assert_eq!(count(&db, "cn-uid"), 1, "源始终 1 条");
    assert_eq!(count(&db, "intl-uid"), 2, "复制两次得两份副本（每次新 id）");
}
