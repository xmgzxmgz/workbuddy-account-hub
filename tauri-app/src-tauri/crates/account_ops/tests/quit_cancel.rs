#![cfg(target_os = "macos")]
use std::{fs, os::unix::fs::PermissionsExt, process::Command};

// Only the child has a synthetic PATH; no command ever targets a real client.
#[test]
fn refuses_to_switch_when_quit_is_cancelled() {
    if let Some(dir) = std::env::var_os("HUB_FAKE_QUIT_DIR") {
        assert_eq!(std::env::var_os("PATH"),Some(dir));
        assert!(account_ops::quit_workbuddy().unwrap_err().contains("未能完全退出"));
        return;
    }
    let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
    fs::create_dir(&dir).unwrap();
    for (name, script) in [
        ("lsof", "echo 4242"),
        ("osascript", "echo quit >> calls; exit 1"),
        ("kill", "echo \"$1\" >> calls; exit 0"),
    ] {
        let path=dir.join(name);
        fs::write(&path, format!("#!/bin/sh\n{script}\n")).unwrap();
        fs::set_permissions(path,fs::Permissions::from_mode(0o700)).unwrap();
    }
    let status=Command::new(std::env::current_exe().unwrap())
        .current_dir(&dir).env("PATH",&dir).env("HUB_FAKE_QUIT_DIR",&dir)
        .status().unwrap();
    assert!(status.success());
    let calls=fs::read_to_string(dir.join("calls")).unwrap();
    assert!(calls.starts_with("quit\n-0\n"));
    assert!(calls.lines().skip(1).all(|s|s=="-0"));
    fs::remove_dir_all(dir).unwrap();
}
