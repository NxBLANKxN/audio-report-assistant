# 10 轉錄紀錄流程與新版介面

日期：2026-11-02。這是本輪實作的目前狀態，先前階段請見 [09](09-implementation.md)。

後續已新增同名覆蓋／編號與時間秒數顯示，最新規則及驗證結果見 [11 同名儲存與時間](11-save-names-time.md)。本頁保留紀錄流程與 schema 2 升級說明。

## 實際操作順序

1. **建立紀錄**：輸入課程、會議或訪談名稱，建立個人的紀錄。
2. **音訊來源**：錄音與音檔上傳尚未接入；可明確選擇「使用手動逐字稿繼續」。不會建立假音訊。
3. **確認逐字稿**：貼上／輸入已有文字並儲存草稿，確認後繼續。沒有文字時必須明確勾選略過，才可走空白範本流程；不會假造轉錄、時間戳記或講者。
4. **選擇範本**：使用個人範本建立一份關聯報告；沒有範本時可前往建立，再回紀錄清單接續原紀錄。
5. **編輯報告**：手動編輯、儲存；可選擇請求 AI，但服務未設定時只回報設定缺失、保留原稿。
6. **匯出報告**：檢查已儲存的 Markdown，下載 .md。送出下載不等於已確認檔案保存到使用者裝置。

每筆紀錄保存目前步驟、來源、逐字稿草稿、確認狀態及 revision，重新登入後仍可接續。清單可依名稱搜尋，並顯示更新時間與進度。步驟切換、儲存及建立報告使用後端驗證，不只隱藏前端按鈕。

「進入匯出步驟」的統計不是「已完成下載」的數量。表單尚未提供自動草稿儲存；必須按儲存／確認。切換頁面、資源或登出時會對未儲存內容顯示確認對話框；關閉視窗使用瀏覽器原生提示。

建立報告時只帶入範本結構及預填正文，不會把逐字稿自動變成報告。修改逐字稿也不會自動覆寫既有報告。

## 介面與模組

- 首頁為「轉錄紀錄」；「報告範本」管理可重用結構；「所有報告」保留既有獨立報告與關聯報告的存取。
- 使用官方已安裝的 Input、Textarea、Label、Button、Card、Alert、AlertDialog、Badge、NativeSelect、Checkbox、Table、Skeleton、Separator、Avatar。
- 版面、間距、斷點與狀態樣式改以 Tailwind 工具類別處理；移除 `App.css`。`index.css` 保留官方主題及必要色彩變數，主色為綠色。
- 紀錄流程、報告編輯與匯出分開，紀錄畫面與報告總覽共用報告元件，不重複實作儲存／下載邏輯。
- 元件來自使用者執行的官方 CLI；本輪未安裝任何套件或模型。

## 資料與接口

schema 版本 **2**：新增 `transcription_records`，reports 新增可空的 `record_id` 與唯一索引。每筆紀錄最多一份目前報告；舊報告保持 `record_id = NULL`，不自動轉成紀錄、不重寫正文或版本。

此處的「紀錄」不是音訊檔案表，沒有聲稱已實作未來的 `recordings`、時間區段、講者表或模型 jobs。

tRPC 新增 `records.list/get/create/chooseManual/saveTranscript/setStep/createReport`。查詢及每次操作驗證登入者與所有權；修改驗證 revision。紀錄及報告連結在同一交易中建立，拒絕重複報告與跨帳號範本。

刪除關聯報告後保留紀錄與逐字稿，資料庫在同一交易中將進度存回第 4 步、增加 revision，並回傳更新後的紀錄供清單與詳情同步。若逐字稿有未確認草稿，第四步會要求先確認文字，不擅自把草稿標為已確認；確認後可重新選範本建立報告。

### 紀錄編輯與刪除

- 清單與詳情的鉛筆按鈕可修改紀錄名稱；不會改寫逐字稿、進度、報告標題或正文。
- 垃圾桶按鈕會先顯示永久刪除確認，說明逐字稿與進度將一併刪除。
- 刪除紀錄時解除 reports.record_id 關聯，保留報告及範本；報告仍可在「所有報告」找到。報告 revision 隨關聯變更增加，避免舊編輯覆蓋。
- 新增 `records.update/delete`，既有 `reports.delete` 回傳更新後紀錄。操作驗證本人及 revision，使用交易避免刪除一半或版本衝突時誤解除關聯。
- 編輯對話框保留錯誤時的輸入，取消有變更的名稱會要求確認。
- 本輪不新增 migration、不安裝套件、不對使用者現有資料執行刪除。仍使用 schema 2。

## 舊資料庫升級：由使用者明確執行

**本輪沒有對使用者原有資料庫執行 migration。** 舊 schema 版本 1 的 API 啟動會拒絕自動升級，提示執行明確的 migration 指令。全新空白資料庫首次啟動才會直接建立版本 2。

請先在前後端終端按 Ctrl+C，停止服務與其他可能寫入同一資料庫的程式，再評估並自行執行下列指令：

```powershell
# 請在專案根目錄執行
bun run db:migrate
```

