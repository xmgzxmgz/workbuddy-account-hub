//! WorkBuddy 官方接口网络层（纯 Rust，替代 Node credits-api.js / debug-server.mjs）
//!
//! 职责：
//!   1. 读取本机登录态文件（workbuddy-desktop.info，含 accessToken JWT + account 档案）
//!   2. 调用官方接口：额度 / 签到状态 / 执行签到 / AI 记忆画像
//!   3. 解析 JWT 声明 + 有效期
//!   4. 读取本机 App 环境（版本 / 安装大小 / 平台）
//!
//! 安全：仅读取本机登录态，凭证不落盘、不回传第三方；所有请求走官方域名。

use serde::Serialize;
use serde_json::{json, Value};
use std::path::Path;

pub mod models;
pub mod billing;
pub mod oauth;
pub mod wb_enc;

const BILLING_METER: &str = "/billing/meter";
const V2_METER: &str = "/v2/billing/meter";

/// 官方计费商品码（COMMODITY_CODES，逆向自 Electron 客户端 app.asar）。
/// 计费资源接口（#97550 重构后）按码集分派：付费包走 paid-packages、免费/赠送/体验包走 free-packages，
/// `PackageCodes` 为必填，不传后端直接 code:10085「请求不合法」。
const PAID_PACKAGE_CODES: &[&str] = &[
    "TCACA_code_002_AkiJS3ZHF5", // proMon
    "TCACA_code_005_maRGyrHhw1", // proMonPlus
    "TCACA_code_003_FAnt7lcmRT", // proYear
    "TCACA_code_023_4xbGhMrE6q", // youth
    "TCACA_code_026_BaESVICNoi", // advanced
    "TCACA_code_027_0FCGVA6vSa", // flagship
    "TCACA_code_009_0XmEQc2xOf", // extra
    "TCACA_code_038_OhvqZtiPKr", // extra38
    "TCACA_code_036_lupO5WgNdG", // extraIntl
];
const FREE_PACKAGE_CODES: &[&str] = &[
    "TCACA_code_001_PqouKr6QWV", // free
    "TCACA_code_008_cfWoLwvjU4", // freeMon
    "TCACA_code_035_ArVxJcGDsm", // freeMonIntl
    "TCACA_code_006_DbXS0lrypC", // gift
    "TCACA_code_039_KRcQj7wUat", // proTrialMon
    "TCACA_code_040_mi9rCYg46x", // proTrialYear
    "TCACA_code_007_nzdH5h4Nl0", // activity
    "TCACA_code_028_NtpWi0jzXs", // bonus28
    "TCACA_code_029_6wCGEWquYy", // bonus29
    "TCACA_code_030_BjSt89qTvr", // bonus30
    "TCACA_code_037_WxOD3MpI2o", // bonusIntl
];

#[derive(Serialize)]
pub struct LoginInfo {
    pub uid: String,
    pub token: String,
    pub file: String,
    pub account: Value,
    /// 登录态里的 `auth.domain`（如 www.workbuddy.cn / www.workbuddy.ai）。
    /// 决定这次请求该打到国内网关还是国际网关，见 `api_base`。
    pub domain: String,
}

// ---------------------------------------------------------------------------
// 区域识别与 API 网关推导（Issue #4：支持海外版）
//
// 国内版与国际版是**两套独立网关 + 两套互不通用的凭据**：
//   国内版：登录域 www.workbuddy.cn   → API https://copilot.tencent.com
//   国际版：登录域 www.workbuddy.ai   → API https://www.workbuddy.ai
//           （CodeBuddy CLI 登录在 codebuddy.ai，同属国际版）
// 此前 API_BASE 是写死的常量，所有账号都往 copilot.tencent.com 打，
// 海外账号必然 401/403。现改为按各账号自己的 auth.domain 推导。
// ---------------------------------------------------------------------------

/// 登录域 → 区域标识（`cn` / `global`）。用于界面分组与诊断展示。
pub fn region_of_domain(domain: &str) -> &'static str {
    let d = domain.trim().to_ascii_lowercase();
    if d.contains("workbuddy.ai") || d.contains("codebuddy.ai") {
        "global"
    } else {
        "cn"
    }
}

/// 登录域 → 该区域官方 API 网关基址。
///
/// 国际版两个品牌域（workbuddy.ai / codebuddy.ai）共用同一个国际网关，
/// 因此都映射到 `https://www.workbuddy.ai`；其余一律按国内网关处理
/// （含 domain 缺失的旧快照，保持向后兼容）。
pub fn api_base_for_domain(domain: &str) -> &'static str {
    match region_of_domain(domain) {
        "global" => "https://www.workbuddy.ai",
        _ => "https://copilot.tencent.com",
    }
}

/// 该账号应使用的 API 网关基址。
pub fn api_base(login: &LoginInfo) -> &'static str {
    api_base_for_domain(&login.domain)
}

/// 在指定根目录下遍历一层子目录，收集可能存在的登录态文件路径。
/// 用于 macOS / 自定义安装路径下 WorkBuddy 数据目录名不确定时的兜底扫描。
fn scan_auth_candidates(root: impl AsRef<Path>) -> Vec<std::path::PathBuf> {
    let names = ["workbuddy-desktop.info", "Tencent-Cloud.coding-copilot.info"];
    let rels = ["Data/Public/auth", "auth", "Data/auth"];
    let mut out = Vec::new();
    // v0.7.24：root 自身可能就是 auth 目录（如 ~/.workbuddy/auth 传入时需命中
    // root/auth/<name> 之外，还要考虑调用方直接传 auth 目录本身的情况）
    for n in &names {
        for rel in &rels {
            let p = root.as_ref().join(rel).join(n);
            if p.exists() {
                out.push(p);
            }
        }
    }
    if let Ok(rd) = std::fs::read_dir(root.as_ref()) {
        for e in rd.flatten() {
            if !e.file_type().map(|t| t.is_dir()).unwrap_or(false) {
                continue;
            }
            let sub = e.path();
            for n in &names {
                for rel in &rels {
                    let p = sub.join(rel).join(n);
                    if p.exists() {
                        out.push(p);
                    }
                }
            }
        }
    }
    out
}

/// 用户主目录。Windows 桌面 GUI 进程（Explorer 启动）通常没有 `$HOME`，只设
/// `$USERPROFILE`；若照搬 `$HOME` 会得到空串，`Path::new("").join(".workbuddy")`
/// 变成相对路径「.workbuddy」（相对 Hub 进程的当前工作目录，而非用户目录），
/// 导致 5.13+ 的 `~\.workbuddy\auth\workbuddy-desktop.info` 候选恒判不存在、
/// 回退到客户端已不再读的旧路径 —— 切换写入"成功"但客户端毫无变化。
pub fn home_dir() -> std::path::PathBuf {
    if cfg!(target_os = "windows") {
        std::env::var("USERPROFILE")
            .or_else(|_| std::env::var("HOME"))
            .map(std::path::PathBuf::from)
            .unwrap_or_default()
    } else {
        std::path::PathBuf::from(std::env::var("HOME").unwrap_or_default())
    }
}

/// 定位本机登录态文件。
/// macOS 下 WorkBuddy 的数据目录名可能是 `CodeBuddyExtension` 或 `WorkBuddy`
/// （取决于打包时的 productName），也可能落在 `~/Library/Application Support` 或 `~/.workbuddy`，
/// 故在硬编码候选之外追加一层目录扫描兜底，避免平台差异导致读不到登录态、积分等全部失效。
pub fn auth_candidates() -> Vec<std::path::PathBuf> {
    let mut cands = Vec::new();
    let home = home_dir().to_string_lossy().into_owned();
    let local = std::env::var("LOCALAPPDATA").unwrap_or_else(|_| {
        std::path::Path::new(&home)
            .join("AppData")
            .join("Local")
            .to_string_lossy()
            .into_owned()
    });
    if cfg!(target_os = "windows") {
        cands.push(
            std::path::Path::new(&local)
                .join("CodeBuddyExtension")
                .join("Data")
                .join("Public")
                .join("auth")
                .join("workbuddy-desktop.info"),
        );
        cands.extend(scan_auth_candidates(std::path::Path::new(&local)));
        // 海外版（WorkBuddy AI）数据目录：%LOCALAPPDATA%\WorkBuddyAI、~\.workbuddy-ai
        cands.extend(scan_auth_candidates(std::path::Path::new(&local).join("WorkBuddyAI")));
        cands.push(
            std::path::Path::new(&local)
                .join("WorkBuddyAI")
                .join("Data")
                .join("Public")
                .join("auth")
                .join("workbuddy-desktop.info"),
        );
        cands.extend(scan_auth_candidates(std::path::Path::new(&home).join(".workbuddy-ai")));
        // v0.7.24：5.13+ 新布局——登录态迁到 ~\.workbuddy\auth\（workbuddy-switch-tidy
        // v1.0.19 实测：旧路径只读不再写入，客户端只认新路径）。旧路径写入等于没写。
        cands.push(
            std::path::Path::new(&home)
                .join(".workbuddy")
                .join("auth")
                .join("workbuddy-desktop.info"),
        );
    } else if cfg!(target_os = "macos") {
        let asp = std::path::Path::new(&home)
            .join("Library")
            .join("Application Support");
        // 硬编码候选（覆盖已知 productName 变体）
        // WorkBuddyAI 是**海外版**（WorkBuddy AI，国际网关）的数据目录名，与国内版
        // CodeBuddyExtension 并存；两者登录态互不通用，靠 auth.domain 区分区域。
        for app in &["CodeBuddyExtension", "WorkBuddy", "WorkBuddyAI", "WorkBuddy AI"] {
            for n in &["workbuddy-desktop.info", "Tencent-Cloud.coding-copilot.info"] {
                cands.push(
                    asp.join(app)
                        .join("Data")
                        .join("Public")
                        .join("auth")
                        .join(n),
                );
            }
        }
        // 一层目录扫描兜底（无论数据目录具体叫什么）
        cands.extend(scan_auth_candidates(&asp));
        // 主目录 .workbuddy（国内版）与 .workbuddy-ai（海外版）数据落在 home 下的情形
        cands.extend(scan_auth_candidates(std::path::Path::new(&home).join(".workbuddy")));
        cands.extend(scan_auth_candidates(std::path::Path::new(&home).join(".workbuddy-ai")));
        // v0.7.24：5.13+ 新布局（本机 2026-12-11 14:59 升级 5.13.1 后实测：客户端只读写
        // ~/.workbuddy/auth/workbuddy-desktop.info，并留有 .info.migrated 标记；旧路径
        // CodeBuddyExtension/.../auth/ 只读不写）。海外版同理落 ~/.workbuddy-ai/auth/。
        cands.push(
            std::path::Path::new(&home)
                .join(".workbuddy")
                .join("auth")
                .join("workbuddy-desktop.info"),
        );
        cands.push(
            std::path::Path::new(&home)
                .join(".workbuddy-ai")
                .join("auth")
                .join("workbuddy-desktop.info"),
        );
    } else if cfg!(target_os = "linux") {
        // Linux 两种安装形态（登录态均为明文 JSON，同 Windows 旧版，无需 at-rest 密钥）：
        //  ① flatpak（com.tencent.WorkBuddy）：应用私有 XDG data 目录在
        //     ~/.var/app/com.tencent.WorkBuddy/data/CodeBuddyExtension/Data/Public/auth/
        //  ② 原生安装（deb/rpm/AppImage/tar）：按 XDG 惯例落 ~/.local/share 或 ~/.config
        let xdg_data = std::env::var("XDG_DATA_HOME").ok().filter(|s| !s.is_empty())
            .unwrap_or_else(|| std::path::Path::new(&home).join(".local").join("share").to_string_lossy().into_owned());
        let xdg_config = std::env::var("XDG_CONFIG_HOME").ok().filter(|s| !s.is_empty())
            .unwrap_or_else(|| std::path::Path::new(&home).join(".config").to_string_lossy().into_owned());
        // flatpak：硬编码候选 + 一层目录扫描兜底
        let flatpak_data = std::path::Path::new(&home)
            .join(".var").join("app").join("com.tencent.WorkBuddy").join("data");
        for n in &["workbuddy-desktop.info", "Tencent-Cloud.coding-copilot.info"] {
            cands.push(
                flatpak_data
                    .join("CodeBuddyExtension")
                    .join("Data")
                    .join("Public")
                    .join("auth")
                    .join(n),
            );
        }
        cands.extend(scan_auth_candidates(&flatpak_data));
        // 原生安装（deb/rpm/AppImage/tar）：官方客户端 productCredentials 硬编码
        // `~/.local/share/CodeBuddyExtension/Data/Public/auth/`（app.asar 实锤）；
        // 另加 XDG 环境变量与 config 目录扫描兜底（目录名随 productName 变化）。
        cands.push(
            std::path::Path::new(&xdg_data)
                .join("CodeBuddyExtension")
                .join("Data")
                .join("Public")
                .join("auth")
                .join("workbuddy-desktop.info"),
        );
        cands.extend(scan_auth_candidates(std::path::Path::new(&xdg_data)));
        cands.extend(scan_auth_candidates(std::path::Path::new(&xdg_config)));
        // 与其他平台一致：home 直下数据目录兜底扫描
        cands.extend(scan_auth_candidates(std::path::Path::new(&home).join(".workbuddy")));
        cands.extend(scan_auth_candidates(std::path::Path::new(&home).join(".workbuddy-ai")));
        // v0.7.24：5.13+ 新布局（登录态迁到 ~/.workbuddy/auth/，同 macOS/Windows）
        cands.push(
            std::path::Path::new(&home)
                .join(".workbuddy")
                .join("auth")
                .join("workbuddy-desktop.info"),
        );
        cands.push(
            std::path::Path::new(&home)
                .join(".workbuddy-ai")
                .join("auth")
                .join("workbuddy-desktop.info"),
        );
    }
    // 硬编码候选与目录扫描会重叠（同一文件被两种方式各命中一次），保序去重后再返回：
    // 重复项会让诊断面板出现幽灵条目，也会让 active_auth_file 的排序结果不可解释。
    let mut seen = std::collections::HashSet::new();
    cands.retain(|p| p.exists() && seen.insert(p.clone()));
    cands
}

/// 登录态文件里是否带有可用的 accessToken（明文非空，或 `$wbEncrypted` 信封）。
fn has_token_value(d: &Value) -> bool {
    match d.get("auth").and_then(|a| a.get("accessToken")) {
        Some(Value::String(s)) => !s.is_empty(),
        Some(Value::Object(o)) => o.contains_key("$wbEncrypted"),
        _ => false,
    }
}

fn mtime_of(p: &std::path::Path) -> std::time::SystemTime {
    std::fs::metadata(p)
        .and_then(|m| m.modified())
        .unwrap_or(std::time::UNIX_EPOCH)
}

/// 活跃登录态文件：客户端**当前真正在读写的**那一个。
///
/// 为什么需要这一层（issue #3「问题 A」的真实形态）：
/// 客户端 5.8.3 在同一台机器上可能同时躺着多份 `workbuddy-desktop*.info`
/// （精确名 + 一批 `<name>.<ts>.<pid>.<uuid>.info` 轮转备份），不同版本落盘位置
/// 也可能变化（LOCALAPPDATA / Application Support / ~/.workbuddy）。
/// 若写回时按「硬编码顺序取第一个存在的」来选，就可能把登录态写进一个客户端
/// 根本不读的陈旧文件 —— 症状正是「Hub 报切换成功，登录账号毫无变化」。
///
/// 选取规则（可解释、可诊断）：
///   1. 只考虑能解析成 JSON 且 `auth.accessToken` 非空（明文或信封）的文件；
///   2. 精确文件名 `workbuddy-desktop.info` 优先于任何轮转备份 / 其他产品登录态；
///   3. 同级之间取 mtime 最新（客户端每次登录/续签都会重写，mtime 最可靠）。
pub fn active_auth_file() -> Option<std::path::PathBuf> {
    // v0.7.24：5.13+ 迁移布局（~/.workbuddy/auth/）无条件优先。
    // 不能靠 mtime——切换工具写旧路径、客户端启动写新路径，两者 mtime 交替领先，
    // 谁最新完全取决于操作顺序（本机实测相差 23 秒就翻转一次）。客户端 5.13+ 只认
    // 新路径（.info.migrated 标记），旧路径此时仅是历史遗留，新布局可用即选定。
    let new_layout: Vec<(bool, std::time::SystemTime, std::path::PathBuf)> = auth_candidates()
        .into_iter()
        .filter(|p| {
            p.parent()
                .and_then(|d| d.file_name())
                .and_then(|n| n.to_str())
                .map(|n| n == "auth")
                .unwrap_or(false)
                && p.parent()
                    .and_then(|d| d.parent())
                    .and_then(|d| d.file_name())
                    .and_then(|n| n.to_str())
                    .map(|n| n == ".workbuddy" || n == ".workbuddy-ai")
                    .unwrap_or(false)
        })
        .filter(|p| {
            std::fs::read_to_string(p)
                .ok()
                .and_then(|s| serde_json::from_str::<Value>(&s).ok())
                .map(|v| has_token_value(&v))
                .unwrap_or(false)
        })
        .map(|p| {
            let exact = p
                .file_name()
                .and_then(|n| n.to_str())
                .map(|n| n == "workbuddy-desktop.info")
                .unwrap_or(false);
            (exact, mtime_of(&p), p)
        })
        .collect();
    if let Some(best) = new_layout
        .iter()
        .max_by(|a, b| a.0.cmp(&b.0).then_with(|| a.1.cmp(&b.1)))
    {
        return Some(best.2.clone());
    }

    let mut usable: Vec<(bool, std::time::SystemTime, std::path::PathBuf)> = Vec::new();
    for p in auth_candidates() {
        let Ok(s) = std::fs::read_to_string(&p) else { continue; };
        let Ok(v) = serde_json::from_str::<Value>(&s) else { continue; };
        if !has_token_value(&v) {
            continue;
        }
        let exact = p
            .file_name()
            .and_then(|n| n.to_str())
            .map(|n| n == "workbuddy-desktop.info")
            .unwrap_or(false);
        usable.push((exact, mtime_of(&p), p));
    }
    // 精确名优先 → mtime 最新
    usable.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| b.1.cmp(&a.1)));
    usable.into_iter().next().map(|(_, _, p)| p)
}

