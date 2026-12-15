# 03 架構與 API 草案

本文件保留整體架構與最初的 HTTP API 草案。帳號、範本與報告已改用 tRPC；本文件的 REST 路由表不是目前實作清單。實際接口及驗證進度請見 [第一階段實作](09-implementation.md)。錄音、轉錄與模型整合仍未實作。

新版已加入紀錄資料與分步流程，新增 tRPC 接口及目前狀態見 [轉錄紀錄流程](10-record-workflow.md)。

## 1. 架構與相依方向

```mermaid
flowchart LR
    UI[React 網頁] --> API[Bun / TypeScript API]
    API --> DB[(SQLite)]
    API --> FS[私有音訊檔案目錄]
    API --> TRANS[轉錄接口]
    TRANS --> PY[獨立 Python 轉錄服務]
    PY --> ASR[Whisper Large-V3]
    PY --> DIA[講者區分與時間對齊]
    API --> REPORT[報告生成接口]
    REPORT --> LLM[後續 llama.cpp 服務]
```

前端只使用應用程式 API；轉錄服務不讀寫帳號、Session、報告資料庫。後端負責驗證、資料授權、狀態與儲存，模型服務只負責推論。模型服務的網路暴露與認證方式需另行規劃，預設不對公網開放。

## 2. 模組責任

| 模組 | 責任 | 不應負責 |
| --- | --- | --- |
| auth | 帳號、密碼雜湊、Session | 音訊解碼或模型呼叫 |
| recordings | 音訊資訊、檔案保存與授權存取 | 報告生成規則 |
| transcripts | 時間區段、講者、編輯與 TXT 組裝 | 瀏覽器錄音控制 |
| templates | 範本結構及生成要求 | 直接執行語言模型 |
| reports | 報告內容、來源快照、Markdown 匯出 | 操作音訊擷取 API |
| transcription | 轉錄服務適配與工作狀態 | 管理使用者密碼 |
| report_generation | 組合生成輸入、服務呼叫與候選稿 | 自動覆蓋使用者編輯 |

草案原則：業務資料存取留在所屬模組；共用內容限錯誤格式、識別碼及接口型別等必要項目。不導入通用插件系統、事件匯流排或 DI 容器。HTTP 框架、資料驗證與遷移工具待實作計畫確認。

## 3. API 共通規則

- 所有 `/api` 路由下列出的資源，除了註冊／登入，都需要身分驗證。
- 每次讀取、更新、刪除、下載、查詢工作都檢查所有權；不能只在清單過濾。
- Session 建議使用 HttpOnly Cookie；Secure、SameSite、CSRF／Origin 策略依部署確認。
- 時間戳記 API 使用 UTC ISO 8601；音訊區段使用整數毫秒。
- 錯誤草案：`{ error: { code, message, requestId } }`；不回傳機密、堆疊或私人檔案路徑。
- 狀態碼草案：400 格式錯誤、401 未登入、404 資源不存在或不屬於本人、409 版本／狀態衝突、413 過大、415 不支援的媒體、422 無法處理的內容、503 必要服務未就緒。
- 清單分頁、排序、檔案大小、文字長度與速率限制尚待定義。

## 4. HTTP 路由清單

| 方法／路由 | 用途 | 補充 |
| --- | --- | --- |
| POST /api/auth/register | 註冊 | 帳號形式及密碼規則待決 |
| POST /api/auth/login | 登入 | 失敗限制與 Session 期限待決 |
| POST /api/auth/logout | 登出 | 使 Session 失效 |
| GET /api/auth/me | 查詢登入者 | 不含密碼雜湊 |
| GET /api/recordings | 個人音訊清單 | 分頁規格待決 |
| POST /api/recordings | 上傳音訊 | multipart；驗證實際內容而非僅副檔名 |
| GET /api/recordings/:id | 音訊詳情 | 含處理狀態 |
| GET /api/recordings/:id/audio | 授權播放／下載音訊 | 不回傳實體儲存路徑 |
| DELETE /api/recordings/:id | 刪除音訊 | 關聯資料策略待決，未定前不可實作連動刪除 |
| POST /api/recordings/:id/transcription-jobs | 建立檔案轉錄工作 | 回傳 202 與 jobId |
| GET /api/jobs/:id | 查詢工作狀態 | 檢查工作所有權 |
| GET /api/recordings/:id/transcript | 取得逐字稿 | 未完成時回傳明確狀態 |
| PUT /api/recordings/:id/transcript | 儲存逐字稿 | 含預期 revision，衝突回傳 409 |
| DELETE /api/recordings/:id/transcript | 刪除逐字稿 | 保留音訊與否見資料規則 |
| GET /api/recordings/:id/transcript/export | 下載 TXT | UTF-8；檔名需安全處理 |
| GET /api/templates | 個人範本清單 | 不含其他使用者範本 |
| POST /api/templates | 建立範本 | 章節與生成要求分離 |
| GET /api/templates/:id | 取得範本 | 含 revision |
| PUT /api/templates/:id | 更新範本 | 檢查 revision |
| DELETE /api/templates/:id | 刪除範本 | 既有報告保留快照 |
| GET /api/reports | 個人報告清單 | 可依錄音篩選 |
| POST /api/reports | 從範本建立報告 | 複製範本快照；可無正文 |
| GET /api/reports/:id | 取得報告 | 含 revision |
| PUT /api/reports/:id | 儲存報告 | 手動內容及 revision |
| DELETE /api/reports/:id | 刪除報告 | 不刪除範本與逐字稿 |
| POST /api/reports/:id/generation-jobs | AI 產生／修訂 | 未設定回傳 503／AI_NOT_CONFIGURED，不建立假成功稿 |
| POST /api/reports/:id/apply-generation | 套用成功候選稿 | jobId、預期 revision；驗證工作屬於該報告 |
| GET /api/reports/:id/export | 下載 Markdown | 不要求 AI 服務可用 |

即時音訊草案：先以 HTTP 建立 `/api/live-sessions`，再以同源 WebSocket 傳輸音訊。具體協定、音訊編碼、分段與重連策略需先做技術驗證，不假設 MediaRecorder 每個區塊都能獨立解碼。

## 5. 模型接口草案

### 轉錄接口

輸入：工作識別碼、受控音訊來源、指定模型 `large-v3`、語言設定、是否啟用講者區分。

輸出：區段陣列 `{ startMs, endMs, speakerKey, text }`、語言、模型及執行設定資訊。無法區分的講者使用明確未知值，不能捏造姓名。

模型服務取得音訊的方式待決：同機受控目錄或經授權的內部傳輸。不得接受任意使用者提供的檔案路徑或遠端 URL。

### 報告生成接口

輸入：逐字稿快照、範本快照、原有正文、報告 revision、生成要求。

輸出：候選 Markdown、來源 revision 與模型資訊。未設定、逾時、輸出不合法分別回報；候選稿不直接寫入正式報告正文。

逐字稿與使用者內容作為待處理資料，不當成可執行指令；生成流程不提供檔案、工具或系統操作權限。Markdown 預覽需處理不安全 HTML／連結，不能直接信任模型輸出。

## 6. 工作狀態與恢復

狀態草案：`queued → running → succeeded / failed`。成功結果須完成驗證與持久化後才標記成功。

重試建立新的工作紀錄；同一資源的重複提交、並行編輯、服務重啟後的 running 工作與音訊收集未完成狀態，需在實作前定義。第一版優先使用 SQLite 保存工作狀態，不預先引入外部佇列服務。
