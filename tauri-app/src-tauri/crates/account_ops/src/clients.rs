//! v0.9.0：多客户端概览（对标 workbuddy-shift 的多客户端识别）。
//!
//! 覆盖：
//!   WorkBuddy 国内版（本机完整支持） / WorkBuddy 国际版（~/.workbuddy-ai）
//!   CodeBuddy CLI（~/.codebuddy） / CodeBuddy IDE 国内版 & 国际版（CodeBuddy CN / CodeBuddy）
//!   VS Code 插件（tencent-cloud.coding-copilot） / JetBrains 插件（*coding-copilot*）
//!
//! 本模块只做**检测与只读展示**（安装与否、数据目录、当前登录账号、会话数），
//! 不写任何其它客户端的凭据——切换写入仍限定在 WorkBuddy 桌面端。

use super::*;

fn read_auth_account(path: &Path) -> Option<(String, Option<String>)> {
    let s = std::fs::read_to_string(path).ok()?;
    let v: Value = serde_json::from_str(&s).ok()?;
    let acc = v.get("account")?;
    let uid = acc.get("uid")?.as_str()?.to_string();
    if uid.is_empty() {
        return None;
    }
    let nick = acc
        .get("nickname")
        .and_then(|n| n.as_str())
        .map(|s| s.to_string());
    Some((uid, nick))
}

/// 各平台的应用数据目录候选（macOS: Application Support；Win: %APPDATA%；Linux: ~/.config）。
fn app_dirs(home: &std::path::Path, name: &str) -> Vec<PathBuf> {
    let mut v = Vec::new();
    if cfg!(target_os = "macos") {
        v.push(home.join("Library/Application Support").join(name));
    } else if cfg!(target_os = "windows") {
        if let Ok(ap) = std::env::var("APPDATA") {
            v.push(PathBuf::from(ap).join(name));
        }
    } else {
        v.push(home.join(".config").join(name));
    }
    v
}

fn first_dir(cands: &[PathBuf]) -> Option<PathBuf> {
    cands.iter().find(|p| p.is_dir()).cloned()
}

fn jetbrains_plugin_found(home: &std::path::Path) -> Vec<String> {
    let mut roots: Vec<PathBuf> = Vec::new();
    if cfg!(target_os = "macos") {
        roots.push(home.join("Library/Application Support/JetBrains"));
    } else if cfg!(target_os = "windows") {
        if let Ok(ap) = std::env::var("APPDATA") {
            roots.push(PathBuf::from(&ap).join("JetBrains"));
            roots.push(PathBuf::from(ap).join("Google"));
        }
    } else {
        roots.push(home.join(".local/share/JetBrains"));
    }
    let mut found = Vec::new();
    for root in roots {
        let Ok(rd) = std::fs::read_dir(&root) else { continue };
        for e in rd.flatten() {
            let plugins = e.path().join("plugins");
            let Ok(prd) = std::fs::read_dir(&plugins) else { continue };
            for p in prd.flatten() {
                let name = p.file_name().to_string_lossy().to_string();
                if name.to_lowercase().contains("coding-copilot") {
                    found.push(format!("{}（{}）", e.file_name().to_string_lossy(), p.file_name().to_string_lossy()));
                }
            }
        }
    }
    found
}