/// 登录态路径诊断：列出全部候选、是否可用、mtime、以及最终选中的文件。
/// 供「切换无效」类问题一键取证（前端设置面板 / 日志调用）。
pub fn auth_path_report() -> Value {
    let mut rows = Vec::new();
    for p in auth_candidates() {
        let meta = std::fs::metadata(&p).ok();
        let mtime_ms = meta
            .as_ref()
            .and_then(|m| m.modified().ok())
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_millis())
            .unwrap_or(0);
        let parsed = std::fs::read_to_string(&p)
            .ok()
            .and_then(|s| serde_json::from_str::<Value>(&s).ok());
        rows.push(json!({
            "path": p.to_string_lossy(),
            "exists": p.exists(),
            "size": meta.map(|m| m.len()).unwrap_or(0),
            "mtime_ms": mtime_ms,
            "has_token": parsed.as_ref().map(has_token_value).unwrap_or(false),
            "exact_name": p.file_name().and_then(|n| n.to_str())
                .map(|n| n == "workbuddy-desktop.info").unwrap_or(false),
        }));
    }
    let active = active_auth_file();
    json!({
        "platform": if cfg!(target_os = "windows") { "windows" } else if cfg!(target_os = "macos") { "macos" } else { "linux" },
        "active": active.as_ref().map(|p| p.to_string_lossy().into_owned()),
        "candidates": rows,
        "seal_ready": at_rest_seal_ready(),
    })
}

/// 检测登录态文件中的 accessToken 是否为「新版客户端加密格式」：
/// 值为 Object 且含 "$wbEncrypted" 标记（如 {"$wbEncrypted":1,"envelope":"..."}）。
/// 该格式由官方客户端加密落盘（5.6.0 起，AES-256-GCM 字段级信封），Hub 通过官方
/// WorkBuddy.exe 取钥解密（见 decrypt_envelope_fields）；本函数保留用于诊断与前端提示。
pub fn auth_token_encrypted() -> Option<String> {
    for p in auth_candidates() {
        if let Ok(s) = std::fs::read_to_string(&p) {
            if let Ok(d) = serde_json::from_str::<Value>(&s) {
                if let Some(t) = d.get("auth").and_then(|a| a.get("accessToken")) {
                    if t.is_object() && t.get("$wbEncrypted").is_some() {
                        return Some(p.to_string_lossy().into_owned());
                    }
                }
            }
        }
    }
    None
}

// ---------------------------------------------------------------------------
// $wbEncrypted 字段信封解密（WorkBuddy 5.6.0+）
//
// 加密体系（规则逐行取自官方 app.asar 的 at-rest-crypto chunk，勿凭记忆改动）：
//   key   = sha256(utf8(atRestSecretKey))            —— atRestSecretKey 来自官方
//           WorkBuddy.exe 的 native binding（loggerGet），经 ELECTRON_RUN_AS_NODE=1 调用；
//   keyId = sha256(key).hex[..16]；
//   字段信封 = base64(JSON {suite:1, keyId, nonce(b64,12B), authTag(b64,16B), ciphertext(b64)})；
//   解密   = AES-256-GCM(key, nonce, authTagLen 16)，
//   AAD    = "WB-AAD\0" | 0x01 | lenPrefixed("WBEV1") | lenPrefixed("sym-v1")
//            | uint32BE(suite) | lenPrefixed(keyId) | [2 /*field framing*/]
//            | [0 /*无 sequence*/] | [0 /*final undefined*/]。
//
// 实现方式：整段解密脚本跑在官方 WorkBuddy.exe（node 模式）内——binding 取钥与
// crypto 解密同进程完成，密钥不落盘、不出进程；Hub 仅投递信封字段、回收明文。
// 只解用户本机自己的登录态（与 88lin/workbuddy-auto-signin#7、WorkDaddy#244 同类实现）。
// ---------------------------------------------------------------------------

const WB_DECRYPT_JS: &str = r#"
const node_crypto = require('crypto');
function lp(s) { const b = Buffer.from(s, 'utf8'); const l = Buffer.alloc(4); l.writeUInt32BE(b.length); return Buffer.concat([l, b]); }
function u32(v) { const b = Buffer.alloc(4); b.writeUInt32BE(v); return b; }
function buildAad(keyId, suite) {
  return Buffer.concat([
    Buffer.from('WB-AAD\0', 'ascii'),
    Buffer.from([1]),
    lp('WBEV1'),
    lp('sym-v1'),
    u32(suite),
    lp(keyId),
    Buffer.from([2]),
    Buffer.from([0]),
    Buffer.from([0])
  ]);
}
function isWrapper(v) { return v && typeof v === 'object' && v.$wbEncrypted === 1 && typeof v.envelope === 'string' && !v.scheme; }
function open(key, wrap) {
  const envBytes = Buffer.from(wrap.envelope, 'base64');
  const env = JSON.parse(envBytes.toString('utf8'));
  if (env.suite !== 1) throw new Error('unsupported suite ' + env.suite);
  const d = node_crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(env.nonce, 'base64'), { authTagLength: 16 });
  d.setAAD(buildAad(env.keyId, env.suite));
  d.setAuthTag(Buffer.from(env.authTag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(env.ciphertext, 'base64')), d.final()]).toString('utf8');
}
let input = '';
process.stdin.on('data', (c) => { input += c; });
process.stdin.on('end', () => {
  try {
    const n = process._linkedBinding('electron_browser_workbuddy_storage');
    const payload = JSON.parse(n.loggerGet());
    const req = JSON.parse(input || '{}');
    // 模式一：只要密钥（Windows 侧加密回写用 —— Hub 没有 macOS 那样的 at-rest-key 文件，
    // 必须靠官方 binding 取原始 secret 再由 Rust 派生 AES key）
    if (req.wantKey) {
      process.stdout.write(JSON.stringify({ ok: true, atRestSecretKey: payload.atRestSecretKey }));
      return;
    }
    const key = node_crypto.createHash('sha256').update(payload.atRestSecretKey, 'utf8').digest();
    const fields = req.fields || {};
    const out = {};
    for (const [name, v] of Object.entries(fields)) {
      if (isWrapper(v)) {
        try { out[name] = { ok: true, value: open(key, v) }; }
        catch (e) { out[name] = { ok: false, err: String((e && e.message) || e) }; }
      } else if (typeof v === 'string') {
        out[name] = { ok: true, value: v };
      } else {
        out[name] = { ok: false, err: 'unsupported value type' };
      }
    }
    process.stdout.write(JSON.stringify({ ok: true, out }));
  } catch (e) {
    process.stdout.write(JSON.stringify({ ok: false, err: String((e && e.message) || e) }));
  }
});
"#;

// ===== v0.6.13 WorkBuddy.exe 解析：自动检测优先，手选兜底 =====
// 优先级：①正在运行的客户端进程真实路径（最可靠，客户端开着就能抓到）
//        ②注册表 NSIS 卸载信息 InstallLocation（客户端没开也能找到）
//        ③标准安装路径（LOCALAPPDATA / Program Files / macOS /Applications）
//        ④设置面板手选路径（hub_settings.json，自动检测全失败时兜底）
//        ⑤WORKBUDDY_EXE 环境变量（向后兼容）
// 昂贵检测（进程/注册表）带 60s TTL 缓存，且只在缓存失效时执行一次。

const DETECT_TTL: std::time::Duration = std::time::Duration::from_secs(60);

type DetectCache = std::collections::HashMap<&'static str, (std::time::Instant, Option<std::path::PathBuf>)>;

fn detect_cache() -> &'static std::sync::Mutex<DetectCache> {
    use std::sync::OnceLock;
    static CACHE: OnceLock<std::sync::Mutex<DetectCache>> = OnceLock::new();
    CACHE.get_or_init(|| std::sync::Mutex::new(std::collections::HashMap::new()))
}

fn cached_detect(key: &'static str, f: impl FnOnce() -> Option<std::path::PathBuf>) -> Option<std::path::PathBuf> {
    let now = std::time::Instant::now();
    if let Ok(mut m) = detect_cache().lock() {
        if let Some((t, v)) = m.get(key) {
            if now.duration_since(*t) < DETECT_TTL { return v.clone(); }
        }
        let val = f();
        m.insert(key, (now, val.clone()));
        val
    } else {
        None
    }
}

/// 隐藏控制台窗口（GUI 父进程 spawn 子进程时避免黑框闪烁）
fn hidden_cmd(program: &str) -> std::process::Command {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let mut c = std::process::Command::new(program);
        c.creation_flags(0x08000000); // CREATE_NO_WINDOW
        c
    }
    #[cfg(not(windows))]
    {
        std::process::Command::new(program)
    }
}

/// 自动检测①：正在运行的 WorkBuddy.exe 的真实路径
fn detect_running_exe() -> Option<std::path::PathBuf> {
    cached_detect("running", || {
        if cfg!(windows) {
            let out = hidden_cmd("powershell")
                .args(["-NoProfile", "-Command",
                    "(Get-Process WorkBuddy -ErrorAction SilentlyContinue | Select-Object -First 1).Path"])
                .output().ok()?;
            let s = String::from_utf8_lossy(&out.stdout).trim().to_string();
            if s.ends_with(".exe") { Some(std::path::PathBuf::from(s)) } else { None }
        } else if cfg!(target_os = "macos") {
            // 国内版进程名 WorkBuddy，海外版（WorkBuddy AI）为 WorkBuddyAI —— 两个都要认
            for proc_name in ["WorkBuddy", "WorkBuddyAI"] {
                let Ok(out) = std::process::Command::new("pgrep")
                    .args(["-x", proc_name]).output() else { continue };
                let Some(pid) = String::from_utf8_lossy(&out.stdout).lines().next().map(|x| x.trim().to_string()) else { continue };
                if pid.is_empty() { continue; }
                let out2 = std::process::Command::new("ps").args(["-p", &pid, "-o", "command="]).output().ok()?;
                let s = String::from_utf8_lossy(&out2.stdout).trim().to_string();
                if !s.is_empty() { return Some(std::path::PathBuf::from(s)); }
            }
            None
        } else if cfg!(target_os = "linux") {
            // Linux 官方 deb 主进程名 workbuddy（Exec=/opt/WorkBuddy/workbuddy）
            let Ok(out) = std::process::Command::new("pgrep").args(["-x", "workbuddy"]).output() else { return None; };
            // `?` 在闭包返回 Option 时等价于「None 则提前 return None」，比 let-else 更紧凑
            let pid = String::from_utf8_lossy(&out.stdout).lines().next().map(|x| x.trim().to_string())?;
            if pid.is_empty() { return None; }
            let out2 = std::process::Command::new("ps").args(["-p", &pid, "-o", "command="]).output().ok()?;
            let s = String::from_utf8_lossy(&out2.stdout).trim().to_string();
            if !s.is_empty() { Some(std::path::PathBuf::from(s)) } else { None }
        } else {
            None
        }
    })
}

/// 自动检测②：注册表 NSIS 卸载信息里的 InstallLocation
fn detect_registry_exe() -> Option<std::path::PathBuf> {
    cached_detect("registry", || {
        if !cfg!(windows) { return None; }
        for key in [
            r"HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\WorkBuddy",
            r"HKLM\Software\Microsoft\Windows\CurrentVersion\Uninstall\WorkBuddy",
            r"HKLM\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\WorkBuddy",
            r"HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\WorkBuddyAI",
            r"HKLM\Software\Microsoft\Windows\CurrentVersion\Uninstall\WorkBuddyAI",
        ] {
            if let Ok(out) = hidden_cmd("reg").args(["query", key, "/v", "InstallLocation"]).output() {
                let s = String::from_utf8_lossy(&out.stdout);
                for line in s.lines() {
                    if let Some(idx) = line.find("REG_SZ") {
                        let dir = line[idx + 6..].trim().trim_matches('"');
                        if !dir.is_empty() {
                            for exe in ["WorkBuddy.exe", "WorkBuddyAI.exe"] {
                                let p = std::path::Path::new(dir).join(exe);
                                if p.is_file() { return Some(p); }
                            }
                        }
                    }
                }
            }
        }
        None
    })
}

/// 手选路径（设置面板写 hub_settings.json；便携式，与 hub exe 同目录）
pub fn hub_settings_file() -> Option<std::path::PathBuf> {
    std::env::current_exe().ok().and_then(|p| p.parent().map(|d| d.join("hub_settings.json")))
}

pub fn load_manual_exe() -> Option<std::path::PathBuf> {
    let f = hub_settings_file()?;
    let Ok(s) = std::fs::read_to_string(&f) else { return None; };
    let Ok(v) = serde_json::from_str::<Value>(&s) else { return None; };
    let p = v.get("workbuddy_exe")?.as_str()?.trim().to_string();
    if p.is_empty() { return None; }
    Some(std::path::PathBuf::from(p))
}

pub fn save_manual_exe(path: &str) -> Result<(), String> {
    let Some(f) = hub_settings_file() else { return Err("无法定位设置文件目录".into()); };
    // 空路径 = 清除手选，恢复纯自动检测
    if path.trim().is_empty() {
        serde_json::to_writer_pretty(std::fs::File::create(&f).map_err(|e| e.to_string())?,
            &json!({ "workbuddy_exe": Value::Null, "saved_at": chrono::Local::now().to_rfc3339() }))
            .map_err(|e| e.to_string())?;
        return Ok(());
    }
    let p = std::path::Path::new(path.trim());
    if !p.is_file() { return Err(format!("文件不存在：{}", path.trim())); }
    let name_ok = p.file_name().map(|n| {
        let n = n.to_string_lossy().to_lowercase();
        n == "workbuddy.exe" || n == "workbuddy"
            || n == "workbuddyai.exe" || n == "workbuddyai"
    }).unwrap_or(false);
    if !name_ok { return Err("请选择名为 WorkBuddy.exe / WorkBuddyAI.exe 的文件".into()); }
    serde_json::to_writer_pretty(std::fs::File::create(&f).map_err(|e| e.to_string())?,
        &json!({ "workbuddy_exe": path.trim(), "saved_at": chrono::Local::now().to_rfc3339() }))
        .map_err(|e| e.to_string())
}

/// 候选列表（顺序即优先级；调用方自行过滤 is_file）
/// 解析 `5.12.1` 这类版本号成可比较的数值（段数不足 3 视为无效）
fn semver_key(s: &str) -> Option<u64> {
    let parts: Vec<u64> = s.trim().split('.').filter_map(|x| x.parse().ok()).collect();
    if parts.len() < 3 { return None; }
    Some(parts[0] * 1_000_000 + parts[1] * 1_000 + parts[2])
}

/// 在安装根下找 `versions/<ver>/WorkBuddy-app.exe`（5.12+ 双层架构的真正主程序），
/// 返回 (版本号字符串, 路径)，取版本最大者。
fn versions_app_exe(root: &std::path::Path) -> Option<(String, std::path::PathBuf)> {
    let rd = std::fs::read_dir(root.join("versions")).ok()?;
    let mut best: Option<(u64, String, std::path::PathBuf)> = None;
    for e in rd.flatten() {
        if !e.path().is_dir() { continue; }
        let name = e.file_name().to_string_lossy().to_string();
        let exe = e.path().join("WorkBuddy-app.exe");
        if !exe.is_file() { continue; }
        let key = semver_key(&name).unwrap_or(0);
        if best.as_ref().map(|(k, _, _)| key > *k).unwrap_or(true) {
            best = Some((key, name, exe));
        }
    }
    best.map(|(_, n, p)| (n, p))
}

/// 从任意候选 exe 反推安装根：`<root>ersions\<ver>\WorkBuddy-app.exe` → `<root>`；
/// `<root>\WorkBuddy.exe` → `<root>`。
fn install_root_of(exe: &std::path::Path) -> Option<std::path::PathBuf> {
    let par = exe.parent()?;
    let is_ver_dir = par.file_name()
        .map(|n| semver_key(&n.to_string_lossy()).is_some()
            || par.file_name().map(|f| f == "versions").unwrap_or(false))
        .unwrap_or(false);
    if is_ver_dir {
        // 版本目录或 versions 目录：再上跳
        if par.file_name().map(|n| n == "versions").unwrap_or(false) {
            par.parent().map(|x| x.to_path_buf())
        } else {
            par.parent()?.parent().map(|x| x.to_path_buf())
        }
    } else {
        Some(par.to_path_buf())
    }
}