指令會讀取既有 `.env`／環境設定的 DATABASE_PATH；預設為 `data/assistant.sqlite`。對需要升級的既有資料庫，先用 SQLite serialize 產生包含已提交 WAL 內容的一致性備份，再執行交易式 schema 升級。

備份放在資料庫所在目錄的 `backups/`，使用唯一檔名，執行時印出實際路徑。備份失敗就停止，不繼續 migration；版本已是 2 時不再變更。備份含私人資料，請與原資料庫一樣保護。

完成後，從專案根目錄的兩個終端分別啟動：

```powershell
bun run dev:api
```

```powershell
bun run dev:web
```

使用 `http://localhost:5173`。若 migration 失敗，停止操作並保留原資料庫、備份與錯誤訊息。要回復時先停止全部連線，保留當前資料庫與 WAL／SHM，將升級前備份搭配舊版程式還原；不要在服務運行中直接覆蓋資料庫或刪除 WAL。

## 驗證紀錄

- `bun run typecheck`：通過。
- `bun run build`：通過，2366 個模組。
- `bun run test`：**25 通過、0 失敗、187 個斷言**。
- 新增測試涵蓋：進度與手動文字保存、步驟限制、跨帳號隔離、版本衝突、唯一報告、刪除報告後接續、舊資料庫啟動防護、備份、WAL 內容、舊資料保留及重複 migration。
- 紀錄編輯／刪除測試另涵蓋：名稱修剪、空名稱拒絕、報告與文字不被改寫、刪除無報告紀錄、刪除後報告保留及外鍵完整性、跨帳號／過期 revision 拒絕，以及第 4 步實際持久化與未確認草稿保存。
- 測試使用記憶體 SQLite 與 `test-results/migration-*` 隔離目錄，不使用正式個人資料庫。
- 本輪未執行新版瀏覽器互動與手機畫面驗收。前一階段工具對 localhost 的連線曾逾時，不能以建置成功代替 UI 驗證。

本機驗收建議：舊資料仍存在 → 新增紀錄 → 手動來源 → 貼文字／明確略過 → 選範本 → 編輯報告 → 儲存並前往匯出 → 下載 → 重新登入接續同筆紀錄。另確認取消離開會保留輸入、刪除對話框不會誤送出表單、手機版清單與步驟可操作。

## 檔案異動清單

| 狀態 | 路徑 | 主要責任 |
| --- | --- | --- |
| 新增 | apps/api/src/db/migrations/002_transcription_records.sql | 紀錄資料表及報告關聯 |
| 修改 | apps/api/src/db/database.ts | 按版本套用 migration 與舊庫啟動防護 |
| 新增 | apps/api/src/db/migrate.ts | 明確升級指令及一致性備份 |
| 新增 | apps/api/src/config.ts | 共用設定讀取 |
| 修改 | apps/api/src/server.ts | 使用設定與拒絕自動升級舊庫 |
| 新增 | apps/api/src/modules/records/service.ts | 紀錄、進度與手動文字保存 |
| 修改 | apps/api/src/modules/reports/service.ts | 交易式關聯報告建立 |
| 修改 | apps/api/src/services.ts | 組合紀錄服務 |
| 修改 | apps/api/src/router.ts | 紀錄接口與關聯逐字稿讀取 |
| 修改 | apps/api/tests/integration.test.ts | 流程及權限回歸測試 |
| 新增 | apps/api/tests/migration.test.ts | 升級與備份驗證 |
| 修改 | package.json | db:migrate 指令 |
| 修改 | apps/web/src/App.tsx | 主導覽與非同步離開確認 |
| 刪除 | apps/web/src/App.css | 版面改由 Tailwind 處理 |
| 修改 | apps/web/src/components/form-field.tsx | 使用官方表單與提示元件 |
| 新增 | apps/web/src/hooks/use-confirmation.tsx | shadcn 確認對話框 |
| 新增 | apps/web/src/features/records/records-page.tsx | 紀錄清單、搜尋與建立 |
| 新增 | apps/web/src/features/records/record-detail.tsx | 分步操作與進度接續 |
| 新增 | apps/web/src/features/records/record-actions.tsx | 紀錄名稱編輯、刪除確認與快取同步 |
| 新增 | apps/web/src/features/records/workflow-steps.ts | 步驟名稱 |
| 新增 | apps/web/src/features/reports/report-editor.tsx | 共用報告編輯與儲存 |
| 新增 | apps/web/src/features/reports/report-export.tsx | 已儲存報告檢視及下載 |
| 修改 | apps/web/src/features/reports/reports-page.tsx | 保留全部舊／新報告入口 |
| 修改 | apps/web/src/features/templates/templates-page.tsx | shadcn 範本版面 |
| 修改 | apps/web/src/features/auth/auth-page.tsx | shadcn 登入版面 |
| 修改 | apps/web/src/index.css、apps/web/index.html | 主題色與系統名稱 |
| 修改／新增 | README.md、docs/01-requirements.md、docs/03-architecture-api.md、docs/04-data-design.md、docs/09-implementation.md、docs/10-record-workflow.md | 狀態、流程、升級與驗證紀錄 |
