fn main() {
    match wb_api::oauth::oauth_start_state(true) {
        Ok(v) => println!("OK: state_len={} authUrl_host={} authUrl_len={}", v["state"].as_str().unwrap_or("").len(), v["authUrl"].as_str().unwrap_or("").chars().take(40).collect::<String>(), v["authUrl"].as_str().unwrap_or("").len()),
        Err(e) => println!("ERR: {e}"),
    }
}
