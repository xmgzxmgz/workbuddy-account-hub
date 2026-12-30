//! v0.9.0 冒烟：clients_status / usage_stats / session_links_scan
fn main() {
    let vault = account_ops::vault_dir();
    let c = account_ops::clients_status();
    println!("== clients (installed={}) ==", c["installedCount"]);
    for x in c["clients"].as_array().unwrap() {
        println!("  - {} installed={} supported={} uid={} note={}",
            x["name"].as_str().unwrap_or("?"), x["installed"], x["supported"],
            x["currentUid"].as_str().unwrap_or("-"),
            x["note"].as_str().unwrap_or("").chars().take(60).collect::<String>());
    }
    let u = account_ops::usage_stats(&vault, 30);
    println!("== usage ok={} tokens={} sessions={} allSessions={} ==", u["ok"], u["totalTokens"], u["usageSessions"], u["allSessions"]);
    for a in u["byAccount"].as_array().map(|x| x.clone()).unwrap_or_default().iter().take(4) {
        println!("  acc {} tokens={} sessions={}", a["name"], a["tokens"], a["sessions"]);
    }
    for m in u["byModel"].as_array().map(|x| x.clone()).unwrap_or_default().iter().take(4) {
        println!("  model {} tokens={} sessions={}", m["model"], m["tokens"], m["sessions"]);
    }
    println!("  daily points: {}", u["daily"].as_array().map(|x| x.len()).unwrap_or(0));
    let s = account_ops::session_links_scan(&vault);
    println!("== links scan ok={} candidates={} ==", s["ok"], s["count"]);
    for cnd in s["candidates"].as_array().map(|x| x.clone()).unwrap_or_default().iter().take(5) {
        let ms = cnd["members"].as_array().unwrap();
        println!("  `{}` members={}", cnd["title"].as_str().unwrap_or("").chars().take(30).collect::<String>(), ms.len());
        for m in ms { println!("      {} {} ts={} used={}", m["uid"].as_str().unwrap_or("").chars().take(8).collect::<String>(), m["sessionId"].as_str().unwrap_or("").chars().take(8).collect::<String>(), m["updatedAt"], m["used"]); }
    }
}
