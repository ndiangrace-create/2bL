# 2BL 友善店家聯盟｜公開地圖候選

沿用相同的 `friendly_alliance` schema、`friendly_map_page` 和 `public-map-api.mjs`。以正式 Worker 介面 `tenant=tuibile&action=getFriendlyMap` 為預定入口；此次新增的是手機介面，不建立另一個店家資料源，不宣告已接正式路由，也不掛上正式首頁。

## 隔離測試
```sh
cd friendly-alliance
npm ci
npx playwright install chromium
npm run test:map
```
18 項通過：含真實 Leaflet 390 px、可點選導航與已核對外部申請、澎湖篩選、列表與地圖切換、店家獨立連結、搜尋無結果、無手機橫向溢出；瀏覽器請求接共同 Worker adapter，資料查詢在 PGlite。模擬圖磚與合成店家不等於正式驗收。

## 共同接線
- 先把公開 `getFriendlyMap` 掛入既有 Worker，只接已核定的租戶與 GET 請求；保持送件、既有活動與報名路徑不變。
- 與原 V2 招募／手動新增／匯入對齊：寫相同 schema，公開地圖只讀核准資料。店家自備外部申請網址非總表匯入必填，須由總管實際核對使用者可送出，獨立紀錄核對網址與時間，不能接受送件者自己標已核對。
- 正式 SQL 及環境存取、照片撤授權、實際圖磚來源、表單防濫用、部署與正式回歸驗收仍待完成。
