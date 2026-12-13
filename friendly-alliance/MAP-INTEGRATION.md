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

## Worker 路由追加驗證
以已稽核的 #93 Worker 本機副本為底（另行取得，不提交整份 Worker）。執行 `MAP_REVIEWED_WORKER=/absolute/path/to/audited-worker.mjs node --test public-map-worker.test.mjs`。增量產生器核對完整摘要才寫另存本，限定正式 Worker 主機根路徑的公開唯讀動作；一般網址與舊短網址不變。使用真 Worker 的請求分派、原 `dbRpc` 及合成 PostgreSQL，驗證租戶限制、405、下架立即消失、不快取。沒有正式連線、沒有部署；下一段串招募／後台寫入及實際圖片來源。

## 招募收件候選（同一資料來源）
`store-intake.candidate.sql` 在隔離環境依序接現有 schema、公開地圖 RPC；尚未接公開送件端點。僅 Worker 服務角色可執行 `friendly_submit_store_application`；正式路由須先驗證防濫用、限速及送件來源。輸入為服務端解析的租戶、每次送件 UUID、申請 JSON；合作類型用既有代碼，店家自有寄賣表單可暫不填，若填一律未核對。對外只回傳接受，不透露是否已存在該店。前端網路重試沿用同一 UUID；相同內容只收一次。新的同名同地址申請亦不覆寫既有店家，後續異動交給總管流程。聯絡與洽談條件留內部；上架還須定位、同意與獨立審核。

`node --test store-intake-pg.test.mjs public-map-pg.test.mjs public-map-api.test.mjs public-map.test.mjs`：23 項通過。合成資料驗證重送、拒絕未授權呼叫、異動失敗整筆回滾、核准前不上地圖、公開仍不露私人欄位／未核對連結。本次測試中的狀態變更是合成資料直接操作，不是總管畫面驗收。下一步：串 Owner 管理後台與手動新增／匯入，再接招募 UI；正式 SQL、部署及回歸仍待另行確認。

## 管理審核 → 地圖（隔離候選）
在收件 SQL 後加裝 `store-review.candidate.sql`。`store-review-api.mjs` 接既有 Worker 的即時授權結果，只允許該租戶全域 `organizer_owner` 或既有已驗證的平台總管；預設拒絕其他角色，正式接線前須確認既有 staff ID 型別，勿轉用 email 或前端自填身分。店家審核與活動場次權限分離。版本不符會要求重新讀取；店家公開須有同意與定位。外部網址核對是獨立操作，只能核對當下同一個連結。狀態、版本與內部審核紀錄在同一交易保存，不自動寄信或貼社團。

執行 `node --test store-review-pg.test.mjs store-intake-pg.test.mjs public-map-pg.test.mjs public-map-api.test.mjs public-map.test.mjs`：27 項通過。以合成總管身分和本機資料庫測過：待審 → 洽談 → 核准地圖顯示 → 暫停隱藏 → 恢復顯示、舊版儲存衝突、跨租戶及其他角色拒絕、未核對表單不出現在地圖。這不是正式登入或 UI 驗收。下一步接後台待審列表、手動新增和名單匯入；正式環境不變。

## 手動新增及名單寫入（隔離候選）
依序套用收件、審核、`store-admin-intake.candidate.sql`。手動新增與批次名單使用同一收件核心、既有待審狀態與總管授權。結構化資料每批最多 100 筆，依順序回報本次新增／已處理／已有店家／需修正；既有店家不被覆蓋，意外錯誤整批回滾。名單與手動新增預設不公開；總管要記錄同意依據，再獨立核准。撤回時立即停止顯示。申請者原有收件回覆維持不透露已存在的店家。

隔離測試 `node --test store-admin-intake-pg.test.mjs store-review-pg.test.mjs store-intake-pg.test.mjs public-map-pg.test.mjs public-map-api.test.mjs public-map.test.mjs`：32 項通過。這次只驗證結構化名單寫入與權限，尚未接 CSV／Excel 讀檔、後台待審列表及畫面，未部署。

