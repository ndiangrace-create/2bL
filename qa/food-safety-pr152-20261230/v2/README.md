# 2026-12-30 18:43 食安上傳隔離驗收
- PR152 index 原 blob ab1b11267558c1582177becd2a99b4078e685d7b，v2 overlay 輸出 f1c177ef4f1bc9ec0bbdd7f18f229ed7f92039df。沿用同版 admin 候選。
- test-front.cjs 390/1280 兩尺寸通過；test-guest.cjs 390/1280 兩尺寸通過：未上傳必填證明會先阻止進入登入；使用合成會員完整走實際訪客→Email/手機登入→原表單；PDF 檔名、每個 bytes 均保留；未寫入 localStorage；非餐飲選否清除檔案，沒有提交報名。
- 本輪 Worker 兼容性原始碼來源是 12/14 本地已留存的相容候選，SHA256 14bfae2cecb7695cc657e1eb0f64b8bc051372abf7847d7e7b77a6b6c7a75f90，並非現行正式 Worker。套用 v2 worker overlay anchors 完整、node --check 成功。另加 export 僅為隔離測試。test-worker-offline.mjs 實際執行候選 Worker helper、POST 路由與實際 JWT 驗證；DB/Storage 是記憶體合成 fixture，不是真實 PostgreSQL 或 Storage。通過餐飲分類、外場/外租戶隔離、仿造附件欄移除、格式/大小、確定拒絕的補償、未知 commit 不刪、DB 無法查核不刪、碰撞不刪先前物件、主管與場次審核員可取，現場/財務/外場次拒絕。簽署 URL TTL 60 秒。
- 修正先前補償在上傳失敗時可能清理同路徑既有物件：只有本次成功上傳的物件才可在確認未建立報名後清理。未知上傳/commit 保留私有物件，後續由獨立安全清理流程處理。
- 仍未驗證正式 Worker/資料庫 schema、private bucket policy、正式接收與審核開檔。因此不得宣稱食安上傳已上線，正式部署須另行確認。舊資料、價格、金流全不動。
- 四場公開說明已透過場次設定儲存且實際刷新前台驗證（均含禁止火源、靜音汽油機事前申請及核准、地墊、滅火器，未完成補充規範前仍依共用合約禁止燃油式發電機）。共用合約 261212 本文與版本未動；三個模板已有內容，需獨立合約槽或可版本化補充規範保存，勿覆蓋舊約。豐樂其他場次未改。