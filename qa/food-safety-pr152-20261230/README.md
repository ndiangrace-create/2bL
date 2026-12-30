# 2026-12-30 18:00｜四檔食安證明前台重整驗收（隔離）
- 正式公開四個豐樂市集均可選餐車，實測只有陳列照欄，尚無獨立食品安全證明；未填資料、未送出。維持原收件流程。
- 以 PR152 原始前台 Git blob `ab1b11267558c1582177becd2a99b4078e685d7b`、後台 `e89e5f40a673c6e09b522987969c29d68d148e16` 套用原 `scripts/fengle-food-safety-overlay.mjs` 的前／後台 patch 函式，精確 anchors 全數匹配。這是候選，不是部署。
- `test-front.cjs` 使用手機 390px / 桌機 1280px 實際 Chromium，所有網路均使用合成 fixture 阻斷至外部。四檔餐車與餐飲條件顯示必填、非餐飲選否隱藏且清除選檔、兼賣者選是出現欄位、合成 PDF 通過、其他場次不顯示。不送出任何報名。兩種尺寸皆 exit 0，無 browser error。
- 重現：把 PR152 的 index.html 及同版 admin.html 取至隔離目錄，執行 `node scripts/fengle-food-safety-overlay.mjs front <index> <candidate/index.html>` 與 `admin <admin> <candidate/admin.html>`，將本測試置於 candidate，使用本地 Playwright / Chromium（檔頭依執行環境指定套件路徑），`node test-front.cjs`。
- 尚未核對現行 Worker overlay、private storage bucket／權限、登入後檔案是否保留、實際隔離 submit→storage→admin 審核端到端。上述測試不代表正式收件已支援上傳。正式部署須專項確認及版本回復點。原費用／相簿、其他表單或已收報名一律不動。
