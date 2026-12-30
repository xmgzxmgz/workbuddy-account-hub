//! Read-only preflight for manual switch testing. Never print identities or chat text.
use account_ops as ops;
use rusqlite::{Connection, OpenFlags};
fn main() {
    let vault = ops::vault_dir();
    let db = Connection::open_with_flags(ops::workbuddy_db_path_pub().unwrap(), OpenFlags::SQLITE_OPEN_READ_ONLY).unwrap();
    let rows = ops::list_accounts(&vault);
    let states = ops::load_states(&vault);
    println!("running={}", ops::is_workbuddy_running());
    for (i,a) in rows.iter().enumerate() {
        let mut used = Vec::new();
        for (table,col) in [("sessions","user_id"),("spaces","user_id"),("automations","owner_user_id"),("automation_delivery_outbox","owner_user_id"),("memory","user_id")] {
            let q = format!("SELECT COUNT(*) FROM {table} WHERE {col}=?1");
            used.push(db.query_row(&q,[&a.uid],|r| r.get::<_,i64>(0)).unwrap_or(-1));
        }
        let region = ops::account_region(&vault,&a.key);
        let cached = states.get(&a.key).map(|s|s.state.as_str()).unwrap_or("-");
        println!("#{i} active={} {} {} snapshot={} {cached} rows={used:?}",a.current,a.form,region,a.has_snapshot);
        if std::env::args().skip(1).any(|v|v==i.to_string()) {
            if let Some(login) = ops::login_for_account(&vault,a) {
                let result=wb_api::preflight_login(&login);
                println!("verified_uid={} region={} status={} http={}",login.uid==a.uid,wb_api::region_of_domain(&login.domain),result["state"],result["http_status"]);
            }
        }
    }
}