## 待審名單與店家詳情（隔離候選）
`store-admin-read.candidate.sql` 提供四狀態店家清單與點選後的個別詳情，沿用同一套店家／審核資料。列表使用分頁並只回傳基本資訊，不取聯絡及費用；只有具同租戶總管權限、明確選取店家才讀取個別聯絡、合作條款及最近 20 筆審核。UI 接線時使用同一候選授權及 `Cache-Control: no-store`，不要改用公開地圖的端點取內部資料。

隔離回歸 `node --test store-admin-read-pg.test.mjs store-admin-intake-pg.test.mjs store-review-pg.test.mjs store-intake-pg.test.mjs public-map-pg.test.mjs public-map-api.test.mjs public-map.test.mjs social*.test.mjs`：62 項通過，包括同分支社群來源的 PostgreSQL 整合；未寄信或發布社群，不代表正式 UI 或上線驗收。

## 手機總管畫面與 CSV 預覽（隔離候選）
`admin/` 使用現有總管授權模組與共用資料，不另設登入。CSV 在裝置上解讀，預覽列出可匯入及需修正項目，使用者確認後才送合格資料；匯入不默認同意，不改既有資料。當前支援 UTF-8 CSV（含 Excel 另存），原生 XLSX 尚未接。HTML 候選由宿主注入正式授權 transport；未整合到正式後台。行為驗證使用同一候選 SQL 與實際地圖畫面。

`npm run build:map-assets && node --test store-admin-mobile.test.mjs admin/store-import-preview.test.mjs`：5 項通過。390 px 實測預覽不送出、確認→待審→個別詳情→記錄同意與定位→地圖上架→暫停即消失；聯絡電話不在前台，無橫向溢出。合成登入及本機 PostgreSQL，不是線上的店家或正式授權。

## 手動新增與店家自有表單（手機隔離驗收）
總管可單筆新增待審店家，電話與店家自有寄賣表單可選填。寄賣表單先在後台核對網址，再由總管確認並記錄；未核對不露在地圖，錄入店家也不代表上架。390 px 瀏覽器加測單筆新增、確認前不寫核對、核對後公開店家自有連結；原 CSV 與上下架流程仍通過。本輪仍未接原生 XLSX 及正式站。

## 原生 Excel 預覽（隔離候選）
後台可上傳 .xlsx，裝置只讀第一張工作表的文字資料，用隔離瀏覽器 Worker 處理；檔案不外傳，預覽並不自動寫入。確認才把合格列送到原批次收件。每批最多 100 筆、60 欄，.xlsx 最多 1 MB；Excel 電話請設成文字以免遺失開頭 0。錯誤格式不允許匯入，可另存 UTF-8 CSV。使用開發端鎖定依賴重建資產，勿把產出的 vendor 或 node_modules 提交。正式部署時允許同來源 Worker，毋須放開 blob 或外部 Worker。

`npm ci && npm run test:admin`：5 項通過，包括 390 px 瀏覽器實讀合成 .xlsx、數值電話提示、壞檔關閉提交、裝置預覽時零匯入請求、確認後同一後台可讀正確電話；原 CSV、手動新增、審核與公開地圖回歸通過。未接正式 Worker、未部署。

## 總管 Worker 入口（隔離候選）
`build-owner-worker.mjs` 使用已稽核 Worker 摘要與同一地圖產生器，在最外層只接 `/friendly-alliance/admin?tenant=tuibile`，限定 `https://2b-love.com` 來源與 JSON POST、不快取，不動其他入口。聯盟沿用既有 2BL 簽名登入與即時資料庫角色，不用前端角色或另建帳號；只放行本租戶全域店家總管。舊的公開場次分享不變。

`MAP_REVIEWED_WORKER=/path/to/reviewed-worker.mjs node --test store-owner-worker.test.mjs public-map-worker.test.mjs` 兩項通過：真 Worker 路由與原有簽名／即時檢查，合成 owner 完成新增、讀回、同意、上架、地圖讀回；撤權及非全域權限被拒。測試未使用正式帳號；部署前必須核對 2BL 正式 staff ID 是否符合既有 UUID 資料契約。後台 UI 仍未掛正式入口；未部署。