fn wb_exe_candidates() -> Vec<std::path::PathBuf> {
    let mut v: Vec<std::path::PathBuf> = Vec::new();
    let push = |p: Option<std::path::PathBuf>, v: &mut Vec<std::path::PathBuf>| {
        if let Some(p) = p { if !v.contains(&p) { v.push(p); } }
    };
    // ⓿ 5.12+ 双层架构：优先直接用 versions/<ver>/WorkBuddy-app.exe（绕过 .NET 启动器）。
    // 启动器会做完整性校验/激活门禁（失败即 rc=2 并弹 "cannot start safely"），
    // 且不再透传旧劫持协议依赖的 stdout 握手（issue #8 实测）。
    if cfg!(windows) {
        let mut roots: Vec<std::path::PathBuf> = Vec::new();
        if let Some(r) = detect_running_exe().as_deref().and_then(install_root_of) { roots.push(r); }
        if let Some(r) = detect_registry_exe().as_deref().and_then(install_root_of) { roots.push(r); }
        if let Ok(local) = std::env::var("LOCALAPPDATA") {
            roots.push(std::path::Path::new(&local).join("Programs").join("WorkBuddy"));
        }
        if let Ok(pf) = std::env::var("ProgramFiles") {
            roots.push(std::path::Path::new(&pf).join("WorkBuddy"));
        }
        for root in roots {
            if let Some((_ver, exe)) = versions_app_exe(&root) {
                push(Some(exe), &mut v);
                break;
            }
        }
    }
    // ①自动：正在运行的客户端
    push(detect_running_exe(), &mut v);
    // ②自动：注册表
    push(detect_registry_exe(), &mut v);
    // ③自动：标准路径（LOCALAPPDATA 缺失时从 USERPROFILE 推导，任务计划/服务上下文可能给最小环境块）
    if cfg!(windows) {
        let local = std::env::var("LOCALAPPDATA").ok().or_else(|| {
            std::env::var("USERPROFILE").ok().map(|h| {
                std::path::Path::new(&h).join("AppData").join("Local").to_string_lossy().into_owned()
            })
        });
        if let Some(local) = local {
            push(Some(std::path::Path::new(&local).join("Programs").join("WorkBuddy").join("WorkBuddy.exe")), &mut v);
            // 海外版：WorkBuddy AI 安装为 %LOCALAPPDATA%\Programs\WorkBuddyAI\WorkBuddyAI.exe
            push(Some(std::path::Path::new(&local).join("Programs").join("WorkBuddyAI").join("WorkBuddyAI.exe")), &mut v);
        }
        if let Ok(pf) = std::env::var("ProgramFiles") {
            push(Some(std::path::Path::new(&pf).join("WorkBuddy").join("WorkBuddy.exe")), &mut v);
        }
        if let Ok(pf86) = std::env::var("ProgramFiles(x86)") {
            push(Some(std::path::Path::new(&pf86).join("WorkBuddy").join("WorkBuddy.exe")), &mut v);
        }
    } else if cfg!(target_os = "macos") {
        push(Some(std::path::PathBuf::from("/Applications/WorkBuddy.app/Contents/MacOS/WorkBuddy")), &mut v);
    } else if cfg!(target_os = "linux") {
        // 原生安装（deb/rpm）：官方 .desktop 实锤 Exec=/opt/WorkBuddy/workbuddy
        push(Some(std::path::PathBuf::from("/opt/WorkBuddy/workbuddy")), &mut v);
        // flatpak 安装没有直接可执行文件（启动走 `flatpak run com.tencent.WorkBuddy`），
        // 这里不塞伪路径，避免诊断面板出现永不存在项；env 面板的 bundle 探测另行处理。
    }
    // ④兜底：设置面板手选  ⑤兜底：环境变量（向后兼容）
    push(load_manual_exe(), &mut v);
    if let Ok(p) = std::env::var("WORKBUDDY_EXE") {
        if !p.trim().is_empty() { push(Some(std::path::PathBuf::from(p.trim())), &mut v); }
    }
    v
}

/// 诊断视图：给设置面板展示检测结果（每次现算）
pub fn wb_exe_diagnostics() -> Value {
    let all = wb_exe_candidates();
    let items: Vec<Value> = all.iter().map(|p| json!({
        "path": p.to_string_lossy(),
        "exists": p.is_file(),
    })).collect();
    let effective = all.iter().find(|p| p.is_file()).map(|p| p.to_string_lossy().into_owned());
    let manual = load_manual_exe().map(|p| p.to_string_lossy().into_owned());
    json!({
        "effective": effective,
        "candidates": items,
        "manual": manual,
        "env": std::env::var("WORKBUDDY_EXE").ok(),
        "settings_file": hub_settings_file().map(|p| p.to_string_lossy().into_owned()),
        "arch": client_arch(),
    })
}

/// 客户端启动架构探测（v0.6.34，issue #8）：
/// 5.12+ 由「.NET 启动器 WorkBuddy.exe + versions/<ver>/WorkBuddy-app.exe」双层组成。
/// 启动器带完整性校验/激活门禁，且不再输出旧劫持协议的 stdout 握手 —— 必须先识别架构，
/// 否则切换会表现为「劫持失败 + get_all 超时」，甚至触发官方 "cannot start safely" 弹窗。
pub fn client_arch() -> Value {
    if cfg!(target_os = "linux") {
        // Linux：flatpak（无直接 exe，legacy_hijack/launcher 概念不适用）或原生单体二进制
        let effective = wb_exe_candidates().into_iter().find(|p| p.is_file())
            .map(|p| p.to_string_lossy().into_owned());
        let root = if std::path::Path::new("/opt/WorkBuddy").is_dir() {
            json!("/opt/WorkBuddy")
        } else {
            Value::Null
        };
        return json!({
            "version": Value::Null,
            "launcher": false,
            "app_exe": effective.clone(),
            "install_root": root,
            "effective_exe": effective,
            "legacy_hijack": false,
        });
    }
    if cfg!(windows) {
        let cands = wb_exe_candidates();
        let effective = cands.iter().find(|p| p.is_file()).cloned();
        // 安装根：优先从实际命中的 exe 推，其次从任一候选推
        let root = effective.as_deref().and_then(install_root_of)
            .or_else(|| cands.first().and_then(|p| install_root_of(p)));
        let ver_app = root.as_deref().and_then(versions_app_exe);
        // 版本号：versions 目录名优先，其次 activation.record
        let ver = ver_app.as_ref().map(|(v, _)| v.clone()).or_else(|| {
            root.as_deref()
                .and_then(|r| std::fs::read_to_string(r.join("activation.record")).ok())
                .and_then(|t| {
                    t.lines().find_map(|l| {
                        let l = l.trim();
                        l.strip_prefix("version=").map(|v| v.trim().to_string())
                    })
                })
        });
        let launcher = ver.as_deref().and_then(semver_key).map(|k| k >= 5_012_000).unwrap_or(false);
        return json!({
            "version": ver,
            "launcher": launcher,
            "app_exe": ver_app.map(|(_, p)| p.to_string_lossy().into_owned()),
            "install_root": root.map(|p| p.to_string_lossy().into_owned()),
            "effective_exe": effective.map(|p| p.to_string_lossy().into_owned()),
            "legacy_hijack": !launcher,
        });
    }
    // macOS：单体结构，Info.plist 即版本
    let plist = "/Applications/WorkBuddy.app/Contents/Info.plist";
    let ver = std::fs::read_to_string(plist).ok().and_then(|t| {
        t.lines().position(|l| l.contains("CFBundleShortVersionString"))
            .and_then(|i| t.lines().nth(i + 1))
            .and_then(|l| l.split('>').nth(1).map(|x| x.split('<').next().unwrap_or("").trim().to_string()))
    });
    json!({
        "version": ver,
        "launcher": false,
        "app_exe": null,
        "install_root": "/Applications/WorkBuddy.app",
        "legacy_hijack": true,
    })
}

fn is_field_envelope(v: &Value) -> bool {
    v.is_object()
        && v.get("$wbEncrypted").and_then(|x| x.as_i64()) == Some(1)
        && v.get("envelope").map(|e| e.is_string()).unwrap_or(false)
        && v.get("scheme").is_none()
}

// 不向应用包写入日志；调试模式只允许固定事件名，禁止输出调用参数和响应。
fn dbg_log(_msg: &str) {
    #[cfg(debug_assertions)]
    for event in ["spawn FAILED", "BAD-STDOUT", "NONZERO", "TIMEOUT/WAIT-ERR"] {
        if _msg.starts_with(event) {
            eprintln!("workbuddy worker: {event}");
            break;
        }
    }
}

/// 调官方 WorkBuddy.exe（node 模式）批量解密信封字段；input_json = {"fields": {...}}。
/// 成功返回 stdout 的最后一行 JSON，失败返回 None。
/// 健壮性（v0.6.11）：每个候选 exe 最多尝试 3 次（间隔 400ms/900ms）+ 单次 20s 超时 +
/// 子进程 cwd 设为 exe 所在目录（schtasks 启动时 cwd=System32，规避一切 cwd 相关怪异）。
fn run_wb_decrypt_worker(input_json: &str) -> Option<String> {
    use std::io::Write;
    use std::process::{Command, Stdio};
    use std::time::{Duration, Instant};
    let cands = wb_exe_candidates();
    dbg_log(&format!("=== call: input {} bytes, candidates {:?}, cwd {:?}",
        input_json.len(),
        cands.iter().map(|c| c.to_string_lossy().into_owned()).collect::<Vec<_>>(),
        std::env::current_dir().map(|d| d.to_string_lossy().into_owned()),
    ));
    for exe in cands {
        if !exe.is_file() { dbg_log(&format!("skip (not file): {}", exe.display())); continue; }
        for attempt in 0..3 {
            let t0 = Instant::now();
            let spawned = Command::new(&exe)
                .env("ELECTRON_RUN_AS_NODE", "1")
                .current_dir(exe.parent().unwrap_or(std::path::Path::new(".")))
                .arg("-e")
                .arg(WB_DECRYPT_JS)
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::piped())
                .spawn();
            let Ok(mut child) = spawned else {
                dbg_log(&format!("spawn FAILED attempt {}: {:?} exe={}", attempt, spawned.err(), exe.display()));
                continue;
            };
            if let Some(mut si) = child.stdin.take() {
                let _ = si.write_all(input_json.as_bytes());
            } // drop 关闭 stdin，worker 收到 end 事件
            // 20s 超时兜底：worker 偶发卡住时不拖死整个后端加载
            let deadline = Instant::now() + Duration::from_secs(20);
            let output = loop {
                match child.try_wait() {
                    Ok(Some(_)) => {
                        break child.wait_with_output().ok();
                    }
                    Ok(None) => {
                        if Instant::now() >= deadline {
                            let _ = child.kill();
                            let _ = child.wait();
                            break None;
                        }
                        std::thread::sleep(Duration::from_millis(50));
                    }
                    Err(_) => break None,
                }
            };
            if let Some(o) = output {
                if o.status.success() {
                    let s = String::from_utf8_lossy(&o.stdout);
                    let s = s.trim();
                    let line = s.rsplit('\n').next().unwrap_or(s);
                    if line.starts_with('{') {
                        dbg_log(&format!("OK attempt {} exe={} {:.1}s", attempt, exe.display(), t0.elapsed().as_secs_f32()));
                        return Some(line.to_string());
                    }
                    dbg_log(&format!("BAD-STDOUT attempt {} exe={} {:.1}s rc={:?} stdout_tail={:?} stderr_tail={:?}",
                        attempt, exe.display(), t0.elapsed().as_secs_f32(), o.status.code(),
                        s.chars().rev().take(160).collect::<String>().chars().rev().collect::<String>(),
                        String::from_utf8_lossy(&o.stderr).chars().rev().take(200).collect::<String>().chars().rev().collect::<String>(),
                    ));
                } else {
                    dbg_log(&format!("NONZERO attempt {} exe={} {:.1}s rc={:?} stdout_tail={:?} stderr_tail={:?}",
                        attempt, exe.display(), t0.elapsed().as_secs_f32(), o.status.code(),
                        String::from_utf8_lossy(&o.stdout).chars().rev().take(160).collect::<String>().chars().rev().collect::<String>(),
                        String::from_utf8_lossy(&o.stderr).chars().rev().take(200).collect::<String>().chars().rev().collect::<String>(),
                    ));
                }
            } else {
                dbg_log(&format!("TIMEOUT/WAIT-ERR attempt {} exe={} {:.1}s", attempt, exe.display(), t0.elapsed().as_secs_f32()));
            }
            // 指数退避后重试（400ms/900ms），避免同刻连打
            if attempt < 2 { std::thread::sleep(Duration::from_millis(if attempt == 0 { 400 } else { 900 })); }
        }
    }
    dbg_log("=> ALL ATTEMPTS FAILED");
    None
}

/// 批量解密登录态（内存视图）中的 $wbEncrypted 字段信封：auth.accessToken/refreshToken、
/// account.nickname/phoneNumber、allAccounts[].nickname/phoneNumber。绝不回写原文件。
/// 返回是否有字段被解密替换（替换失败的信封保持原样，由上层诊断兜底）。
pub fn decrypt_envelope_fields(d: &mut Value) -> bool {
    // v0.6.12 关键修复：token 采集键必须带 "auth." 前缀 —— 回填循环按
    // "auth."/"account."/"allAccounts." 前缀分发，裸名 "accessToken" 永远匹配不上，
    // 导致 token 从未被回填（nickname 却能回填→函数返回 true），load_login 拿到
    // 空 token 返回 None，整个 UI 表现为「自动解密失败」。
    let mut fields = serde_json::Map::new();
    if let Some(auth) = d.get("auth") {
        for k in ["accessToken", "refreshToken"] {
            if let Some(v) = auth.get(k) {
                if is_field_envelope(v) { fields.insert(format!("auth.{k}"), v.clone()); }
            }
        }
    }
    if let Some(acc) = d.get("account") {
        for k in ["nickname", "phoneNumber"] {
            if let Some(v) = acc.get(k) {
                if is_field_envelope(v) { fields.insert(format!("account.{k}"), v.clone()); }
            }
        }
    }
    if let Some(arr) = d.get("allAccounts").and_then(|x| x.as_array()) {
        for (i, a) in arr.iter().enumerate() {
            for k in ["nickname", "phoneNumber"] {
                if let Some(v) = a.get(k) {
                    if is_field_envelope(v) { fields.insert(format!("allAccounts.{i}.{k}"), v.clone()); }
                }
            }
        }
    }
    if fields.is_empty() { return false; }

    // macOS 路径：原生 Rust 解密（密钥文件 ~/.workbuddy-account-hub/at-rest-key，
    // 由 scripts/extract-mac-at-rest-key.mjs 一次性提取）。Win 的解密 worker 依赖
    // 官方 WorkBuddy.exe，在 macOS 上不存在候选 → 直接走本地密钥解密。
    if !cfg!(target_os = "windows") {
        if wb_enc::key_file_path().is_file() {
            let Ok(key) = wb_enc::load_at_rest_key() else {
                dbg_log("macOS 原生解密：密钥文件存在但读取/派生失败");
                return false;
            };
            let mut any = false;
            for (name, v) in &fields {
                if let Ok(Some(plain)) = wb_enc::auth_field_string(v, &key) {
                    if set_field_by_path(d, name, plain) { any = true; }
                }
            }
            if any { return true; }
            dbg_log("macOS 原生解密：全部字段解密失败（密钥可能不匹配，重新跑 extract-mac-at-rest-key.mjs）");
            return false;
        }
        dbg_log("macOS 原生解密：密钥文件缺失，请运行 scripts/extract-mac-at-rest-key.mjs");
        return false;
    }

    let Some(out_line) = run_wb_decrypt_worker(&json!({ "fields": fields }).to_string()) else { return false; };
    let Ok(parsed) = serde_json::from_str::<Value>(&out_line) else { return false; };
    if parsed.get("ok").and_then(|x| x.as_bool()) != Some(true) { return false; }
    let Some(res) = parsed.get("out").and_then(|x| x.as_object()) else { return false; };
    let mut any = false;
    for (name, entry) in res {
        if entry.get("ok").and_then(|x| x.as_bool()) != Some(true) { continue; }
        let Some(val) = entry.get("value").and_then(|x| x.as_str()) else { continue; };
        let new_v = Value::String(val.to_string());
        if let Some(rest) = name.strip_prefix("auth.") {
            if let Some(a) = d.get_mut("auth") {
                if a.get(rest).is_some() { a[rest] = new_v; any = true; }
            }
        } else if let Some(rest) = name.strip_prefix("account.") {
            if let Some(a) = d.get_mut("account") {
                if a.get(rest).is_some() { a[rest] = new_v; any = true; }
            }
        } else if let Some(rest) = name.strip_prefix("allAccounts.") {
            let mut it = rest.splitn(2, '.');
            if let (Some(idx), Some(k)) = (it.next(), it.next()) {
                if let Ok(i) = idx.parse::<usize>() {
                    if let Some(a) = d.get_mut("allAccounts").and_then(|x| x.get_mut(i)) {
                        if a.get(k).is_some() { a[k] = new_v; any = true; }
                    }
                }
            }
        }
    }
    any
}

/// 本机 at-rest 派生密钥（`sha256(atRestSecretKey)`），用于字段信封的加/解密。
///
/// 取钥优先级：
///   1. `~/.workbuddy-account-hub/at-rest-key`（macOS：由 extract-mac-at-rest-key.mjs
///      一次性提取，落盘复用，零开销）；
///   2. Windows：Hub 没有等价密钥文件，改由官方 `WorkBuddy.exe`（node 模式）通过
///      native binding 现取 `atRestSecretKey`，再在 Rust 侧派生 —— 密钥不落盘，
///      与客户端同源，保证加密出的信封客户端一定能解开。
///
/// 返回 Err 时调用方**不得**以明文回写加密登录态（会写坏登录态）。
pub fn at_rest_key() -> Result<[u8; 32], String> {
    // v0.7.25（issue #15）：密钥是安装级机器密钥（sha256(atRestSecretKey)），与本机所有账号
    // 共用、进程生命周期内不变 → 进程内缓存。Windows 无密钥文件时每次取钥都要 spawn 官方
    // exe（0.2~0.5s），get_all 链路多处解密各自触发，14 账号机器累积轻松超时。
    static CACHE: std::sync::OnceLock<Result<[u8; 32], String>> = std::sync::OnceLock::new();
    if let Some(cached) = CACHE.get() {
        return cached.clone();
    }
    let k = if let Ok(k) = wb_enc::load_at_rest_key() {
        Ok(k)
    } else {
        at_rest_key_from_worker()
    };
    let _ = CACHE.set(k.clone());
    k
}

