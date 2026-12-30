//! Manual live switch. Requires explicit target key, or reads it on stdin.
use account_ops::{switch_account_full, vault_dir};
fn main() {
    let mut args = std::env::args().skip(1);
    let mut key = args.next().expect("switch_live <key|-> [migrate]");
    if key == "-" {
        key.clear();
        std::io::stdin().read_line(&mut key).unwrap();
        key = key.trim().to_owned();
    }
    let follow = args.next().is_some_and(|s| s == "1");
    let vault = vault_dir();
    assert!(account_ops::list_accounts(&vault).iter()
        .any(|x| x.key == key && !x.current && x.has_snapshot), "invalid target");
    match switch_account_full(&vault, &key, false, follow) {
        Ok(r) => println!("switch returned: restarted={} sessions={} warning={}",
            r.restart_workbuddy, r.moved_sessions, r.warning),
        Err(e) => {
            let kind = e.split(':').next().unwrap_or("");
            eprintln!("switch failed: {}", if kind.starts_with("TARGET_") { kind } else { "client or storage error" });
            std::process::exit(1);
        }
    }
}
