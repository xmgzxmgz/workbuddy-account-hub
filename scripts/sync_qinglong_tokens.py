#!/usr/bin/env python3
"""把 Account Hub vault 里最新的明文 token 同步到极空间青龙签到配置。

背景（2026-12-30 刷新隔离）：官方 5.13.x 起 refreshToken 一次性轮换，同一账号
只能有一处刷新——青龙已禁用自动 refresh（ZaiZaiCat api.py 的 WB_ALLOW_REFRESH
开关），token 统一由本脚本从账户中枢 vault 导入（token.json + WB_ACCESS_TOKENS）。

流程：离线解密 vault（Rust example dump_plain_tokens，全程不联网、不登录）
  → 组装 token.json accounts + env 字符串
  → 经 SSH 推送到 NAS（备份旧文件，sudo 写入）
  → 本地记录 ~/.workbuddy-account-hub/qinglong_uids.json

用法：
  QL_SUDO_PW='<nas 登录密码>' python3 scripts/sync_qinglong_tokens.py
  python3 scripts/sync_qinglong_tokens.py --dry-run   # 只显示将写入的账号，不写远程
环境变量：
  QL_SUDO_PW   NAS 上 13950215101a 的登录密码（sudo 用；不写进仓库）
  QL_SSH_HOST  SSH 主机别名，默认 zspace
"""
import argparse, json, os, subprocess, sys, tempfile

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TAURI_DIR = os.path.join(REPO, "tauri-app", "src-tauri")
QL_DIR = "/data_n005/data/udata/real/13950215101a/Docker_compose/qinglong"
TOK_JSON = f"{QL_DIR}/scripts/ZaiZaiCat-Checkin/config/token.json"
DB_PATH = f"{QL_DIR}/db/database.sqlite"

REMOTE_PY = r'''
import json, sqlite3, shutil, time, os
TS = time.strftime('%Y%m%d-%H%M%S')
p = json.load(open('/tmp/wb_import_payload.json'))
shutil.copy2('{tok}', '{tok}.bak_' + TS)
shutil.copy2('{db}', '{db}.bak_' + TS)
d = json.load(open('{tok}'))
d['workbuddy']['accounts'] = p['accounts']
tmp = '{tok}.tmp'
with open(tmp, 'w', encoding='utf-8') as f:
    json.dump(d, f, ensure_ascii=False, indent=2)
os.replace(tmp, '{tok}')
con = sqlite3.connect('{db}')
row = con.execute("SELECT id FROM Envs WHERE name='WB_ACCESS_TOKENS'").fetchone()
if row:
    con.execute("UPDATE Envs SET value=? WHERE id=?", (p['env'], row[0]))
else:
    con.execute("INSERT INTO Envs (name, value, status) VALUES ('WB_ACCESS_TOKENS', ?, 1)", (p['env'],))
con.commit(); con.close()
print('OK accounts=%d env_len=%d backup=%s' % (len(p['accounts']), len(p['env']), TS))
'''

def run(cmd, **kw):
    return subprocess.run(cmd, capture_output=True, text=True, **kw)

def jwt_exp_ms(tok):
    """取 JWT exp（毫秒）；解析失败/无 exp 返回 0。"""
    import base64, time
    try:
        seg = tok.split(".")[1]
        seg += "=" * (-len(seg) % 4)
        d = json.loads(base64.urlsafe_b64decode(seg))
        return int(d.get("exp", 0)) * 1000
    except Exception:
        return 0

def dump_tokens():
    exe = os.path.join(TAURI_DIR, "target", "release", "examples", "dump_plain_tokens")
    if not os.path.exists(exe):
        r = run(["cargo", "run", "--release", "-p", "account_ops", "--example", "dump_plain_tokens"], cwd=TAURI_DIR)
        if r.returncode != 0:
            sys.exit("dump_plain_tokens 失败:\n" + (r.stderr or "")[-800:])
        out = r.stdout
    else:
        r = run([exe])
        if r.returncode != 0:
            sys.exit("dump_plain_tokens 失败:\n" + (r.stderr or "")[-800:])
        out = r.stdout
    return json.loads(out)

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--host", default=os.environ.get("QL_SSH_HOST", "zspace"))
    a = ap.parse_args()

    import time
    now_ms = int(time.time() * 1000)
    toks = []
    for t in dump_tokens():
        exp = jwt_exp_ms(t["accessToken"])
        if exp and exp < now_ms:
            print(f"跳过已过期账号 {t.get('phoneNumber') or t['uid'][:13]}（AT exp 已过）")
            continue
        toks.append(t)
    accounts, uids = [], []
    for t in toks:
        name = t.get("phoneNumber") or t["uid"][:13]
        accounts.append({
            "account_name": name,
            "access_token": t["accessToken"],
            "refresh_token": t["refreshToken"],
            "uid": t["uid"],
            "enterprise_id": "",
            "domain": "",
        })
        uids.append(t["uid"])
    env_str = ",".join(f"{t['uid']}:{t['accessToken']}" for t in toks)
    print(f"vault 解密得到 {len(accounts)} 个账号：" + ", ".join(f"{x['account_name']}" for x in accounts))
    if a.dry_run:
        return

    pw = os.environ.get("QL_SUDO_PW", "")
    if not pw:
        sys.exit("缺少 QL_SUDO_PW 环境变量（NAS sudo 密码）")

    payload = json.dumps({"accounts": accounts, "env": env_str}, ensure_ascii=False)
    # 1) 上传 payload + 远端脚本
    r = run(["ssh", a.host, "cat > /tmp/wb_import_payload.json"], input=payload)
    if r.returncode != 0:
        sys.exit("上传 payload 失败: " + r.stderr)
    script = REMOTE_PY.format(tok=TOK_JSON, db=DB_PATH)
    r = run(["ssh", a.host, "cat > /tmp/ql_import.py"], input=script)
    if r.returncode != 0:
        sys.exit("上传脚本失败: " + r.stderr)
    # 2) sudo 执行（密码走 stdin，不进命令行）
    r = run(["ssh", a.host, f"sudo -S -p '' python3 /tmp/ql_import.py; rm -f /tmp/ql_import.py /tmp/wb_import_payload.json"], input=pw + "\n")
    if r.returncode != 0 or "OK" not in r.stdout:
        sys.exit("写入青龙失败: " + (r.stdout + r.stderr)[-600:])
    print(r.stdout.strip())
    # 3) 本地记录（供其他脚本/Hub 参考哪些账号已同步）
    home = os.path.expanduser("~")
    rec = os.path.join(home, ".workbuddy-account-hub", "qinglong_uids.json")
    with open(rec, "w", encoding="utf-8") as f:
        json.dump({"uids": uids, "syncedAt": __import__("time").time()}, f, ensure_ascii=False)
    print("已记录", rec)

if __name__ == "__main__":
    main()