/// 无密钥文件时的取钥兜底（按平台分实现，避免 `#[cfg]` 块造成函数尾部类型不一致）。
#[cfg(target_os = "windows")]
fn at_rest_key_from_worker() -> Result<[u8; 32], String> {
    use sha2::{Digest, Sha256};
    let Some(line) = run_wb_decrypt_worker(r#"{"wantKey":true}"#) else {
        return Err("无法通过官方 WorkBuddy.exe 取得 at-rest 密钥（客户端未安装/路径未配置）".into());
    };
    let parsed: Value =
        serde_json::from_str(&line).map_err(|e| format!("取钥输出不是合法 JSON: {e}"))?;
    if parsed.get("ok").and_then(|x| x.as_bool()) != Some(true) {
        let detail = parsed.get("err").and_then(|x| x.as_str()).unwrap_or("未知错误");
        return Err(format!("官方客户端拒绝提供 at-rest 密钥: {detail}"));
    }
    let secret = parsed
        .get("atRestSecretKey")
        .and_then(|x| x.as_str())
        .filter(|s| !s.is_empty())
        .ok_or("取钥返回的 atRestSecretKey 为空")?;
    dbg_log("at_rest_key: 已由 WorkBuddy.exe worker 取到 secret（Windows）");
    let digest = Sha256::digest(secret.as_bytes());
    let mut k = [0u8; 32];
    k.copy_from_slice(&digest);
    Ok(k)
}

#[cfg(not(target_os = "windows"))]
fn at_rest_key_from_worker() -> Result<[u8; 32], String> {
    Err("未找到 at-rest 密钥文件，请先运行 scripts/extract-mac-at-rest-key.mjs".into())
}

/// 是否具备「把明文字段重新封成 $wbEncrypted 信封」的能力。
///
/// 判定依据：能取到 at-rest 密钥，且（若存在 keyblob）派生出的 keyId 与
/// `protectorKeyId` 一致 —— 不一致说明密钥已轮换，用它加密出来的信封客户端解不开。
/// 不具备时调用方必须**拒绝以明文回写**，而不是悄悄降级。
pub fn at_rest_seal_ready() -> bool {
    let Ok(key) = at_rest_key() else { return false; };
    // keyblob 缺失时按「可加密」处理（部分环境不落 keyblob），但若存在则必须匹配
    wb_enc::key_matches_device(&key).unwrap_or(true)
}

/// 把登录态文档里的敏感明文字段重新封装成 `$wbEncrypted` 信封（`decrypt_envelope_fields` 的逆运算）。
///
/// 采集/回填规则与解密侧严格对称，并额外覆盖 `accounts` 数组（切换写回时会构造它）：
///   `auth.accessToken`、`auth.refreshToken`、`account.{nickname,phoneNumber}`、
///   `accounts[].{nickname,phoneNumber}`、`allAccounts[].{nickname,phoneNumber}`。
///
/// 已是信封的字段原样跳过（不会二次加密），空值跳过。
/// 返回 (封装成功的字段数, 失败详情)。失败详情非空时调用方**不得落盘**——明文 token
/// 写进加密登录态文件会让客户端读不出登录态（切换"报成功但没生效"）。
pub fn seal_sensitive_fields(d: &mut Value) -> (usize, Vec<String>) {
    const ACCOUNT_KEYS: &[&str] = &["nickname", "phoneNumber"];

    let Ok(key) = at_rest_key() else {
        return (0, vec!["at-rest 密钥不可用（无法取钥 → 为避免写明文，本次不落盘）".into()]);
    };

    let mut sealed = 0usize;
    let mut errs: Vec<String> = Vec::new();

    // auth.*：token 两个字段
    if let Some(auth) = d.get_mut("auth") {
        for k in ["accessToken", "refreshToken"] {
            seal_one(auth, k, &format!("auth.{k}"), &key, &mut sealed, &mut errs);
        }
    }
    // account：单对象
    if let Some(acc) = d.get_mut("account") {
        for k in ACCOUNT_KEYS {
            seal_one(acc, k, &format!("account.{k}"), &key, &mut sealed, &mut errs);
        }
    }
    // accounts / allAccounts：数组
    for container in ["accounts", "allAccounts"] {
        if let Some(arr) = d.get_mut(container).and_then(|x| x.as_array_mut()) {
            for (i, item) in arr.iter_mut().enumerate() {
                for k in ACCOUNT_KEYS {
                    seal_one(item, k, &format!("{container}.{i}.{k}"), &key, &mut sealed, &mut errs);
                }
            }
        }
    }
    (sealed, errs)
}

/// 封装 obj[key]：仅当它是非空明文字符串时处理；已是信封或空值则原样跳过。
fn seal_one(
    obj: &mut Value,
    key: &str,
    path: &str,
    key_bytes: &[u8; 32],
    sealed: &mut usize,
    errs: &mut Vec<String>,
) {
    let Some(slot) = obj.get(key) else { return; };
    let Some(plain) = slot.as_str() else { return }; // 已是信封（Object）或 null → 跳过
    if plain.is_empty() {
        return;
    }
    match wb_enc::encrypt_field(plain, key_bytes) {
        Ok(env) => {
            obj[key] = env;
            *sealed += 1;
        }
        Err(e) => errs.push(format!("{path}: {e}")),
    }
}

/// 批量解密独立的 $wbEncrypted 信封字段（不依赖登录态文档形状，供 vault 快照昵称等场景）。
/// 入参为 name → 信封值 的 map；返回同 key 的 map，解密失败的值为 None。
/// macOS：进程内原生密钥解密（无额外开销）；
/// Windows：所有字段合并为一次官方 WorkBuddy.exe worker 调用，避免逐字段起进程。
pub fn decrypt_envelope_map(
    fields: &serde_json::Map<String, Value>,
) -> std::collections::BTreeMap<String, Option<String>> {
    let mut out: std::collections::BTreeMap<String, Option<String>> = std::collections::BTreeMap::new();
    for k in fields.keys() {
        out.insert(k.clone(), None);
    }
    if fields.is_empty() {
        return out;
    }

    // macOS 路径：原生解密（与 decrypt_envelope_fields 非 Windows 分支同策略）
    if !cfg!(target_os = "windows") {
        let Ok(key) = wb_enc::load_at_rest_key() else {
            dbg_log("批量解密：macOS 密钥文件读取/派生失败");
            return out;
        };
        for (name, v) in fields {
            if let Ok(Some(plain)) = wb_enc::auth_field_string(v, &key) {
                out.insert(name.clone(), Some(plain));
            }
        }
        return out;
    }

    // Windows 路径：一次 worker 调用批量解密（协议同 decrypt_envelope_fields）
    let payload = json!({ "fields": fields });
    let Some(out_line) = run_wb_decrypt_worker(&payload.to_string()) else { return out; };
    let Ok(parsed) = serde_json::from_str::<Value>(&out_line) else { return out; };
    if parsed.get("ok").and_then(|x| x.as_bool()) != Some(true) { return out; }
    if let Some(res) = parsed.get("out").and_then(|x| x.as_object()) {
        for (name, entry) in res {
            if entry.get("ok").and_then(|x| x.as_bool()) != Some(true) { continue; }
            if let Some(val) = entry.get("value").and_then(|x| x.as_str()) {
                out.insert(name.clone(), Some(val.to_string()));
            }
        }
    }
    out
}

/// 按采集键路径（auth.x / account.x / allAccounts.i.x）把解密明文回填进登录态内存视图。
fn set_field_by_path(d: &mut Value, name: &str, val: String) -> bool {
    let new_v = Value::String(val);
    if let Some(rest) = name.strip_prefix("auth.") {
        if let Some(a) = d.get_mut("auth") {
            if a.get(rest).is_some() { a[rest] = new_v; return true; }
        }
    } else if let Some(rest) = name.strip_prefix("account.") {
        if let Some(a) = d.get_mut("account") {
            if a.get(rest).is_some() { a[rest] = new_v; return true; }
        }
    } else if let Some(rest) = name.strip_prefix("allAccounts.") {
        let mut it = rest.splitn(2, '.');
        if let (Some(idx), Some(k)) = (it.next(), it.next()) {
            if let Ok(i) = idx.parse::<usize>() {
                if let Some(a) = d.get_mut("allAccounts").and_then(|x| x.get_mut(i)) {
                    if a.get(k).is_some() { a[k] = new_v; return true; }
                }
            }
        }
    }
    false
}

/// 诊断：返回候选登录态路径及其存在情况（供 macOS 找不到登录态时定位真实目录）
pub fn auth_probe() -> Value {
    let platform = if cfg!(target_os = "windows") {
        "windows"
    } else if cfg!(target_os = "macos") {
        "macos"
    } else {
        "linux"
    };
    let home = home_dir().to_string_lossy().into_owned();
    let mut probed = Vec::new();
    if cfg!(target_os = "windows") {
        let local = std::env::var("LOCALAPPDATA").unwrap_or_default();
        let p = std::path::Path::new(&local)
            .join("CodeBuddyExtension")
            .join("Data")
            .join("Public")
            .join("auth")
            .join("workbuddy-desktop.info");
        probed.push(json!({ "path": p.to_string_lossy(), "exists": p.exists() }));
        // 5.13+ 客户端只读写 ~\.workbuddy\auth\（见 auth_candidates 同名分支）；
        // 这里只探旧路径，会让修好之后的诊断面板看起来和修之前一样。
        let np = home_dir()
            .join(".workbuddy")
            .join("auth")
            .join("workbuddy-desktop.info");
        probed.push(json!({ "path": np.to_string_lossy(), "exists": np.exists() }));
    } else if cfg!(target_os = "macos") {
        let asp = std::path::Path::new(&home)
            .join("Library")
            .join("Application Support");
        for app in &["CodeBuddyExtension", "WorkBuddy"] {
            let p = asp
                .join(app)
                .join("Data")
                .join("Public")
                .join("auth")
                .join("workbuddy-desktop.info");
            probed.push(json!({ "path": p.to_string_lossy(), "exists": p.exists() }));
        }
        for p in scan_auth_candidates(&asp) {
            probed.push(json!({ "path": p.to_string_lossy(), "exists": true, "via": "scan" }));
        }
    } else {
        // Linux：flatpak 精确路径 + XDG 扫描
        let flatpak_auth = std::path::Path::new(&home)
            .join(".var").join("app").join("com.tencent.WorkBuddy").join("data")
            .join("CodeBuddyExtension").join("Data").join("Public").join("auth")
            .join("workbuddy-desktop.info");
        probed.push(json!({ "path": flatpak_auth.to_string_lossy(), "exists": flatpak_auth.exists() }));
        let xdg_data = std::env::var("XDG_DATA_HOME").ok().filter(|s| !s.is_empty())
            .unwrap_or_else(|| std::path::Path::new(&home).join(".local").join("share").to_string_lossy().into_owned());
        let xdg_config = std::env::var("XDG_CONFIG_HOME").ok().filter(|s| !s.is_empty())
            .unwrap_or_else(|| std::path::Path::new(&home).join(".config").to_string_lossy().into_owned());
        for root in [std::path::PathBuf::from(&xdg_data), std::path::PathBuf::from(&xdg_config)] {
            for p in scan_auth_candidates(&root) {
                probed.push(json!({ "path": p.to_string_lossy(), "exists": true, "via": "scan" }));
            }
        }
    }
    json!({
        "platform": platform,
        "home": home,
        "probed": probed,
        "found_login": load_login().is_some(),
    })
}

pub fn jwt_payload(token: &str) -> Option<Value> {
    let p = token.split('.').nth(1)?;
    let pad = (4 - (p.len() % 4)) % 4;
    let mut s = p.to_string();
    s.push_str(&"=".repeat(pad));
    let bytes = base64_decode(&s)?;
    let v: Value = serde_json::from_slice(&bytes).ok()?;
    Some(v)
}

fn base64_decode(s: &str) -> Option<Vec<u8>> {
    // 标准 base64（PAD 已补齐）
    let mut buf = Vec::new();
    let mut acc: u32 = 0;
    let mut bits: u32 = 0;
    for c in s.bytes() {
        let v = match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            b'=' => break,
            _ => return None,
        };
        acc = (acc << 6) | (v as u32);
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            buf.push((acc >> bits) as u8);
        }
    }
    Some(buf)
}

/// 候选登录态路径，并把「客户端当前真正在读写的那个」提到最前。
///
/// 只做排序、不裁剪：活跃文件解密失败时仍要能回落到其余候选（宁可读到旧登录态，
/// 也好过整个 UI 判成未登录）。
fn auth_candidates_active_first() -> Vec<std::path::PathBuf> {
    let mut cands = auth_candidates();
    if let Some(act) = active_auth_file() {
        cands.retain(|p| p != &act);
        cands.insert(0, act);
    }
    cands
}

/// 读取本机登录态；返回 null 表示未登录
pub fn load_login() -> Option<LoginInfo> {
    for p in auth_candidates_active_first() {
        if let Ok(s) = std::fs::read_to_string(&p) {
            if let Ok(mut d) = serde_json::from_str::<Value>(&s) {
                // 新版客户端（5.6.0+）字段级加密感知：accessToken 为 $wbEncrypted 信封时，
                // 调官方 WorkBuddy.exe 取钥解密为内存视图（绝不回写原文件）
                let tok_is_env = d.get("auth").and_then(|a| a.get("accessToken")).is_some_and(is_field_envelope);
                if tok_is_env && !decrypt_envelope_fields(&mut d) {
                    dbg_log(&format!("load_login: {} 解密失败 → 未登录", p.display()));
                    continue; // 解密失败（无官方 exe / 规则失效）→ 维持「未登录」，get_all 的 auth_encrypted 给诊断
                }
                let token = d.get("auth").and_then(|a| a.get("accessToken")).and_then(|t| t.as_str()).unwrap_or("").to_string();
                if token.is_empty() {
                    dbg_log(&format!("load_login: {} token 为空（疑似回填未生效）→ 未登录", p.display()));
                    continue;
                }
                let uid = d.get("account")
                    .and_then(|a| a.get("uid"))
                    .and_then(|u| u.as_str())
                    .map(|s| s.to_string())
                    .or_else(|| jwt_payload(&token).and_then(|pl| pl.get("sub").and_then(|x| x.as_str()).map(|s| s.to_string())))
                    .unwrap_or_default();
                if uid.is_empty() {
                    dbg_log(&format!("load_login: {} uid 为空（account.uid 缺失且 JWT 无 sub）→ 未登录", p.display()));
                    continue;
                }
                dbg_log(&format!("load_login: OK uid={} token_len={}", &uid[..uid.len().min(8)], token.len()));
                let domain = d.get("auth").and_then(|a| a.get("domain"))
                    .and_then(|x| x.as_str()).unwrap_or("").to_string();
                return Some(LoginInfo {
                    uid,
                    token,
                    file: p.to_string_lossy().into_owned(),
                    account: d.get("account").cloned().unwrap_or(Value::Null),
                    domain,
                });
            }
        }
    }
    None
}

/// 读取整个登录态文件（含 allAccounts 已登记账号列表）
pub fn load_auth_file() -> Option<Value> {
    for p in auth_candidates_active_first() {
        if let Ok(s) = std::fs::read_to_string(&p) {
            if let Ok(d) = serde_json::from_str::<Value>(&s) {
                if d.get("auth").and_then(|a| a.get("accessToken")).is_some() {
                    return Some(d);
                }
            }
        }
    }
    None
}

fn mask(s: &str, n: usize) -> String {
    if s.is_empty() { "(空)".into() } else { format!("{}…({}字符)", &s[..s.len().min(n)], s.len()) }
}

/// 官方网关 WAF 会拦截非浏览器 User-Agent 的 Bearer 请求（计费三接口实测：
/// 默认 reqwest UA → 403 code:10085「请求不合法」；附加浏览器 UA → 200）。
/// 因此所有请求统一携带浏览器 UA（2026-09-08 实测：UA 是唯一必需头，Origin/Referer 无关）。
pub const BROWSER_UA: &str =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

/// 构建带超时与代理的 HTTP 客户端。
/// - timeout: 整体 15s、connect 10s，避免网络挂起导致整个 get_all（含本地昵称）永久卡死 UI。
/// - 代理：尊重 HTTPS_PROXY/HTTP_PROXY 等环境变量（如本机 Clash 127.0.0.1:7897），
///
///  直连被墙/不通时自动走代理，避免无限等待。
fn make_client() -> reqwest::blocking::Client {
    let mut builder = reqwest::blocking::Client::builder()
        .timeout(std::time::Duration::from_secs(15))
        .connect_timeout(std::time::Duration::from_secs(10))
        .user_agent(BROWSER_UA);
    // 代理：优先 HTTPS_PROXY，其次 HTTP_PROXY，再次 ALL_PROXY（含小写），任一存在则全局套用
    // （2api 同类项目均无代理支持，account-hub 反其道补齐以形成差异化优势，企业网/代理环境可用）
    let proxy_env = std::env::var("HTTPS_PROXY")
        .or_else(|_| std::env::var("https_proxy"))
        .or_else(|_| std::env::var("HTTP_PROXY"))
        .or_else(|_| std::env::var("http_proxy"))
        .or_else(|_| std::env::var("ALL_PROXY"))
        .or_else(|_| std::env::var("all_proxy"))
        .unwrap_or_default();
    if !proxy_env.is_empty() {
        if let Ok(p) = reqwest::Proxy::all(&proxy_env) {
            builder = builder.proxy(p);
        }
    }
    // Linux：TLS 后端显式切 rustls（Cargo.toml 已按平台拆分依赖，此处显式声明更稳）
    #[cfg(target_os = "linux")]
    {
        builder = builder.use_rustls_tls();
    }
    builder.build().unwrap_or_else(|_| reqwest::blocking::Client::new())
}

