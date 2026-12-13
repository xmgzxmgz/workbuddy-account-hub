fn main() {
    for c in wb_api::auth_candidates() {
        let mt = std::fs::metadata(&c).and_then(|m| m.modified()).ok();
        let mt_s = mt.map(|t| format!("{:?}", t.elapsed().unwrap_or_default().as_secs())).unwrap_or("?".into());
        println!("候选: exists-el={} age={}s {}", c.exists(), mt_s, c.display());
    }
    match wb_api::active_auth_file() {
        Some(p) => println!(">>> 选中: {}", p.display()),
        None => println!(">>> 选中: None"),
    }
}
