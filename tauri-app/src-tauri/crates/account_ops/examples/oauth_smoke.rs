//! 扫码登录链路冒烟：start → poll（未扫码应 done:false）→ cancel
fn main() {
    match account_ops::oauth_login_start(true) {
        Ok(v) => {
            let id = v["loginId"].as_str().unwrap_or("").to_string();
            println!("start ok loginId={} qr_len={}", &id[..id.len().min(12)], v["qrContent"].as_str().unwrap_or("").len());
            let p = account_ops::oauth_login_poll(&id);
            println!("poll -> done={} error={}", p["done"], p["error"]);
            let c = account_ops::oauth_login_cancel(&id);
            println!("cancel -> {}", c["ok"]);
        }
        Err(e) => println!("ERR: {e}"),
    }
}