/// 统一代理官方接口（指定登录态）；返回 { status, body(Value), login(脱敏) }
///
/// 健壮性（参考 WorkDaddy daemon.js:4782-4800 的 robustFetchResource）：
/// - 网络错误 / 5xx 自动重试 3 次，间隔 300ms×attempt
/// - 空响应（body 解析为空字符串）也重试（官方偶发空响应）
/// - 401/403/429/5xx/超时 映射为中文提示，避免前端裸状态码
pub fn call_api_as(login: &LoginInfo, endpoint: &str, method: &str, body: &str) -> Result<Value, String> {
    let target = if endpoint.starts_with("http://") || endpoint.starts_with("https://") {
        endpoint.to_string()
    } else {
        format!("{}{}", api_base(login), endpoint)
    };
    let client = make_client();
    let mut last_msg = "未知网络错误".to_string();
    for attempt in 1..=3u32 {
        let mut req = match method.to_uppercase().as_str() {
            "GET" => client.get(&target),
            "POST" => client.post(&target),
            _ => return Err(format!("不支持的方法: {}", method)),
        };
        req = req
            .header("Content-Type", "application/json")
            .header("Accept", "application/json")
            .header("Authorization", format!("Bearer {}", login.token))
            .header("X-User-Id", &login.uid);
        if method.to_uppercase() == "POST" {
            req = req.body(body.to_string());
        }
        let resp = match req.send() {
            Ok(r) => r,
            Err(e) => {
                last_msg = map_net_error(&e);
                if attempt < 3 {
                    std::thread::sleep(std::time::Duration::from_millis(300 * attempt as u64));
                    continue;
                }
                return Err(last_msg);
            }
        };
        let status = resp.status().as_u16();
        let text = resp.text().unwrap_or_default();
        // 鉴权/限流类错误立即失败（不重试，避免无意义重复）
        if status == 401 { return Err("登录身份过期，请重新登录 WorkBuddy 客户端".to_string()); }
        if status == 403 {
            // 把服务端原始 msg 附上：成长系统对企业版身份的固定拒绝是
            // "growth system is only available for personal users"，
            // 只报「无权限访问」用户根本不知道该怎么办（v0.6.30）。
            let server_msg = serde_json::from_str::<Value>(&text).ok()
                .and_then(|v| v.get("msg").and_then(|m| m.as_str()).map(|m| m.to_string()))
                .unwrap_or_default();
            let hint = if server_msg.contains("only available for personal users") {
                "：宠物/成长系统仅个人版可用（该账号当前是企业版身份）"
            } else { "" };
            return Err(if hint.is_empty() {
                format!("无权限访问该接口（HTTP 403）{server_msg}")
            } else {
                hint.trim_start_matches('：').to_string()
            });
        }
        if status == 429 { return Err("请求过于频繁，请稍后再试（HTTP 429）".to_string()); }
        if status >= 500 {
            last_msg = format!("服务器繁忙（HTTP {}），请稍后重试", status);
            if attempt < 3 {
                std::thread::sleep(std::time::Duration::from_millis(300 * attempt as u64));
                continue;
            }
            return Err(last_msg);
        }
        let parsed: Value = serde_json::from_str(&text).unwrap_or(Value::String(text.clone()));
        // 空响应重试（官方偶发空 body）
        let is_empty = matches!(&parsed, Value::String(s) if s.trim().is_empty());
        if is_empty {
            last_msg = format!("接口返回空响应（HTTP {}），正在重试", status);
            if attempt < 3 {
                std::thread::sleep(std::time::Duration::from_millis(300 * attempt as u64));
                continue;
            }
            return Err(last_msg);
        }
        return Ok(json!({
            "status": status,
            "body": parsed,
            "login": { "uid": login.uid, "file": login.file, "token": mask(&login.token, 8) }
        }));
    }
    Err(last_msg)
}

// ---------------------------------------------------------------------------
// 登录态健康预检（issue #3 问题 B）与 token 静默续期（问题 C）
//
// 背景：服务端在 2026-10 前后更换 token 体系并强制重登，导致一批"JWT 还没到期"
// 的 token 被服务端吊销（401）。此前 hub 只能等到点签到失败才知道，且把 401
// 混在普通失败里。这里补三步：
//   1. 预检（只读，无副作用）：本地判 exp + 服务端探一次真实接受度 → 三态
//   2. 三态：ok / revoked（需重登）/ expiring（将过期）
//   3. 续期：用 refreshToken 走官方 `/v2/auth/token/refresh` 静默换新
// ---------------------------------------------------------------------------

fn now_ms_i64() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// JWT 里 `exp` 距现在的剩余毫秒（解析失败返回 None）
/// v0.7.29：对外暴露 AT 剩余有效期（毫秒；None=非 JWT/解析失败）——供体检短路与接口复用。
pub fn at_exp_left_ms(token: &str) -> Option<i64> {
    let exp = jwt_payload(token)?.get("exp")?.as_u64()? as i64;
    Some(exp * 1000 - now_ms_i64())
}

/// 轻量鉴权探测：用一个**只读**接口确认 token 是否仍被服务端接受，返回 (HTTP 状态码, 响应体)。
/// 选 `checkin-activity-status` 是因为它本身就是签到前要调的查询接口（无副作用），
/// 且是 issue #3 实测确认「链路没变」的那个端点；顺带还能拿到 `today_checked_in`，
/// 让签到流程省掉一次重复请求。
pub fn probe_auth_state(login: &LoginInfo) -> Result<(u16, Value), String> {
    let client = make_client();
    let resp = client
        .post(format!("{}{}/checkin-activity-status", api_base(login), BILLING_METER))
        .header("Content-Type", "application/json")
        .header("Accept", "application/json")
        .header("Authorization", format!("Bearer {}", login.token))
        .header("X-User-Id", &login.uid)
        .body("{}")
        .send()
        .map_err(|e| map_net_error(&e))?;
    let status = resp.status().as_u16();
    let text = resp.text().unwrap_or_default();
    let body: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
    Ok((status, body))
}

/// 单账号登录态健康预检 → 三态标注（只读，可随时调用）。
///
/// 返回字段：
///   state        ok | expiring | revoked | expired | error
///   label        给人看的中文标签
///   at_days_left AT 剩余天数（本地按 JWT exp 算，可能与服务端吊销状态不一致——这正是要预检的原因）
///   http_status  服务端探测得到的 HTTP 状态码（本地判定 expired 时为 null）
///   detail       补充说明 / 错误原文
///
/// 优先级：本地已过期(expired) > 服务端吊销(revoked) > 将过期(expiring) > 正常(ok)。
/// 吊销优先于将过期——被吊销的账号即使还剩 14 天也用不了。
pub fn preflight_login(login: &LoginInfo) -> Value {
    let at_left = at_exp_left_ms(&login.token);
    let at_days = at_left.map(|ms| (ms as f64 / 86_400_000.0 * 10.0).round() / 10.0);

    // 本地已过期：无需请求，直接判死
    if let Some(ms) = at_left {
        if ms <= 0 {
            return json!({
                "state": "expired",
                "label": "AT 已到期",
                "at_days_left": at_days,
                "http_status": Value::Null,
                "detail": "accessToken 自身已过期，只能重新登录",
            });
        }
    }

    match probe_auth_state(login) {
        Ok((200, body)) => {
            let soon = at_days.map(|d| d <= 7.0).unwrap_or(false);
            // 顺带把「今日是否已签到」带出去，签到流程可以省掉一次重复请求
            let checked = body
                .get("data")
                .and_then(|d| d.get("today_checked_in"))
                .and_then(|x| x.as_bool());
            if soon {
                json!({
                    "state": "expiring",
                    "label": "即将过期",
                    "at_days_left": at_days,
                    "http_status": 200,
                    "checked_in_today": checked,
                    "detail": "服务端仍接受，但 AT 不足 7 天，建议续期",
                })
            } else {
                json!({
                    "state": "ok",
                    "label": "正常",
                    "at_days_left": at_days,
                    "http_status": 200,
                    "checked_in_today": checked,
                    "detail": "",
                })
            }
        }
        Ok((401, _)) => json!({
            "state": "revoked",
            "label": "已被服务端吊销",
            "at_days_left": at_days,
            "http_status": 401,
            "checked_in_today": Value::Null,
            "detail": "JWT 未到期但服务端已拒绝：需重新登录（或尝试 RT 续期自救）",
        }),
        Ok((code, _)) => json!({
            "state": "error",
            "label": format!("探测异常（HTTP {code}）"),
            "at_days_left": at_days,
            "http_status": code,
            "checked_in_today": Value::Null,
            "detail": match code {
                403 => "无权限（可能为账号权限或网关风控）",
                429 => "请求过于频繁，稍后再试",
                _ => "非预期状态码",
            },
        }),
        Err(e) => json!({
            "state": "error",
            "label": "网络异常",
            "at_days_left": at_days,
            "http_status": Value::Null,
            "checked_in_today": Value::Null,
            "detail": e,
        }),
    }
}

/// 用 refreshToken 换新 token —— 官方 `POST /v2/plugin/auth/token/refresh`。
///
/// 协议取自官方客户端运行时日志（`~/.workbuddy/logs`，实测 245 次真实请求）：
///   url     = https://{auth.domain}/v2/plugin/auth/token/refresh
///             （auth.domain 通常是 www.workbuddy.cn；`/plugin` 就是客户端的
///              `authentication.attributes.prefixPath`，默认不是空串 —— 少了它会 404）
///   headers = X-Domain: <auth.domain>、X-Refresh-Token: <rt>、X-Auth-Refresh-Source: plugin
///   resp    = { data: { data: { accessToken, refreshToken, expiresIn, refreshExpiresIn, ... } } }
///   失败    = { code: 12153, msg: "refresh token failed: ..." }（12153 = RT 失效/格式错）
///
/// ⚠️⚠️ **成功即代表旧 RT 被服务端轮换作废**：新 RT 只出现在本次响应里。
/// 调用方必须在拿到结果后**立即原子写回**；写失败等同于该账号永久掉线（只能短信重登）。
/// 因此本函数只负责网络往返，不落盘——落盘与备份由 account_ops::refresh_account 统筹。
pub fn refresh_tokens(rt: &str, domain: &str) -> Result<Value, String> {
    if rt.trim().is_empty() {
        return Err("该账号没有可用的 refreshToken（快照为占位或旧格式），无法续期".into());
    }
    let domain = if domain.trim().is_empty() { "www.workbuddy.cn" } else { domain.trim() };
    let url = format!("https://{domain}/v2/plugin/auth/token/refresh");

    let client = make_client();
    let resp = client
        .post(&url)
        .header("Content-Type", "application/json")
        .header("Accept", "application/json")
        .header("X-Domain", domain)
        .header("X-Refresh-Token", rt)
        .header("X-Auth-Refresh-Source", "plugin")
        .body("{}")
        .send()
        .map_err(|e| map_net_error(&e))?;

    let status = resp.status().as_u16();
    let text = resp.text().unwrap_or_default();

    if status == 401 || status == 403 {
        return Err(format!(
            "refreshToken 已失效（HTTP {status}）：服务端不再接受该账号的 RT，只能重新登录。原始响应: {}",
            text.chars().take(200).collect::<String>()
        ));
    }
    if status == 404 {
        return Err(format!(
            "刷新端点不存在（HTTP 404，url={url}）：客户端版本可能改了 prefixPath，需重新抓包确认"
        ));
    }
    if status >= 500 {
        return Err(format!("服务器繁忙（HTTP {status}），未消耗 refreshToken，可稍后重试"));
    }
    let parsed: Value = serde_json::from_str(&text)
        .map_err(|_| format!("刷新接口返回非 JSON（HTTP {status}）: {}", text.chars().take(160).collect::<String>()))?;

    // 业务码非 0 即失败。12153 = refresh token 无效（格式错/已吊销/已轮换）。
    if let Some(code) = parsed.get("code").and_then(|c| c.as_i64()) {
        if code != 0 && code != 200 {
            let msg = parsed.get("msg").or_else(|| parsed.get("message"))
                .and_then(|m| m.as_str()).unwrap_or("未知错误");
            if code == 12153 {
                return Err(format!("refreshToken 已被服务端拒绝（12153）: {msg} —— 该账号只能重新登录"));
            }
            return Err(format!("刷新被拒绝（code={code}）: {msg}"));
        }
    }

    let data = parsed
        .get("data")
        .and_then(|d| d.get("data"))
        .cloned()
        .or_else(|| parsed.get("data").cloned());
    let Some(data) = data else {
        // 保留原始响应（截断）用于协议排查：不同 code 包装形态差异很大，
        // 只报"缺少 data"会让问题无法定位。
        return Err(format!(
            "刷新响应缺少 data（HTTP {status}）。原始响应: {}",
            text.chars().take(400).collect::<String>()
        ));
    };
    if data.get("accessToken").and_then(|t| t.as_str()).map(|s| s.is_empty()).unwrap_or(true) {
        return Err("刷新响应缺少 accessToken".into());
    }
    Ok(data)
}


/// 网络错误 → 中文映射（参考 daemon.js:2176 的错误友好化）
fn map_net_error(e: &reqwest::Error) -> String {
    if e.is_timeout() {
        "网络请求超时，请检查网络或代理设置".to_string()
    } else if e.is_connect() {
        "无法连接到服务器，请检查网络".to_string()
    } else {
        format!("网络请求失败：{}", e)
    }
}

/// 统一代理官方接口（使用当前本机登录态）；返回 { status, body(Value), login(脱敏) }
pub fn call_api(endpoint: &str, method: &str, body: &str) -> Result<Value, String> {
    let login = load_login().ok_or("未找到本机 WorkBuddy 登录态，请先登录 WorkBuddy 客户端".to_string())?;
    call_api_as(&login, endpoint, method, body)
}

/// 从指定登录态文件读取登录信息（供多账号批量操作：每个账号从自己的 vault 快照 auth.info 取 token）
pub fn login_from_file(p: &Path) -> Option<LoginInfo> {
    let s = std::fs::read_to_string(p).ok()?;
    let mut d: Value = serde_json::from_str(&s).ok()?;
    // 加密登录态（macOS 新版客户端快照为 $wbEncrypted 信封）：先解密再取 token。
    // 此前这里漏接解密（load_login/switch 都接了），导致快照为加密形态的账号
    // 在额度表/能量表被误标「无登录态」，而切换却正常——口径不一致。
    if d.get("auth")
        .and_then(|a| a.get("accessToken"))
        .map(|t| t.is_object() && t.get("$wbEncrypted").is_some())
        .unwrap_or(false)
        && !decrypt_envelope_fields(&mut d)
    {
        return None;
    }
    let token = d.get("auth").and_then(|a| a.get("accessToken")).and_then(|t| t.as_str()).unwrap_or("").to_string();
    if token.is_empty() { return None; }
    let uid = d.get("account")
        .and_then(|a| a.get("uid"))
        .and_then(|u| u.as_str())
        .map(|s| s.to_string())
        .or_else(|| jwt_payload(&token).and_then(|pl| pl.get("sub").and_then(|x| x.as_str()).map(|s| s.to_string())))
        .unwrap_or_default();
    if uid.is_empty() { return None; }
    let domain = d.get("auth").and_then(|a| a.get("domain"))
        .and_then(|x| x.as_str()).unwrap_or("").to_string();
    Some(LoginInfo { uid, token, file: p.to_string_lossy().into_owned(), account: d.get("account").cloned().unwrap_or(Value::Null), domain })
}

/// 解析 JWT 有效期 + 关键声明
pub fn jwt_info() -> Value {
    let login = match load_login() {
        Some(l) => l,
        None => return json!({ "error": "未找到本机登录态" }),
    };
    let pl = match jwt_payload(&login.token) {
        Some(p) => p,
        // 5.12+（issue #8 反馈②）：AT 可能拿不到可解析的 JWT（fallback token），
        // 但 auth.expiresAt / refreshExpiresAt 是登录态文件 auth 顶层的**明文** epoch-ms，
        // 不在 $wbEncrypted 信封里 —— 用它兜底，否则「登录态有效期」只会显示解析失败。
        None => return jwt_fallback_from_auth_file(),
    };
    let exp = pl.get("exp").and_then(|x| x.as_u64());
    let iat = pl.get("iat").and_then(|x| x.as_u64());
    let auth_time = pl.get("auth_time").and_then(|x| x.as_u64());
    let days = exp.map(|e| {
        let ms = (e as i64) * 1000;
        let now = chrono_now_ms();
        ((ms - now) as f64 / 86_400_000.0).ceil().max(0.0) as i64
    });
    json!({
        "issuer": pl.get("iss").cloned().unwrap_or(Value::Null),
        "subject": pl.get("sub").cloned().unwrap_or(Value::Null),
        "audience": pl.get("aud").cloned().unwrap_or(Value::Null),
        "azp": pl.get("azp").cloned().unwrap_or(Value::Null),
        "scope": pl.get("scope").cloned().unwrap_or(Value::Null),
        "email_verified": pl.get("email_verified").cloned().unwrap_or(Value::Null),
        "preferred_username": pl.get("preferred_username").cloned().unwrap_or(Value::Null),
        "issued_at": iat.map(iso),
        "auth_at": auth_time.map(iso),
        "expires_at": exp.map(iso),
        "remaining_days": days,
        "token_chars": login.token.len(),
        "token_type": pl.get("typ").cloned().unwrap_or(Value::Null),
    })
}

