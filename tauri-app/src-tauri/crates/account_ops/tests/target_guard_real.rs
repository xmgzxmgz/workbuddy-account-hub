// 真实数据验证：已知 4c6af085 快照 401 → guard 必须拒绝；763ec1d8 企业版 200 → 必须放行
#[test]
#[ignore]
fn guard_blocks_revoked_and_allows_healthy() {
    let vault = account_ops::vault_dir();
    let cases = [
        ("4c6af085-6a28-4c45-8025-099590dac28a", true),          // 401 → 应拒绝
        ("763ec1d8-e48f-41c2-8f55-db0e762654f2@g2qqhhq47u2o", false), // 200 → 应放行
    ];
    for (key, should_block) in cases {
        let r = account_ops::check_target_health(&vault, key);
        match (&r, should_block) {
            (Err(e), true) => println!("✓ 已拒绝 {} → {}", &key[..8], e.split('|').next().unwrap_or("")),
            (Ok(_), false) => println!("✓ 已放行 {}", &key[..8]),
            _ => panic!("判定不符预期: key={key} result={r:?} expect_block={should_block}"),
        }
    }
}
