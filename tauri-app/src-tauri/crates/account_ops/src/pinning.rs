//! v0.7.29：从 lib.rs 拆出 —— 会话置顶（pinned）leveldb 读写相关实现。
//! 目标：降低 account_ops 单文件体量，便于社区 review。

#![allow(dead_code)]

use super::*;

#[derive(Clone)]
pub(crate) struct BytesKey(pub(crate) Vec<u8>);

impl BytesKey {
    /// 取内部字节切片（inherent 方法，便于在遍历时读取键内容）
    pub(crate) fn as_bytes(&self) -> &[u8] {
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
pub(crate) fn leveldb_err_str<E: std::fmt::Display>(e: &E) -> String {
    match std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| e.to_string())) {
        Ok(s) => s,
        Err(_) => "leveldb 错误（详情无法解码：内部含非 UTF-8 字节）".to_string(),
    }
}

/// 带重试地打开渲染层 leveldb（应对 WorkBuddy 刚退出、文件锁释放的极小时间窗）。
pub(crate) fn open_leveldb_with_retry(dir: &Path) -> Result<Database<BytesKey>, String> {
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