/// JWT 解析失败时的有效期兜底（v0.6.35，issue #8 反馈②）：
/// 5.12+ 的 auth.info 在 `auth` 顶层带明文 `expiresAt` / `refreshExpiresAt`（epoch-ms）。
fn jwt_fallback_from_auth_file() -> Value {
    let Some(af) = load_auth_file() else {
        return json!({ "error": "JWT 解析失败，且未找到登录态文件" });
    };
    let auth = af.get("auth").cloned().unwrap_or(Value::Null);
    let exp = auth.get("expiresAt").and_then(|x| x.as_i64());
    let rfx = auth.get("refreshExpiresAt").and_then(|x| x.as_i64());
    if exp.is_none() && rfx.is_none() {
        return json!({ "error": "JWT 解析失败，且登录态文件中没有明文有效期键（expiresAt）" });
    }
    let now = chrono_now_ms() as u64;
    let days = |e: i64| (((e as u64).saturating_sub(now)) as f64 / 86_400_000.0).ceil().max(0.0) as i64;
    json!({
        "fallback": "auth.expiresAt",
        "issuer": Value::Null,
        "subject": auth.get("uid").cloned().unwrap_or(Value::Null),
        "audience": Value::Null,
        "azp": Value::Null,
        "scope": Value::Null,
        "email_verified": Value::Null,
        "preferred_username": Value::Null,
        "issued_at": auth.get("lastRefreshTime").and_then(|x| x.as_i64()).map(|t| iso((t / 1000) as u64)),
        "auth_at": Value::Null,
        "expires_at": exp.map(|t| iso((t / 1000) as u64)),
        "remaining_days": exp.map(days),
        "refresh_remaining_days": rfx.map(days),
        "token_chars": 0,
        "token_type": json!("fallback(plaintext)"),
    })
}

/// 一键拉「本地信息」（不含任何网络请求，瞬时返回）。
/// 昵称/UID/类型/已登记账号/本地目录/环境/JWT 均为本机文件或本地解析，
/// 不再内嵌额度/签到/记忆等网络查询 —— 避免网络慢/不通时把本地昵称一起卡成空白。
/// 网络部分由前端分批独立调用 get_quota / get_checkin / get_memory 加载。
pub fn get_all() -> Value {
    let login = load_login();
    let mut auth_file = load_auth_file();
    // 加密登录态环境：allAccounts 的昵称/手机号也是信封 → 解密为内存视图供展示
    if let Some(af) = auth_file.as_mut() {
        if af.get("auth").and_then(|a| a.get("accessToken")).is_some_and(is_field_envelope) {
            decrypt_envelope_fields(af);
        }
    }
    let cur = login.as_ref().map(|l| l.uid.clone()).unwrap_or_default();

    let mut result = json!({
        "ok": login.is_some(),
        "current_uid": cur,
        "login": Value::Null,
        "registered_accounts": [],
    });

    if let Some(l) = &login {
        let a = &l.account;
        result["login"] = json!({
            "uid": l.uid,
            "nickname": a.get("nickname").cloned().unwrap_or(Value::Null),
            "type": a.get("type").cloned().unwrap_or(Value::Null),
            "uin": a.get("uin").cloned().unwrap_or(Value::Null),
            "phoneNumber": a.get("phoneNumber").cloned().unwrap_or(Value::Null),
            "lastLogin": a.get("lastLogin").cloned().unwrap_or(Value::Null),
            "isAdmin": a.get("isAdmin").cloned().unwrap_or(Value::Null),
            "isCreator": a.get("isCreator").cloned().unwrap_or(Value::Null),
        });
    }
    if let Some(af) = &auth_file {
        if let Some(arr) = af.get("allAccounts").and_then(|x| x.as_array()) {
            result["registered_accounts"] = json!(arr.iter().map(|x| json!({
                "uid": x.get("uid").cloned().unwrap_or(Value::Null),
                "nickname": x.get("nickname").cloned().unwrap_or(Value::Null),
                "type": x.get("type").cloned().unwrap_or(Value::Null),
                "phoneNumber": x.get("phoneNumber").cloned().unwrap_or(Value::Null),
                "lastLogin": x.get("lastLogin").cloned().unwrap_or(Value::Null),
                "isCreator": x.get("isCreator").cloned().unwrap_or(Value::Null),
                "isAdmin": x.get("isAdmin").cloned().unwrap_or(Value::Null),
            })).collect::<Vec<_>>());
        }
    }

    // 本地数据目录 + 环境 + JWT（均为本地，快）
    result["local_accounts"] = local_accounts(&cur);
    result["env"] = app_env();
    result["jwt"] = jwt_info();
    // 未找到登录态时附带诊断（列出候选路径与存在情况，便于定位平台/目录差异）
    if login.is_none() {
        result["auth_probe"] = auth_probe();
    }
    // 新版客户端加密登录态检测：accessToken 为 {"$wbEncrypted":...} dict 时 load_login 取不到
    // token 会判「未登录」，这里单独暴露标记，前端据此给出明确提示而非误导性「未找到登录态」
    result["auth_encrypted"] = match auth_token_encrypted() {
        Some(p) => json!({ "hit": true, "file": p }),
        None => json!({ "hit": false }),
    };
    result
}

/// 仅查询 AI 记忆画像（网络部分，独立加载，失败不影响本地信息）
pub fn get_memory() -> Value {
    match load_login() {
        Some(l) => get_memory_as(&l),
        None => json!({ "error": "未找到本机 WorkBuddy 登录态，请先登录 WorkBuddy 客户端" }),
    }
}

/// 查询 AI 记忆画像（指定登录态）—— 供多账号批量查询（覆盖 dashboard 单账号局限）
pub fn get_memory_as(login: &LoginInfo) -> Value {
    call_api_as(login, &format!("{}/api/memory/profile", api_base(login)), "GET", "")
        .unwrap_or_else(|e| json!({ "error": e }))
}

/// 执行今日签到（幂等：已签则跳过）—— 指定登录态
pub fn do_checkin_as(login: &LoginInfo) -> Value {
    let st = call_api_as(login, &format!("{}{}/checkin-activity-status", api_base(login), BILLING_METER), "POST", "{}")
        .unwrap_or_else(|e| json!({ "error": e }));
    if st.get("error").is_some() { return st; }
    let status = st.get("status").and_then(|x| x.as_u64()).unwrap_or(0);
    if status == 401 { return json!({ "error": "登录态失效(401)，请重新登录 WorkBuddy" }); }
    let already = st.get("body").and_then(|b| b.get("data")).and_then(|d| d.get("today_checked_in")).and_then(|x| x.as_bool()).unwrap_or(false);
    if already {
        return json!({ "skipped": true, "message": "今日已签到，无需重复", "data": st.get("body").and_then(|b| b.get("data")).cloned().unwrap_or(Value::Null) });
    }
    let r = call_api_as(login, &format!("{}{}/daily-checkin", api_base(login), V2_METER), "POST", "{}")
        .unwrap_or_else(|e| json!({ "error": e }));
    r
}

/// 执行今日签到（当前本机登录态）
pub fn do_checkin() -> Value {
    match load_login() {
        Some(l) => do_checkin_as(&l),
        None => json!({ "error": "未找到本机 WorkBuddy 登录态，请先登录 WorkBuddy 客户端" }),
    }
}

// ===== 额度解析健壮性（参考 WorkDaddy credit-segments.js:4-197） =====
// 官方计费字段多年多次改名（Remain/CapacityRemain/SlicePeriodCapacityRemain…），
// 用别名数组回退取值；同 (package_code+到期) 合并为一个赠送包；limitNum===-1 标记不限量。

/// 从对象按别名数组取第一个数值（兼容 Number 或字符串数字）
fn first_num(obj: &Value, keys: &[&str]) -> Option<f64> {
    for k in keys {
        match obj.get(k) {
            Some(Value::Number(n)) => { if let Some(f) = n.as_f64() { return Some(f); } }
            Some(Value::String(s)) => { if let Ok(f) = s.trim().parse::<f64>() { if f.is_finite() { return Some(f); } } }
            _ => {}
        }
    }
    None
}
/// 从对象按别名数组取第一个字符串
fn first_str<'a>(obj: &'a Value, keys: &[&str]) -> Option<&'a str> {
    for k in keys { if let Some(s) = obj.get(k).and_then(|x| x.as_str()) { return Some(s); } }
    None
}
/// 取第一个「时间」值并统一为 "YYYY-MM-DD HH:MM:SS" 本地时间字符串。
/// 2026-09-08 实测：新三接口里 DeductionEndTime 已从字符串日期改为毫秒时间戳数字
/// （如 1789002140000），first_str 只认字符串导致取不到 → 前端全部显示「长期」、
/// 「近期无待用套餐到期」误报。此处字符串原样返回，数字按本地时区格式化。
fn first_time_val(obj: &Value, keys: &[&str]) -> Option<String> {
    for k in keys {
        match obj.get(k) {
            Some(Value::String(s)) => { if !s.is_empty() { return Some(s.clone()); } }
            Some(Value::Number(n)) => {
                if let Some(ms) = n.as_i64() {
                    if ms > 0 {
                        use chrono::TimeZone;
                        if let Some(dt) = chrono::Local.timestamp_millis_opt(ms).single() {
                            return Some(dt.format("%Y-%m-%d %H:%M:%S").to_string());
                        }
                    }
                }
            }
            _ => {}
        }
    }
    None
}
fn is_trial_pkg(a: &Value, code: &str, name: &str) -> bool {
    a.get("IsTrial").and_then(|x| x.as_bool()).unwrap_or(false)
        || code.to_lowercase().contains("trial")
        || name.to_lowercase().contains("trial")
        || name.contains("体验")
}

/// account-hub 自有缓存目录（不写入主客户端目录，符合「主客户端零写入」铁律）
fn app_cache_dir() -> std::path::PathBuf {
    if cfg!(target_os = "windows") {
        std::path::Path::new(&std::env::var("APPDATA").unwrap_or_default())
            .join("WorkBuddy Account Hub").join("cache")
    } else if cfg!(target_os = "linux") {
        // Linux 按 XDG 惯例落 ~/.cache（XDG_CACHE_HOME 可覆盖），不用 macOS 的 Library 布局
        let base = std::env::var("XDG_CACHE_HOME").ok().filter(|s| !s.is_empty())
            .map(std::path::PathBuf::from)
            .unwrap_or_else(|| std::path::Path::new(&std::env::var("HOME").unwrap_or_default()).join(".cache"));
        base.join("WorkBuddy Account Hub").join("cache")
    } else {
        std::path::Path::new(&std::env::var("HOME").unwrap_or_default())
            .join("Library").join("Application Support").join("WorkBuddy Account Hub").join("cache")
    }
}
/// 设置文件权限为 0o600（仅属主可读写），防越权读取（#30 原子写 + 受限权限）
/// Unix 平台生效；Windows 下 token 文件本就位于用户私有 AppData，best-effort 跳过。
#[cfg(unix)]
fn set_permissions_600(p: &std::path::Path) -> bool {
    use std::os::unix::fs::PermissionsExt;
    std::fs::set_permissions(p, std::fs::Permissions::from_mode(0o600)).is_ok()
}
#[cfg(not(unix))]
fn set_permissions_600(_p: &std::path::Path) -> bool { true }
/// 原子写额度缓存（临时文件 + rename，参考 workbuddy2api auth.go:152-156）+ 0o600 权限
fn write_quota_cache(uid: &str, parsed: &Value, body: &Value) {
    let dir = app_cache_dir();
    if std::fs::create_dir_all(&dir).is_err() { return; }
    let p = dir.join(format!("{}.json", uid));
    let payload = json!({ "ts": chrono_now_ms(), "parsed": parsed, "body": body, "status": 200 });
    let tmp = dir.join(format!("{}.tmp", uid));
    if std::fs::write(&tmp, payload.to_string()).is_ok()
        && std::fs::rename(&tmp, &p).is_ok() {
            let _ = set_permissions_600(&p);
        }
}
pub fn read_quota_cache(uid: &str) -> Option<Value> {
    let p = app_cache_dir().join(format!("{}.json", uid));
    std::fs::read_to_string(&p).ok().and_then(|s| serde_json::from_str(&s).ok())
}

/// 解析 get-user-resource 原始响应为标准化结构（别名兼容 + 合并 + 企业不限量）
/// 兼容两种响应结构：
/// - 新接口（#97550）：body.data.Accounts
/// - 旧接口（已废弃）：body.data.Response.Data.Accounts
pub fn parse_user_resource(raw: &Value) -> Value {
    let data = raw.get("data");
    let accounts = match data
        .and_then(|d| d.get("Accounts"))
        .and_then(|a| a.as_array())
        .or_else(|| data.and_then(|d| d.get("Response")).and_then(|r| r.get("Data")).and_then(|d| d.get("Accounts")).and_then(|a| a.as_array()))
    {
        Some(a) => a,
        None => return json!({ "packages": [], "giftRemain": null, "trialRemain": null, "grandRemain": null, "empty": true }),
    };
    let remain_k = ["CapacityRemainPrecise", "CapacityRemain", "Remain", "SlicePeriodCapacityRemain", "CapacityRemainPrecise2"];
    let used_k = ["CapacityUsedPrecise", "CapacityUsed", "Used", "SlicePeriodCapacityUsed"];
    let size_k = ["CapacitySizePrecise", "CapacitySize", "Size", "SlicePeriodCapacitySize"];
    let name_k = ["PackageName", "Name", "packageName", "title"];
    let rid_k = ["ResourceId", "resourceId", "resource_id"];
    let code_k = ["PackageCode", "packageCode", "Code", "code"];
    let cyc_k = ["CycleEndTime", "cycleEndTime", "cycle_end"];
    let ded_k = ["DeductionEndTime", "deductionEndTime", "ExpiresAt", "expiresAt", "expireTime", "DeductionEnd", "ExpiredTime", "expiredTime"];
    let mut raw_pkgs: Vec<Value> = Vec::new();
    for a in accounts {
        let remain = first_num(a, &remain_k);
        let used = first_num(a, &used_k).unwrap_or_default();
        let size = first_num(a, &size_k).unwrap_or_default();
        let name = first_str(a, &name_k).unwrap_or("—").to_string();
        let rid = first_str(a, &rid_k).unwrap_or("").to_string();
        let code = first_str(a, &code_k).unwrap_or("").to_string();
        let cycle_end = first_time_val(a, &cyc_k).unwrap_or_default();
        let deduction_end = first_time_val(a, &ded_k).unwrap_or_default();
        let limit_num = a.get("LimitNum").and_then(|x| x.as_i64()).unwrap_or(0);
        let is_unlimited = limit_num == -1;
        let trial = is_trial_pkg(a, &code, &name);
        raw_pkgs.push(json!({
            "name": name, "resource_id": rid, "package_code": code, "trial": trial,
            "remain": remain, "used": used, "size": size,
            "cycle_end": cycle_end, "deduction_end": deduction_end, "is_unlimited": is_unlimited
        }));
    }
    // 合并：同 (package_code + 到期) 累加，避免十个 500 记录渲染成十个包
    let mut merged: Vec<Value> = Vec::new();
    for p in raw_pkgs {
        let key = format!("{}|{}", p["package_code"].as_str().unwrap_or(""), p["deduction_end"].as_str().unwrap_or(""));
        if let Some(existing) = merged.iter_mut().find(|m| {
            format!("{}|{}", m["package_code"].as_str().unwrap_or(""), m["deduction_end"].as_str().unwrap_or("")) == key
        }) {
            existing["remain"] = json!(existing["remain"].as_f64().zip(p["remain"].as_f64()).map(|(a,b)| a+b));
            existing["used"] = json!(existing["used"].as_f64().unwrap_or(0.0) + p["used"].as_f64().unwrap_or(0.0));
            existing["size"] = json!(existing["size"].as_f64().unwrap_or(0.0) + p["size"].as_f64().unwrap_or(0.0));
        } else {
            merged.push(p);
        }
    }
    let sum = |arr: &[Value], k: &str| arr.iter().filter_map(|x| x[k].as_f64()).sum::<f64>();
    let gift: Vec<&Value> = merged.iter().filter(|p| !p["trial"].as_bool().unwrap_or(false)).collect();
    let trial: Vec<&Value> = merged.iter().filter(|p| p["trial"].as_bool().unwrap_or(false)).collect();
    let gift_remain = gift.iter().map(|p| p["remain"].as_f64()).sum::<Option<f64>>();
    let gift_used = gift.iter().map(|p| p["used"].as_f64().unwrap_or(0.0)).sum::<f64>();
    let gift_size = gift.iter().map(|p| p["size"].as_f64().unwrap_or(0.0)).sum::<f64>();
    let trial_remain = trial.iter().map(|p| p["remain"].as_f64()).sum::<Option<f64>>();
    let grand_remain = (!merged.is_empty()).then(|| merged.iter().map(|p| p["remain"].as_f64()).sum::<Option<f64>>()).flatten();
    let grand_used = sum(&merged, "used");
    let grand_size = sum(&merged, "size");
    let has_unlimited = merged.iter().any(|p| p["is_unlimited"].as_bool().unwrap_or(false));
    json!({
        "packages": merged,
        "giftRemain": gift_remain, "giftUsed": gift_used, "giftSize": gift_size,
        "trialRemain": trial_remain,
        "grandRemain": grand_remain, "grandUsed": grand_used, "grandSize": grand_size,
        "usePct": if grand_size > 0.0 { (grand_used / grand_size * 100.0).round() as i64 } else { 0 },
        "hasUnlimited": has_unlimited
    })
}

