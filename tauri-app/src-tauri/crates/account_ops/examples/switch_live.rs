//! v0.7.23 切换链路实测：用与安装版完全相同的源码路径执行一次真实切换。
//! 用法：cargo run --release --example switch_live -- <key> [migrate]
use account_ops::switch_account_full;
use std::path::PathBuf;

fn main() {
    let mut args = std::env::args().skip(1);
    let key = args.next().expect("用法: switch_live <key> [migrate]");
    let migrate: bool = args.next().map(|s| s != "0").unwrap_or(true);
    let vault = PathBuf::from("/Users/xiamuguizhi/.workbuddy-account-hub/vault");
    println!(">>> 切换 key={key} migrate_sessions={migrate}");
    match switch_account_full(&vault, &key, true, migrate) {
        Ok(r) => println!("<<< SWITCH OK: msg={}", r.message.chars().take(200).collect::<String>()),
        Err(e) => {
            eprintln!("<<< SWITCH ERR: {e}");
            std::process::exit(1);
        }
    }
}
