# 原 100 問逐項複核 · 0.12.1

[原始條件](review-100.md) · [工作台](../tauri-app/src/workspace.js) · [工具](../tauri-app/src/center.js) · [樣式](../tauri-app/src/workspace.css) · [瀏覽器測試](../tauri-app/tests/workspace.mjs) · [原生端](../tauri-app/src-tauri/src/main.rs)

「實作」是程式或資產可定位，並非實機測試。「測試」是本輪自動化有對應斷言，瀏覽器使用模擬帳戶。「發行」按版本核對附件及工作流，非跨平台真機驗收。圖示存在不代表系統快取立即刷新。原清單 #1–#100 不是 100 個已修復的錯誤。

| # | 問題 | 證據層級 | 位置或檢查點 | 本版修正 |
|---:|---|---|---|---|
| 1 | Dock 一眼看得出是帳戶工具嗎？ | 實作 | mark.svg | 保留 |
| 2 | 縮小到 32 像素還能辨識嗎？ | 實作 | 32x32.png | 保留 |
| 3 | 是否有可再製原稿？ | 實作 | mark.svg | 保留 |
| 4 | Windows 捷徑會留舊圖嗎？ | 實作 | icon.ico | 保留 |
| 5 | Mac Finder 會留舊圖嗎？ | 實作 | icon.icns | 保留 |
| 6 | Linux 選單圖示是否一致？ | 實作 | 128x128.png | 保留 |
| 7 | 左欄和桌面看起來是同一程式嗎？ | 實作 | index.html brand | 保留 |
| 8 | 首屏是否能辨識產品？ | 實作 | index.html brand | 保留 |
| 9 | 小視窗找得到偏好設定嗎？ | 實作 | CSS aside | 保留 |
| 10 | 長名稱能否看全？ | 實作 | renderList title | 保留 |
| 11 | 要處理的帳戶有幾個？ | 實作 | refreshCounts alerts | 保留 |
| 12 | 星標有多少個？ | 實作 | refreshCounts stars | 保留 |
| 13 | 篩選後還有多少帳戶？ | 實作 | renderList count | 小螢幕保留數量 |
| 14 | 能否一次清空條件？ | 測試 | action reset | 保留 |
| 15 | 搜尋能同時比對兩個條件嗎？ | 測試 | terms.every | 保留 |
| 16 | 全形英文會找不到嗎？ | 測試 | normalizeText | 保留 |
| 17 | 能只看已存快照嗎？ | 測試 | condition ready | 保留 |
| 18 | 能只看未存快照嗎？ | 測試 | condition missing | 保留 |
| 19 | 能單獨找登入失效嗎？ | 測試 | condition login | 保留 |
| 20 | 要找餘額用完的帳戶怎麼辦？ | 測試 | condition empty | 保留 |
| 21 | 可只找三天內到期嗎？ | 測試 | condition soon | 保留 |
| 22 | 能從最少餘額開始看嗎？ | 測試 | order low | 保留 |
| 23 | 沒有餘額資料怎麼排？ | 測試 | sort diff | 未知值固定在不限量之後（低到高） |
| 24 | 能直接按最近使用排序嗎？ | 實作 | settings.last | 保留 |
| 25 | 相同名字會混淆嗎？ | 實作 | form / mask | 保留 |
| 26 | 過短 ID 會完全露出嗎？ | 測試 | mask | 保留 |
| 27 | 個人與企業的別名會串用嗎？ | 實作 | edit a.key | 保留 |
| 28 | 同一標籤多次輸入怎麼辦？ | 實作 | action save Set | 保留 |
| 29 | 別名遮住原名怎麼辦？ | 實作 | detail alias | 保留 |
| 30 | 多久沒使用這個帳戶？ | 實作 | detail stamp | 保留 |
| 31 | 僅有快照就算登入有效嗎？ | 實作 | health / detail | 保留 |
| 32 | 官方拒絕讀取會被當作零嗎？ | 測試 | balance permission_denied | 警示明確區別無權 |
| 33 | 缺少剩餘值能否計零？ | 實作 | balance remain | 保留 |
| 34 | 秒級到期時間可識別嗎？ | 測試 | expires | 保留 |
| 35 | 毫秒時間戳是否適用？ | 測試 | expires | 保留 |
| 36 | 一般日期字串呢？ | 測試 | expires | 保留 |
| 37 | 臨期積分是哪一包？ | 實作 | detail packages | 保留 |
| 38 | 多個分包先看誰？ | 實作 | detail sort | 保留 |
| 39 | 警示只用顏色夠嗎？ | 測試 | health / CSS .bad | 小螢幕保留狀態 |
| 40 | 狀態太長會不會擠壓按鈕？ | 實作 | CSS .entry | 小螢幕另起一行 |
| 41 | 切到誰能否確認？ | 實作 | confirmSwitch | 保留 |
| 42 | 能識別要切的企業形態嗎？ | 實作 | accountLine form | 保留 |
| 43 | 來源會話有多少？ | 實作 | counts.visible | 保留 |
| 44 | 目標原本有會話嗎？ | 實作 | counts.visible | 保留 |
| 45 | 目標非空有何風險？ | 實作 | counts.total | 保留 |
| 46 | 同一身份跨形態需要搬移嗎？ | 測試 | follow / switchTo | 提交時再次比對 UID |
| 47 | 能及時發現客戶端沒開嗎？ | 實作 | preview running | 保留 |
| 48 | 等待時可否知道進度？ | 實作 | switchTo notice | 保留 |
| 49 | 確認後來源變更了怎麼辦？ | 實作 | before / baseline | 保留 |
| 50 | 任務阻止退出會如何？ | 實作 | account_ops lib.rs 退出被取消 | 保留 |
| 51 | 大量備份如何找帳戶？ | 實作 | drawBackups keys | 保留 |
| 52 | 只想看含登入態的版本？ | 測試 | onlyAuth | 保留 |
| 53 | 能估算每份佔用嗎？ | 測試 | drawBackups bytes | 小檔依單位顯示 |
| 54 | 時間能直接看懂嗎？ | 實作 | stamp(+x.ts) | 保留 |
| 55 | 篩選後找不到備份怎麼辦？ | 實作 | drawBackups matches | 保留 |
| 56 | 回收站要捲很久嗎？ | 測試 | backupTrash | 保留 |
| 57 | 還原前能確認對象嗎？ | 實作 | restore showConfirm | 保留 |
| 58 | 匯出密碼打錯會怎樣？ | 測試 | center repeatPass | 保留 |
| 59 | 沒選匯入檔能否明確提醒？ | 測試 | center importNow | 保留 |
| 60 | 匯出會覆蓋舊檔嗎？ | 實作 | main.rs save_export create_new | 保留 |
| 61 | 用量只有總數有用嗎？ | 實作 | renderPanel totalTokens | 保留 |
| 62 | 哪天用量最大？ | 實作 | peak | 保留 |
| 63 | 如何辨識零用量？ | 實作 | totalTokens | 保留 |
| 64 | 長條圖只能滑鼠讀嗎？ | 實作 | CSS chart focus | 保留 |
| 65 | 圖表可讀原始資料嗎？ | 實作 | 每日明细 | 保留 |
| 66 | 日前選的範圍能保留嗎？ | 實作 | prefs.days | 保留 |
| 67 | 對話可以依消耗排序嗎？ | 實作 | center sessionOrder | 保留 |
| 68 | 能依模型篩對話嗎？ | 實作 | center sessionModel | 保留 |
| 69 | 搜尋後有幾筆對話？ | 實作 | center sessionRows | 保留 |
| 70 | 對話搜尋落空會像壞掉嗎？ | 測試 | center resetSession | 保留 |
| 71 | 隱私模式有明確狀態嗎？ | 實作 | aria-pressed | 保留 |
| 72 | 隱私模式還會搜尋原名嗎？ | 實作 | haystack | 保留 |
| 73 | 分享畫面會露出先前結果嗎？ | 測試 | privacy notice | 保留 |
| 74 | 私密模式能匯出明文對話嗎？ | 實作 | center history | 保留 |
| 75 | 關閉視窗後密碼還留在表單嗎？ | 測試 | dismiss | 保留 |
| 76 | 按 Escape 能停止掃碼嗎？ | 測試 | stopQR cancel | 保留 |
| 77 | 通知是否擠占介面？ | 實作 | quiet | 保留 |
| 78 | 鍵盤能跳搜尋嗎？ | 實作 | keydown | 保留 |
| 79 | 星標點完鍵盤焦點會丟嗎？ | 實作 | star focus | 逐筆重繪保留焦點 |
| 80 | 目前在哪一頁能被朗讀嗎？ | 實作 | aria-current | 保留 |
| 81 | 用戶能調整列表密度嗎？ | 測試 | density | 保留 |
| 82 | 密度會留存嗎？ | 實作 | prefs.density | 保留 |
| 83 | 哪些操作會搬走對話？ | 實作 | migrate | 保留 |
| 84 | 內建模型是否即時官方清單？ | 實作 | center catalog | 保留 |
| 85 | 模型上限能輸入負值或小數嗎？ | 實作 | center isSafeInteger | 保留 |
| 86 | 模型 API 地址只檢查字首嗎？ | 實作 | center new URL | 保留 |
| 87 | 測試模型失敗能重試嗎？ | 實作 | center modelResult | 每次測試前清空舊結果 |
| 88 | 埠號錯誤能及時阻擋嗎？ | 實作 | center Number.isInteger | 保留 |
| 89 | 停止服務真的釋放連接埠嗎？ | 測試 | main.rs gateway_releases_listener_on_stop | 保留 |
| 90 | 怎麼看只失敗的操作？ | 實作 | center onlyFailed | 保留 |
| 91 | 載入中是否誤以為沒有帳戶？ | 實作 | initialized | 保留 |
| 92 | 無法讀取本機清單怎麼辦？ | 實作 | reload catch | 保留 |
| 93 | 分頁回應慢會覆蓋新頁嗎？ | 實作 | render revision | 每次 render 使舊回應失效 |
| 94 | 關鍵操作能連按兩次嗎？ | 實作 | busy / doIt | 網路查詢不鎖導覽，後端序列化刷新 |
| 95 | 能知道本機版本嗎？ | 實作 | preferences Account Hub | 保留 |
| 96 | 原始碼與安裝版會不同版號嗎？ | 實作 | Cargo.lock / package-lock / tauri.conf | 保留 |
| 97 | 公開截圖會暴露帳戶嗎？ | 實作 | tests/workspace.mjs HUB_SHOT | 保留 |
| 98 | Windows 和 Linux 如何取得？ | 發行 | release.yml | 保留 |
| 99 | Mac 套件能否驗證？ | 發行 | codesign + hdiutil verify | 保留 |
| 100 | 下載檔怎麼核對？ | 發行 | SHA256SUMS.txt | 保留 |