/// 仅查询额度（带解析 + 本地缓存 + 离线回退）
pub fn get_quota() -> Value {
    match load_login() {
        Some(l) => get_quota_as(&l),
        None => json!({ "error": "未找到本机 WorkBuddy 登录态，请先登录 WorkBuddy 客户端" }),
    }
}

/// 查询额度（指定登录态）—— 供多账号批量/单账号查询（覆盖 dashboard 单账号局限）
/// 返回 { status, body(原始), parsed(标准化), login(脱敏), cached?(离线回退), permission_denied? }
///
/// ⚠️ 接口变更（#97550）：官方把旧的单一 `get-user-resource` 拆成三个接口
/// - `get-user-resource-summary`（聚合，无业务参数）
/// - `get-user-resource-paid-packages`（付费包，需 PackageCodes=PAID_PACKAGE_CODES）
/// - `get-user-resource-free-packages`（免费/赠送/体验包，需 PackageCodes=FREE_PACKAGE_CODES）
///
///  旧接口现在返回 code:10085「请求不合法」（即 403）。2026-09-08 实测：403 根因是网关 WAF 拦截
///
///  非浏览器 User-Agent 的请求（默认 reqwest UA 被判为脚本流量），并非 token 权限问题——
///
///  统一附加浏览器 UA（见 BROWSER_UA）后三接口均 200。若仍遇 403/10085 则返回
///
///  `permission_denied: true` 并附清晰说明，而非吓人的原始 403。
pub fn get_quota_as(login: &LoginInfo) -> Value {
    let mut result = query_quota(login);
    if result["permission_denied"] == true {
        if let Some(cache) = read_quota_cache(&login.uid) {
            result["cached"] = json!(true);
            result["offline"] = json!(true);
            result["parsed"] = cache["parsed"].clone();
            result["body"] = cache["body"].clone();
        }
    }
    result
}

fn query_quota(login: &LoginInfo) -> Value {
    // 当日切片窗口（免费包筛选用，官网 buildSlicePeriodRange 同口径：本地当日 00:00:00 ~ 23:59:59）
    let now = chrono::Local::now();
    let start = now.date_naive().and_hms_opt(0, 0, 0).unwrap_or(now.naive_local()).format("%Y-%m-%d %H:%M:%S").to_string();
    let end = now.date_naive().and_hms_opt(23, 59, 59).unwrap_or(now.naive_local()).format("%Y-%m-%d %H:%M:%S").to_string();

    let mut accounts: Vec<Value> = Vec::new();

    // 1) summary（聚合，无业务参数）
    if let Err(e) = fetch_accounts(login, &format!("{}{}/get-user-resource-summary", api_base(login), BILLING_METER), "{}", &mut accounts) {
        return quota_failure(&e);
    }
    // 2) paid-packages
    let paid_body = json!({
        "PageNumber": 1, "PageSize": 100,
        "PackageCodes": PAID_PACKAGE_CODES,
        "Status": [0, 3],
        "NeedRenewInfo": true,
        "IsDisplayTotalInfo": true
    }).to_string();
    if let Err(e) = fetch_accounts(login, &format!("{}{}/get-user-resource-paid-packages", api_base(login), BILLING_METER), &paid_body, &mut accounts) {
        return quota_failure(&e);
    }
    // 3) free-packages
    let free_body = json!({
        "PageNumber": 1, "PageSize": 100,
        "PackageCodes": FREE_PACKAGE_CODES,
        "Status": [0, 3],
        "SlicePeriodStartTime": start,
        "SlicePeriodEndTime": end,
        "IsDisplayTotalInfo": true
    }).to_string();
    if let Err(e) = fetch_accounts(login, &format!("{}{}/get-user-resource-free-packages", api_base(login), BILLING_METER), &free_body, &mut accounts) {
        return quota_failure(&e);
    }

    let merged_body = json!({ "data": { "Accounts": accounts } });
    let parsed = parse_user_resource(&merged_body);
    if parsed["grandRemain"].is_number() || parsed["hasUnlimited"] == true {
        write_quota_cache(&login.uid, &parsed, &merged_body);
    }
    json!({
        "status": 200,
        "body": merged_body,
        "parsed": parsed,
        "login": { "uid": login.uid, "file": login.file, "token": mask(&login.token, 8) }
    })
}

pub fn enterprise_balance(response: &Value) -> Value {
    if let Some(e) = response["error"].as_str() { return quota_failure(e); }
    let credit = &response["body"]["data"]["credit"];
    if let Err(e) = billing_status(response) { return quota_failure(&e); }
    if !(credit.is_number() || credit.as_str().is_some_and(|s| s.trim().parse::<f64>().is_ok_and(f64::is_finite))) {
        return quota_failure("未取得企业信用");
    }
    json!({"status":200,"credit":credit})
}

fn quota_failure(e: &str) -> Value {
    if is_token_expired(e) { json!({"error":"登录身份过期，请重新登录","kind":"session_dead"}) }
    else if is_permission_err(e) { json!({"permission_denied":true,"permission_msg":"无读取权限"}) }
    else if e.contains("429") { json!({"error":"HTTP 429","kind":"rate_limited"}) }
    else { json!({"error":"计费查询未完成","kind":"unavailable"}) }
}

fn billing_status(v: &Value) -> Result<(),String> {
    let code = &v["body"]["code"];
    let n = code.as_i64().or_else(|| code.as_str()?.parse().ok());
    if v["status"] != 200 || (!code.is_null() && !matches!(n, Some(0 | 200))) {
        return Err(format!("HTTP {} code {}",v["status"],n.unwrap_or(-1)));
    }
    Ok(())
}

fn append_accounts(v: &Value, summary: bool, accs: &mut Vec<Value>) -> Result<(),String> {
    billing_status(v)?;
    if let Some(rows) = v.pointer("/body/data/Accounts").or_else(|| v.pointer("/body/data/Response/Data/Accounts")).and_then(Value::as_array) {
        accs.extend(rows.iter().cloned());
    } else if !summary {
        return Err("缺少计费包数据".into());
    }
    Ok(())
}

fn fetch_accounts(login: &LoginInfo, path: &str, body: &str, accs: &mut Vec<Value>) -> Result<(), String> {
    let v = call_api_as(login,path,"POST",body)?;
    append_accounts(&v, path.ends_with("-summary"), accs)
}

#[test]
fn billing_failures_are_not_zero() {
    for err in ["401", "登录身份过期，请重新登录 WorkBuddy 客户端"] {
        assert_eq!(quota_failure(err)["kind"],"session_dead");
        assert_eq!(enterprise_balance(&json!({"error":err}))["kind"],"session_dead");
    }
    assert_eq!(quota_failure("HTTP 403")["permission_denied"],true);
    assert_eq!(quota_failure("HTTP 429")["kind"],"rate_limited");
    let mut rows = vec![];
    assert!(append_accounts(&json!({"status":200,"body":{"code":0}}), false, &mut rows).is_err());
    assert!(append_accounts(&json!({"status":200,"body":{"code":10085}}), true, &mut rows).is_err());
    append_accounts(&json!({"status":200,"body":{"data":{"Response":{"Data":{"Accounts":[{"Remain":0}]}}}}}),false,&mut rows).unwrap();
    assert_eq!(rows.len(),1);
    assert_eq!(enterprise_balance(&json!({"status":200,"body":{"data":{"credit":0}}}))["credit"],0);
    let parsed = parse_user_resource(&json!({"data":{"Accounts":[{"Remain":0},{}]}}));
    assert!(parsed["packages"][0]["remain"].is_null());
    assert!(parsed["grandRemain"].is_null());
}

/// 是否为计费资源接口的权限限制错误（code:10085 / HTTP 403 / 10085「请求不合法」）
fn is_permission_err(e: &str) -> bool {
    e.contains("10085") || e.contains("403") || e.contains("请求不合法")
}

/// 登录态是否过期（call_api_as 对 401 返回「登录身份过期…」）
fn is_token_expired(e: &str) -> bool {
    e.contains("401") || e.contains("登录身份过期") || e.contains("请重新登录")
}

/// 仅查询签到状态
pub fn get_checkin() -> Value {
    match load_login() {
        Some(l) => call_api_as(&l, &format!("{}{}/checkin-activity-status", api_base(&l), BILLING_METER), "POST", "{}")
            .unwrap_or_else(|e| json!({ "error": e })),
        None => json!({ "error": "未找到本机 WorkBuddy 登录态，请先登录 WorkBuddy 客户端" }),
    }
}

// ===== 宠物旅行（buddy travel） =====

/// 宠物状态端点（所有 travel 接口共用的路径前缀）
const BUDDY_TRAVEL: &str = "/activity/growth/buddy/travel";

/// 查询宠物当前状态（idle / traveling / arrived）—— 指定登录态
pub fn buddy_status_as(login: &LoginInfo) -> Value {
    growth_post(call_api_as(login, &format!("{}{}/status", api_base(login), BUDDY_TRAVEL), "GET", "")
        .unwrap_or_else(|e| json!({ "error": e })))
}
/// 查询宠物当前状态（当前本机登录态）
pub fn buddy_status() -> Value {
    match load_login() {
        Some(l) => buddy_status_as(&l),
        None => json!({ "error": "未找到本机 WorkBuddy 登录态" }),
    }
}

/// 查询可派出地点列表 —— 指定登录态
pub fn buddy_config_as(login: &LoginInfo) -> Value {
    growth_post(call_api_as(login, &format!("{}{}/config", api_base(login), BUDDY_TRAVEL), "GET", "")
        .unwrap_or_else(|e| json!({ "error": e })))
}
/// 查询可派出地点列表（当前本机登录态）
pub fn buddy_config() -> Value {
    match load_login() {
        Some(l) => buddy_config_as(&l),
        None => json!({ "error": "未找到本机 WorkBuddy 登录态" }),
    }
}

/// 派出宠物前往指定地点 —— 指定登录态
pub fn buddy_depart_as(login: &LoginInfo, location_id: &str) -> Value {
    // WorkBuddy 官方 depart 接口要求 location_id 为整数；前端统一传字符串 "1"，
    // 这里智能解析为数字（解析失败则退回原字符串，保持向后兼容）。
    let lid: serde_json::Value = location_id
        .trim()
        .parse::<i64>()
        .map(serde_json::Value::from)
        .unwrap_or_else(|_| serde_json::Value::from(location_id));
    let body = json!({ "location_id": lid }).to_string();
    call_api_as(login, &format!("{}{}/depart", api_base(login), BUDDY_TRAVEL), "POST", &body)
        .unwrap_or_else(|e| json!({ "error": e }))
}
/// 派出宠物（当前本机登录态）
pub fn buddy_depart(location_id: &str) -> Value {
    match load_login() {
        Some(l) => buddy_depart_as(&l, location_id),
        None => json!({ "error": "未找到本机 WorkBuddy 登录态" }),
    }
}

/// 领取已归来宠物的奖励 —— 指定登录态
pub fn buddy_claim_as(login: &LoginInfo) -> Value {
    growth_post(call_api_as(login, &format!("{}{}/claim", api_base(login), BUDDY_TRAVEL), "POST", "{}")
        .unwrap_or_else(|e| json!({ "error": e })))
}
/// 领取已归来宠物的奖励（当前本机登录态）
pub fn buddy_claim() -> Value {
    match load_login() {
        Some(l) => buddy_claim_as(&l),
        None => json!({ "error": "未找到本机 WorkBuddy 登录态" }),
    }
}

// ===== 成长任务（v0.6.29，实测 5.9.3：GET /activity/growth/tasks 200，claim 路由存在）=====

/// 成长任务列表。实测字段：{task_id, code, title, description, status, level_name, url}。
/// status="available" 表示可做未完成；已完成任务可调 claim 领取奖励（服务端返回
/// 400 "task not completed" 说明未完成，属正常业务态而非错误）。
pub fn growth_tasks_as(login: &LoginInfo) -> Value {
    let r = growth_post(call_api_as(login, &format!("{}/activity/growth/tasks", api_base(login)), "GET", "")
        .unwrap_or_else(|e| json!({ "error": e })));
    if let Some(err) = r.get("error") {
        if r.get("personal_only").is_some() {
            return json!({ "ok": false, "personal_only": true, "error": err });
        }
        return json!({ "ok": false, "error": err });
    }
    let status = r.get("status").and_then(|x| x.as_u64()).unwrap_or(0);
    let body = r.get("body").cloned().unwrap_or(Value::Null);
    let (code, msg, data) = growth_unwrap(&body);
    if status != 200 || code != 0 {
        return json!({ "ok": false, "status": status, "error": if msg.is_empty() { format!("HTTP {status}") } else { msg } });
    }
    let tasks = data.get("tasks").cloned().unwrap_or(json!([]));
    let total = tasks.as_array().map(|a| a.len()).unwrap_or(0);
    // 已完成（非 available）的任务数，供 UI 显示进度
    let done = tasks.as_array().map(|a| a.iter().filter(|t| {
        t.get("status").and_then(|x| x.as_str()).map(|s| s != "available").unwrap_or(false)
    }).count()).unwrap_or(0);
    json!({ "ok": true, "tasks": tasks, "total": total, "done": done })
}

/// 领取某个已完成任务的奖励（POST /activity/growth/tasks/{id}/claim）。
pub fn growth_task_claim_as(login: &LoginInfo, task_id: i64) -> Value {
    let r = growth_post(call_api_as(login, &format!("{}/activity/growth/tasks/{}/claim", api_base(login), task_id), "POST", "{}")
        .unwrap_or_else(|e| json!({ "error": e })));
    if let Some(err) = r.get("error") {
        return json!({ "ok": false, "error": err });
    }
    let status = r.get("status").and_then(|x| x.as_u64()).unwrap_or(0);
    let body = r.get("body").cloned().unwrap_or(Value::Null);
    let (code, msg, data) = growth_unwrap(&body);
    if status != 200 || code != 0 {
        return json!({ "ok": false, "status": status, "error": if msg.is_empty() { format!("HTTP {status}") } else { msg }, "data": data });
    }
    json!({ "ok": true, "message": msg, "data": data })
}

// ===== Webhook 通知（v0.6.29，自 token-monitor 的多渠道通知启发）=====

/// 推一条文本到 Bark（GET /{title}/{body}）或企业微信群机器人（POST JSON）。
/// 纯 HTTP，不重试不排队：失败由调用方提示，绝不能影响主流程。
pub fn send_webhook(kind: &str, url: &str, title: &str, body: &str) -> Value {
    if url.trim().is_empty() {
        return json!({ "ok": false, "error": "webhook 地址为空" });
    }
    let client = match reqwest::blocking::Client::builder()
        .timeout(std::time::Duration::from_secs(10))
        .build()
    {
        Ok(c) => c,
        Err(e) => return json!({ "ok": false, "error": format!("构造客户端失败: {e}") }),
    };
    let r = if kind == "wecom" {
        client
            .post(url.trim())
            .json(&json!({ "msgtype": "text", "text": { "content": format!("{title}\n{body}") } }))
            .send()
    } else {
        // Bark：标题与正文是 path 段，需编码
        let enc = |t: &str| t.replace('%', "%25").replace('/', "%2F").replace(' ', "%20").replace('\n', "%0A");
        client
            .get(format!("{}/{}/{}", url.trim().trim_end_matches('/'), enc(title), enc(body)))
            .send()
    };
    match r {
        Ok(resp) => json!({ "ok": resp.status().is_success(), "status": resp.status().as_u16() }),
        Err(e) => json!({ "ok": false, "error": format!("推送失败: {e}") }),
    }
}

// ===== 邀请码 / 企业用量（v0.6.28，调研同类项目引入的新功能） =====

/// 邀请码与邀请人数（GET my-code + invite-records，两接口 5.9.3 实测 200）。
/// 返回 { ok, invite_code, invited_count }
pub fn get_invite_as(login: &LoginInfo) -> Value {
    let c = call_api_as(login, &format!("{}/activity/workbuddy/invitation/v2/my-code", api_base(login)), "GET", "");
    let r = call_api_as(login, &format!("{}/activity/workbuddy/invitation/v2/invite-records?page=1&size=100", api_base(login)), "GET", "");
    let (cv, rv) = match (c, r) {
        (Ok(a), Ok(b)) => (a, b),
        (Err(e), _) | (_, Err(e)) => return json!({ "ok": false, "error": e }),
    };
    let code = cv.get("body").and_then(|b| b.get("data")).and_then(|d| d.get("invite_code"))
        .and_then(|x| x.as_str()).unwrap_or("").to_string();
    let friends = rv.get("body").and_then(|b| b.get("data")).and_then(|d| d.get("friends"))
        .and_then(|f| f.as_array()).map(|a| a.len()).unwrap_or(0);
    if code.is_empty() && friends == 0 {
        return json!({ "ok": false, "error": format!("邀请接口 HTTP {} / {}", 
            cv.get("status").and_then(|x| x.as_u64()).unwrap_or(0),
            rv.get("status").and_then(|x| x.as_u64()).unwrap_or(0)) });
    }
    json!({ "ok": true, "invite_code": code, "invited_count": friends })
}