### 公開招募 Worker 候選
`build-application-worker.mjs` 沿用已審查 Worker、原地圖與總管路由，新增 `GET /friendly-shops/apply-config?tenant=tuibile`、`POST /friendly-shops/apply?tenant=tuibile`。瀏覽器由 `https://2b-love.com` 存取並送 `request_id`、`turnstile_token`、`application`。只有開關、站點金鑰、伺服器密鑰及限速繫結都齊備才回報就緒；同時核對伺服器驗證回傳的網域和表單動作。限速採 Cloudflare Worker 區域近似計數，不宣稱全域硬限額；實際繫結建議 60 秒窗口，由正式環境管理者配置。正式發佈前還要接公開 UI、驗證站點及正式資料庫遷移；先不要開啟開關，也不要把概念表單發出去。店家重送以相同 UUID 與資料去重，確認回覆只表示已收件，不代表上架。

`MAP_REVIEWED_WORKER=/path/to/reviewed-worker.mjs node --test store-application-worker.test.mjs store-owner-worker.test.mjs public-map-worker.test.mjs`：用隔離資料庫涵蓋收件→總管看到待審→核准後公開；防濫用供應商為測試替身，不代表正式金鑰或授權已確認。官方參考：[Turnstile 伺服器核驗](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/)；[Worker 限速繫結](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/)。

### 手機公開招募表單候選
將 `site/apply.html`、`apply.css`、`apply.js` 與地圖放同一路徑 /alliance/；兩處都讀含租戶的 apply-config，非就緒不在地圖顯示入口。表單不要求會員登入，店家自有寄賣表單可選填。意外失去送達回應時保留同頁資料；未改內容用同一 UUID 重送，不寫進瀏覽器儲存。正式上線須一併檢查防濫用設定、申請告知內容及真正的行動裝置驗證；不能只上傳前端或只把開關打開。客戶端參考 [Turnstile 元件載入](https://developers.cloudflare.com/turnstile/get-started/client-side-rendering/)。

### 原後台入口候選
`build-admin-host.mjs` 只接受已比對公開線上與 GitHub 的原版 admin.html（b73251db…），輸出隔離候選，不覆蓋主站。沿用現有登入與系統設定中「友善店家聯盟」入口，以同頁對話窗顯示既有 admin 模組，無新登入、無新角色或放寬授權。只有租戶 `tuibile` 的全場域 `organizer_owner` 或既有平台總管可見；伺服器每次查最新授權並在拒絕後清除畫面。正式須將 admin 模組及 Excel Worker 一起放在 /alliance/admin/，且在部署前核對正式帳號角色、staff ID 型態與正式資料權限，再重跑一次。不要把開發版頁面當成已開放。

### 公開照片讀取候選（先不上傳）
`public-photo.candidate.sql` 僅開放服務角色讀取單張已獲授權照片的受限索引；資料表及檔案桶保持私密。`build-photo-worker.mjs` 只在 `FRIENDLY_PHOTOS_ENABLED=true` 時投影照片，公開網址只含照片 UUID，不是 Storage 位置、來源檔名、金鑰或簽名下載連結。核對整個店家公開、啟用、有定位和單張同意，且固定鍵為 `tuibile/<store_uuid>/<photo_uuid>.webp`；下載有大小限制、拒絕非 WebP，取回後重查授權。撤回或暫停後，舊網址的新請求不會拿到照片；已下載的副本不可能遠端收回。不混用舊匯入或外部圖址。
 
接續須先完成私密專用桶設定、不可覆寫的重新編碼上傳、管理員同意紀錄及欄位、實地驗收後再開功能。已驗證真實隔離 DB 與 Worker；Storage 讀取是合成供應商，尚未確認正式權限。[Supabase 私密儲存讀取說明](https://supabase.com/docs/guides/storage/serving/downloads)

### 沿用平台管理員現有權限
正式後台已用於一般場次管理的「超級管理員」是 `platform_super_admin`，不是 tenant `organizer_owner`。候選入口尊重兩種原本存在的權限：全範圍公司總管、或既有 2BL 即時核對為平台超級管理員（須具 `canPlatform`），且限 `tuibile`；不新增帳號、不修改員工角色。兩者皆須通過相同服務端簽章及 UUID 查核，取消原平台資格即不能讀寫。本輪只用合成資料測試，未開放正式入口。