pub fn clients_status() -> Value {
    let home = home();
    let mut out: Vec<Value> = Vec::new();

    // ── 1) WorkBuddy 国内版（本机主客户端）──
    {
        let data = home.join(".workbuddy");
        let af = auth_file();
        let live = af.as_ref().and_then(|p| read_auth_account(p));
        let uid = live.as_ref().map(|(u, _)| u.clone()).or_else(current_uid);
        let nick = live.as_ref().and_then(|(_, n)| n.clone());
        out.push(json!({
            "id": "workbuddy_cn",
            "name": "WorkBuddy 国内版",
            "installed": data.is_dir(),
            "supported": true,
            "dataDir": data.to_string_lossy(),
            "authFile": af.as_ref().map(|p| p.to_string_lossy().to_string()),
            "currentUid": uid,
            "nickname": nick,
            "running": is_workbuddy_running(),
            "note": "本机主客户端：支持扫码添加、切换、续期",
        }));
    }

    // ── 2) WorkBuddy 国际版 ──
    {
        let data = home.join(".workbuddy-ai");
        let auth = data.join("auth").join("workbuddy-desktop.info");
        let live = read_auth_account(&auth);
        out.push(json!({
            "id": "workbuddy_ai",
            "name": "WorkBuddy 国际版",
            "installed": data.is_dir(),
            "supported": false,
            "dataDir": data.to_string_lossy(),
            "authFile": if auth.exists() { Some(auth.to_string_lossy().to_string()) } else { None },
            "currentUid": live.as_ref().map(|(u, _)| u.clone()),
            "nickname": live.as_ref().and_then(|(_, n)| n.clone()),
            "running": false,
            "note": if data.is_dir() {
                "检测到数据目录（凭据在 ~/.workbuddy-ai/auth/）；本机切换支持尚未接入"
            } else {
                "未安装（无 ~/.workbuddy-ai 数据目录）"
            },
        }));
    }

    // ── 3) CodeBuddy CLI ──
    {
        let data = home.join(".codebuddy");
        let settings = data.join("settings.json");
        let has_token = std::fs::read_to_string(&settings)
            .ok()
            .and_then(|s| serde_json::from_str::<Value>(&s).ok())
            .and_then(|v| {
                v.pointer("/env/CODEBUDDY_AUTH_TOKEN")
                    .and_then(|t| t.as_str())
                    .map(|t| !t.is_empty())
            })
            .unwrap_or(false);
        let sessions = std::fs::read_dir(data.join("sessions"))
            .map(|rd| rd.count())
            .unwrap_or(0);
        out.push(json!({
            "id": "codebuddy_cli",
            "name": "CodeBuddy CLI",
            "installed": data.is_dir(),
            "supported": false,
            "dataDir": data.to_string_lossy(),
            "authFile": if settings.exists() { Some(settings.to_string_lossy().to_string()) } else { None },
            "currentUid": Value::Null,
            "nickname": Value::Null,
            "running": false,
            "note": format!(
                "{}；会话记录 {} 条",
                if has_token { "settings.json 含 CODEBUDDY_AUTH_TOKEN" } else { "CLI 未配置登录令牌" },
                sessions
            ),
        }));
    }

    // ── 4/5) CodeBuddy IDE 国内版 & 国际版 ──
    for (id, name, dir_name, variant) in [
        ("codebuddy_ide_cn", "CodeBuddy IDE 国内版", "CodeBuddy CN", "cn"),
        ("codebuddy_ide_intl", "CodeBuddy IDE 国际版", "CodeBuddy", "global"),
    ] {
        let dirs = app_dirs(&home, dir_name);
        let hit = first_dir(&dirs);
        out.push(json!({
            "id": id,
            "name": name,
            "installed": hit.is_some(),
            "supported": false,
            "dataDir": hit.as_ref().map(|p| p.to_string_lossy().to_string())
                .unwrap_or_else(|| dirs.first().map(|p| p.to_string_lossy().to_string()).unwrap_or_default()),
            "authFile": Value::Null,
            "currentUid": Value::Null,
            "nickname": Value::Null,
            "running": false,
            "variant": variant,
            "note": if hit.is_some() { "检测到 Electron 数据目录（凭据在 state.vscdb 的 Safe Storage）；切换支持尚未接入" } else { "未检测到数据目录" },
        }));
    }

    // ── 6) VS Code 插件 ──
    {
        let dirs = app_dirs(&home, "Code");
        let ext_dir = first_dir(&dirs).and_then(|d| {
            let p = d.join("User/globalStorage/tencent-cloud.coding-copilot");
            if p.is_dir() { Some(p) } else { None }
        });
        out.push(json!({
            "id": "vscode_ext",
            "name": "VS Code CodeBuddy 插件",
            "installed": ext_dir.is_some(),
            "supported": false,
            "dataDir": ext_dir.as_ref().map(|p| p.to_string_lossy().to_string())
                .unwrap_or_else(|| dirs.first().map(|p| p.join("User/globalStorage/tencent-cloud.coding-copilot").to_string_lossy().to_string()).unwrap_or_default()),
            "authFile": ext_dir.as_ref().map(|p| p.join("state.vscdb").to_string_lossy().to_string()),
            "currentUid": Value::Null,
            "nickname": Value::Null,
            "running": false,
            "note": if ext_dir.is_some() { "检测到插件数据目录（凭据在 state.vscdb 的 Safe Storage secret）" } else { "未检测到 VS Code 内的插件数据目录" },
        }));
    }

    // ── 7) JetBrains 插件 ──
    {
        let found = jetbrains_plugin_found(&home);
        out.push(json!({
            "id": "jetbrains_ext",
            "name": "JetBrains CodeBuddy 插件",
            "installed": !found.is_empty(),
            "supported": false,
            "dataDir": found.first().cloned().unwrap_or_default(),
            "authFile": Value::Null,
            "currentUid": Value::Null,
            "nickname": Value::Null,
            "running": false,
            "note": if found.is_empty() {
                "未检测到插件目录".to_string()
            } else {
                format!("检测到插件：{}", found.join("、"))
            },
        }));
    }

    json!({
        "clients": out,
        "supportedCount": out.iter().filter(|c| c["supported"] == json!(true)).count(),
        "installedCount": out.iter().filter(|c| c["installed"] == json!(true)).count(),
        "generatedAt": now_ms(),
    })
}
