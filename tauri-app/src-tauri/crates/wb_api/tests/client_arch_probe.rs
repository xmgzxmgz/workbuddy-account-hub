#[test]
#[ignore]
fn dump_client_arch() {
    println!("{}", serde_json::to_string_pretty(&wb_api::client_arch()).unwrap());
}