/// 企业版信用额度与用量（POST get-enterprise-user-usage，5.9.3 实测 200，
/// 数据形如 {"credit":3位小数,"used":...}）。个人版账号调它会返回业务错误，前端按形态分流。
pub fn enterprise_usage_as(login: &LoginInfo) -> Value {
    call_api_as(login, &format!("{}/v2/billing/meter/get-enterprise-user-usage", api_base(login)), "POST", "{}")
        .unwrap_or_else(|e| json!({ "error": e }))
}

// ===== 宠物能量 / 盲盒抽奖（growth center） =====
//
// 成长中心「宠物能量 / 盲盒抽奖」是 Web 端功能（Electron 客户端只有 buddy travel）。
// 接口均在 copilot.tencent.com 上，与登录态 token 绑定：
//   GET  /activity/growth/energy           -> {code,msg,data:{balance,total_consumed,total_earned}}  （宠物能量余额）
//   GET  /activity/growth/buddy/quota      -> {code,msg,data:{affordable,balance,cost_per_open,max_open_count}} （抽奖额度）
//   POST /activity/growth/buddy/open       -> {"count":N} 抽奖；能量不足返回 {code:400,msg:"insufficient energy"}
//
// 「能量已满」判定：quota.affordable >= 1（即 balance >= cost_per_open，可抽至少 1 个盲盒）。

const PET_ENERGY: &str = "/activity/growth/energy";
const PET_QUOTA: &str = "/activity/growth/buddy/quota";
const PET_OPEN: &str = "/activity/growth/buddy/open";

/// 成长系统响应后处理（v0.6.28）：
/// 企业版身份调宠物/成长接口时，服务端固定返回 403 + "growth system is only available
/// for personal users"（实测 5.9.3）。此前这条会被当成普通 HTTP 错误层层上抛，
/// 用户看到的是"能量接口 HTTP 403"这种天书。这里注入 personal_only 标记与人话错误。
fn growth_post(r: Value) -> Value {
    let status = r.get("status").and_then(|x| x.as_u64()).unwrap_or(0);
    if status == 403 {
        let body = r.get("body").cloned().unwrap_or(Value::Null);
        let msg = body.get("msg").and_then(|x| x.as_str()).unwrap_or("");
        if msg.contains("only available for personal users") {
            let mut out = r;
            out["personal_only"] = json!(true);
            out["error"] = json!("宠物/成长系统仅个人版可用（该账号当前是企业版身份）");
            return out;
        }
    }
    r
}

/// 解析成长中心接口包裹体 {code,msg,data}，返回 (业务码, 文案, data)
fn growth_unwrap(body: &Value) -> (i64, String, Value) {
    let code = body.get("code").and_then(|x| x.as_i64()).unwrap_or(-1);
    let msg = body.get("msg").and_then(|x| x.as_str()).unwrap_or("").to_string();
    let data = body.get("data").cloned().unwrap_or(Value::Null);
    (code, msg, data)
}

/// 查询宠物能量 + 抽奖额度（指定登录态），合并为统一结构。
/// 返回 { ok, energy_balance, energy_earned, energy_consumed, cost_per_open,
///        affordable, max_open_count, is_full, error? }
pub fn pet_energy_as(login: &LoginInfo) -> Value {
    let e = call_api_as(login, &format!("{}{}", api_base(login), PET_ENERGY), "GET", "");
    let q = call_api_as(login, &format!("{}{}", api_base(login), PET_QUOTA), "GET", "");
    let ev = match e { Ok(v) => growth_post(v), Err(err) => return json!({ "ok": false, "error": err }) };
    let qv = match q { Ok(v) => growth_post(v), Err(err) => return json!({ "ok": false, "error": err }) };
    let e_status = ev.get("status").and_then(|x| x.as_u64()).unwrap_or(0);
    let q_status = qv.get("status").and_then(|x| x.as_u64()).unwrap_or(0);
    if e_status != 200 || q_status != 200 {
        // 企业版身份调成长系统的固定响应（见 growth_post）
        if ev.get("personal_only").is_some() || qv.get("personal_only").is_some() {
            return json!({ "ok": false, "personal_only": true,
                "error": "宠物/成长系统仅个人版可用（该账号当前是企业版身份）" });
        }
        return json!({ "ok": false, "error": format!("能量接口 HTTP {} / 额度接口 HTTP {}", e_status, q_status) });
    }
    let e_body = ev.get("body").cloned().unwrap_or(Value::Null);
    let q_body = qv.get("body").cloned().unwrap_or(Value::Null);
    let (e_code, _e_msg, e_data) = growth_unwrap(&e_body);
    let (q_code, q_msg, q_data) = growth_unwrap(&q_body);
    if e_code != 0 || q_code != 0 {
        return json!({ "ok": false, "error": if q_msg.is_empty() { "能量查询失败：未知业务错误".into() } else { q_msg } });
    }
    let balance = q_data.get("balance").and_then(|x| x.as_f64()).unwrap_or(0.0);
    let cost_per_open = q_data.get("cost_per_open").and_then(|x| x.as_f64()).unwrap_or(0.0);
    let affordable = q_data.get("affordable").and_then(|x| x.as_i64()).unwrap_or(0);
    let max_open_count = q_data.get("max_open_count").and_then(|x| x.as_i64()).unwrap_or(0);
    let total_earned = e_data.get("total_earned").and_then(|x| x.as_f64()).unwrap_or(0.0);
    let total_consumed = e_data.get("total_consumed").and_then(|x| x.as_f64()).unwrap_or(0.0);
    let is_full = affordable >= 1;
    json!({
        "ok": true,
        "energy_balance": balance,
        "energy_earned": total_earned,
        "energy_consumed": total_consumed,
        "cost_per_open": cost_per_open,
        "affordable": affordable,
        "max_open_count": max_open_count,
        "is_full": is_full
    })
}

/// 查询宠物能量 + 抽奖额度（当前本机登录态）
pub fn pet_energy() -> Value {
    match load_login() {
        Some(l) => pet_energy_as(&l),
        None => json!({ "ok": false, "error": "未找到本机 WorkBuddy 登录态" }),
    }
}

/// 抽盲盒（指定登录态）。count 为该次抽取个数（受 balance 与 max_open_count 双重限制）。
/// 返回 { ok, status, message?, data?, error? }；能量不足时 data 为空且 error 含文案。
pub fn pet_draw_as(login: &LoginInfo, count: u64) -> Value {
    let cnt = if count < 1 { 1 } else { count };
    let body = json!({ "count": cnt }).to_string();
    let r = call_api_as(login, &format!("{}{}", api_base(login), PET_OPEN), "POST", &body);
    match r {
        Ok(v) => {
            let v = growth_post(v);
            if v.get("personal_only").is_some() {
                return json!({ "ok": false, "status": 403, "personal_only": true,
                    "error": v.get("error").cloned().unwrap_or(json!("宠物仅个人版可用")) });
            }
            let status = v.get("status").and_then(|x| x.as_u64()).unwrap_or(0);
            let b = v.get("body").cloned().unwrap_or(Value::Null);
            let (code, msg, data) = growth_unwrap(&b);
            if status != 200 || code != 0 {
                let err = if msg.is_empty() { format!("HTTP {}", status) } else { msg.clone() };
                return json!({ "ok": false, "status": status, "error": err, "body": b });
            }
            json!({ "ok": true, "status": status, "message": msg, "data": data, "body": b })
        }
        Err(e) => json!({ "ok": false, "error": e }),
    }
}

/// 抽盲盒（当前本机登录态）
pub fn pet_draw(count: u64) -> Value {
    match load_login() {
        Some(l) => pet_draw_as(&l, count),
        None => json!({ "ok": false, "error": "未找到本机 WorkBuddy 登录态" }),
    }
}

// ===== 本地信息 =====

/// WorkBuddy 本机数据根目录（跨平台）：
///   macOS:   ~/Library/Application Support/CodeBuddyExtension/Data （WorkBuddy 名亦兼容）
///   Windows: %LOCALAPPDATA%\CodeBuddyExtension\Data（新版客户端实际落盘位置，
///            与 account_ops::auth_file 对齐）；旧版个别环境在 %APPDATA%（Roaming），
///            故 LOCALAPPDATA 优先、APPDATA 兜底。
fn data_root() -> std::path::PathBuf {
    if cfg!(target_os = "windows") {
        let local = std::env::var("LOCALAPPDATA").unwrap_or_default();
        let roaming = std::env::var("APPDATA").unwrap_or_default();
        let candidates = [
            std::path::PathBuf::from(&local).join("CodeBuddyExtension").join("Data"),
            std::path::PathBuf::from(&roaming).join("CodeBuddyExtension").join("Data"),
        ];
        candidates
            .into_iter()
            .find(|p| p.exists())
            .unwrap_or_else(|| {
                std::path::PathBuf::from(&local).join("CodeBuddyExtension").join("Data")
            })
    } else {
        let home = std::env::var("HOME").unwrap_or_default();
        let asp = std::path::Path::new(&home).join("Library").join("Application Support");
        // 优先已知目录名，回退一层扫描（覆盖 productName 变体）
        for app in &["CodeBuddyExtension", "WorkBuddy"] {
            let p = asp.join(app).join("Data");
            if p.exists() {
                return p;
            }
        }
        if let Ok(rd) = std::fs::read_dir(&asp) {
            for e in rd.flatten() {
                if !e.file_type().map(|t| t.is_dir()).unwrap_or(false) {
                    continue;
                }
                let p = e.path().join("Data");
                if p.exists() {
                    return p;
                }
            }
        }
        asp.join("CodeBuddyExtension").join("Data")
    }
}

/// WorkBuddy 安装包路径（跨平台），找不到返回 None（不崩溃）
fn app_bundle_path() -> Option<std::path::PathBuf> {
    if cfg!(target_os = "windows") {
        let local = std::env::var("LOCALAPPDATA").unwrap_or_default();
        let candidates = [
            format!("{}\\Programs\\WorkBuddy\\WorkBuddy.exe", local),
            "C:\\Program Files\\WorkBuddy\\WorkBuddy.exe".to_string(),
            format!("{}\\WorkBuddy\\WorkBuddy.exe", local),
        ];
        candidates.iter().map(std::path::PathBuf::from).find(|p| p.exists())
    } else if cfg!(target_os = "linux") {
        // flatpak：应用文件在 ~/.var/app/com.tencent.WorkBuddy/ 下（files/ 目录）；
        // 原生安装：/opt/WorkBuddy（官方 deb 布局）。目录存在即认为已安装。
        if let Ok(home) = std::env::var("HOME") {
            let fp = std::path::Path::new(&home).join(".var/app/com.tencent.WorkBuddy/files");
            if fp.is_dir() { return Some(fp); }
        }
        let opt = std::path::Path::new("/opt/WorkBuddy");
        if opt.is_dir() { Some(opt.to_path_buf()) } else { None }
    } else {
        let p = std::path::Path::new("/Applications/WorkBuddy.app");
        if p.exists() { Some(p.to_path_buf()) } else { None }
    }
}

/// v0.7.25（issue #14）：带条目预算的目录大小统计，超过 cap 个条目提前返回（complete=false）。
/// 实测 Windows 重度机器 ~/.workbuddy 下单目录 25.7 万文件，无预算递归统计一次 >8s，
/// 直接把同步 get_all 拖过前端超时线。
fn dir_size_capped(p: &std::path::Path, cap: usize) -> (u64, bool) {
    let mut total = 0u64;
    let mut visited = 0usize;
    let mut stack = vec![p.to_path_buf()];
    while let Some(d) = stack.pop() {
        let Ok(rd) = std::fs::read_dir(&d) else { continue };
        for e in rd.flatten() {
            visited += 1;
            if visited > cap {
                return (total, false);
            }
            let fp = e.path();
            match fp.metadata() {
                Ok(m) if m.is_dir() => stack.push(fp),
                Ok(m) => total += m.len(),
                Err(_) => {}
            }
        }
    }
    (total, true)
}

fn local_accounts(cur: &str) -> Value {
    let base = data_root();
    let mut accounts = Vec::new();
    if let Ok(rd) = std::fs::read_dir(&base) {
        for e in rd.flatten() {
            if !e.file_type().map(|t| t.is_dir()).unwrap_or(false) { continue; }
            let name = e.file_name().to_string_lossy().into_owned();
            let (size, complete) = dir_size_capped(&e.path(), 1500);
            // 截断时 size 字符串追加 "+"（前端只展示字符串，JSON 结构不变）
            let size_str = if complete {
                du_human(size)
            } else if size > 0 {
                format!("{}+", du_human(size))
            } else {
                "…".to_string()
            };
            let has_login = e.path().join("auth").join("workbuddy-desktop.info").exists()
                || e.path().join("auth").join("Tencent-Cloud.coding-copilot.info").exists();
            let is_current = name == cur || (name == "Public" && !cur.is_empty());
            accounts.push(json!({
                "name": name,
                "size": size_str,
                "sizeBytes": size,
                "has_login": has_login,
                "is_current": is_current,
            }));
        }
    }
    json!({ "dataRoot": base.to_string_lossy(), "accounts": accounts })
}

#[allow(dead_code)] // 保留递归版供小目录精确统计（当前无调用点，勿删）
fn dir_size(p: &std::path::Path) -> u64 {
    let mut total = 0;
    if let Ok(rd) = std::fs::read_dir(p) {
        for e in rd.flatten() {
            let fp = e.path();
            if let Ok(meta) = fp.metadata() {
                if meta.is_dir() {
                    total += dir_size(&fp);
                } else {
                    total += meta.len();
                }
            }
        }
    }
    total
}

fn du_human(bytes: u64) -> String {
    let units = ["B", "KB", "MB", "GB", "TB"];
    let mut v = bytes as f64;
    let mut i = 0;
    while v >= 1024.0 && i < units.len() - 1 {
        v /= 1024.0;
        i += 1;
    }
    format!("{:.1} {}", v, units[i])
}

fn app_env() -> Value {
    let bundle = app_bundle_path();
    let app_bundle_str = bundle.as_ref().map(|p| p.to_string_lossy().into_owned()).unwrap_or_else(|| "（未检测到安装路径）".into());
    let mut out = json!({
        "platform": if cfg!(target_os = "windows") { "win32" } else if cfg!(target_os = "macos") { "darwin" } else { "linux" },
        "arch": std::env::consts::ARCH,
        "node": "—", // Tauri 不含 Node
        "appBundle": app_bundle_str,
    });
    if let Some(b) = &bundle {
        if cfg!(target_os = "macos") {
            let plist = format!("{}/Contents/Info.plist", b.display());
            if let Ok(s) = std::fs::read_to_string(&plist) {
                let grab = |k: &str| -> Option<String> {
                    let key = format!("<key>{}</key>", k);
                    let idx = s.find(&key)?;
                    let rest = &s[idx + key.len()..];
                    let sidx = rest.find("<string>")? + "<string>".len();
                    let eidx = rest[sidx..].find("</string>")?;
                    Some(rest[sidx..sidx + eidx].to_string())
                };
                if let Some(v) = grab("CFBundleShortVersionString") { out["version"] = json!(v); }
                if let Some(v) = grab("CFBundleVersion") { out["build"] = json!(v); }
            }
        }
        // Windows 暂未解析 exe 版本资源，保留平台/架构即可；不崩溃。
        {
        let (asz, ac) = dir_size_capped(b, 1500);
        out["appSize"] = json!(if ac { du_human(asz) } else if asz > 0 { format!("{}+", du_human(asz)) } else { "…".to_string() });
    }
    }
    out
}

fn chrono_now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn iso(secs: u64) -> String {
    simple_iso(secs)
}

fn simple_iso(secs: u64) -> String {
    // 基于 UTC 的粗略格式化（年/月/日/时/分/秒）
    const DAYS: [u32; 12] = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    let mut days = secs / 86400;
    let mut year = 1970;
    loop {
        let leap = if year % 4 == 0 && (year % 100 != 0 || year % 400 == 0) { 366 } else { 365 };
        if days < leap as u64 { break; }
        days -= leap as u64;
        year += 1;
    }
    let leap = year % 4 == 0 && (year % 100 != 0 || year % 400 == 0);
    let mut month = 1;
    let mut rem = days;
    let days_in = |m: u32, leap: bool| if m == 2 && leap { 29 } else { DAYS[(m - 1) as usize] };
    while month <= 12 {
        let d = days_in(month, leap);
        if rem < d as u64 { break; }
        rem -= d as u64;
        month += 1;
    }
    let day = rem + 1;
    let secs_in_day = secs % 86400;
    let hour = secs_in_day / 3600;
    let minute = (secs_in_day % 3600) / 60;
    let second = secs_in_day % 60;
    format!("{:04}-{:02}-{:02}T{:02}:{:02}:{:02}.000Z", year, month, day, hour, minute, second)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn models_smoke() {
        let list = models::list_custom();
        println!("list_custom: ok={} count={} path={}", list["ok"], list["count"], list["path"]);
        let models = list["models"].as_array().unwrap();
        for m in models.iter().take(3) {
            println!("  - id={} name={} key={} url={}", m["id"], m["name"], m["apiKey"], m["url"]);
        }
        let cur = models::current_model();
        println!("current_model: ok={} id={:?} source={}", cur["ok"], cur["model_id"], cur["source"]);
        let off = models::official_list();
        println!("official: count={}", off.as_array().unwrap().len());
    }
    #[test]
    fn models_roundtrip() {
        // 备份+原子写 不实际改文件：仅验证 add/update/delete 的错误分支
        let r = models::update_model("__no_such_model__", json!({}));
        println!("update no-such -> err={:?}", r.is_err());
        let r = models::delete_model("__no_such_model__");
        println!("delete no-such -> err={:?}", r.is_err());
    }
}
