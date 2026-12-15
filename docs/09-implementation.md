# 09 第一階段實作與操作

此文件保留第一階段紀錄。新版資料庫版本、介面與操作以 [10 轉錄紀錄流程](10-record-workflow.md) 為準；既有版本 1 資料庫不能再依本頁直接啟動，需先完成新版的明確備份與升級步驟。

日期：2026-11-02。狀態：帳號、範本與手動報告程式已建立；完整型別檢查、前端建置及 12 項後端整合測試通過。API 與 Vite 皆能啟動；瀏覽器流程尚未驗收。

## 技術與目錄

- `apps/web`：由使用者執行 Vite 官方 React／TypeScript 初始化，再由 shadcn 官方 CLI 產生 Base UI／Nova 設定與 Button。功能頁面在 `src/features`，不自行仿造 shadcn 元件。
- `apps/api/src/router.ts`：tRPC 輸入驗證、登入中介層與服務調用。
- `apps/api/src/modules`：帳號、範本、報告及報告生成接口，業務邏輯不依賴 tRPC。
- `apps/api/src/db`：SQLite 開啟、版本檢查與初始 migration。
- `apps/api/tests`：使用記憶體 SQLite 的 HTTP／tRPC 整合測試，不修改個人正式資料。
- `apps/web/src/lib/api.ts`：前端唯一的後端 router 型別匯入點，只使用 `import type`。瀏覽器不執行後端服務或 SQLite。

第一階段不加入通用 DI 容器、外部佇列或框架式插件機制。

## 已建立的行為

- 使用者名稱 3–32 個英文字母、數字或底線，去除首尾空白並轉小寫；密碼 12–128 字元。
- Argon2id 雜湊、隨機 Session token，資料庫只保存 token 雜湊；Session 有效七日。
- HttpOnly／SameSite=Strict Cookie，mutation 需要精確符合 `WEB_ORIGIN`。
- 認證嘗試按直接連線 IP 限制為十分鐘 15 次；開發代理下會共用本機 IP，不適合直接沿用作公開服務的限流設定。
- 個人範本新增、排序章節、編輯與刪除。每個範本 1–30 個章節，生成要求與正文分開。
- 從範本建立報告，保存範本快照；刪除範本會清空來源外鍵，保留既有報告及快照。
- 報告手動編輯、儲存、刪除及 UTF-8 Markdown 匯出。未填正文時可匯出章節結構。
- 範本及報告使用 revision 偵測衝突；失敗時前端保留輸入，不自動覆蓋。
- 勾選報告 AI 時先儲存原稿，再呼叫生成接口；未設定回傳 503／AI_NOT_CONFIGURED，不產生假內容。
- 未儲存內容在切換頁面、切換資源、登出與關閉視窗時提供提示。重新載入前仍應自行保存重要文字，尚無自動草稿恢復。

## 實際接口

入口：`/trpc`，query 使用 GET，mutation 使用 POST。

| 模組 | Procedures |
| --- | --- |
| auth | me、register、login、logout |
| templates | list、get、create、update、delete |
| reports | list、get、create、update、delete、generate |

額外 HTTP：`GET /api/health`、`GET /api/reports/:id/export`。匯出需登入及所有權驗證。

輸入驗證及錯誤格式由 tRPC 處理，內部錯誤不回傳堆疊。前端使用同源代理；API 預設 `127.0.0.1:3000`，Vite 預設 `127.0.0.1:5173`，網址請使用 `http://localhost:5173` 以符合預設 Origin。

## 安裝與執行

安裝由使用者進行。目前下列 tRPC／查詢套件已由根目錄集中管理，workspace 可正常解析，前端已成功建置，不需重新安裝。新環境應先在根目錄執行 `bun install --frozen-lockfile`；下列是首次加入依賴時使用的指令：

```powershell
# 請在專案根目錄執行
bun add --exact @trpc/client@11.22.1 @trpc/server@11.22.1 @trpc/tanstack-react-query@11.22.1 @tanstack/react-query@5.105.1
```

根目錄保存 tRPC／查詢的固定版本，`apps/web/package.json` 保存官方產生的前端及 UI 依賴。保留根目錄的 `bun.lock`；目前不承諾僅複製 `apps/web` 即可獨立安裝。

在專案根目錄開兩個 PowerShell 終端，分別執行：

```powershell
bun run dev:api
```

```powershell
bun run dev:web
```

API 首次啟動會在專案根目錄的 `data/assistant.sqlite` 建立資料庫並執行初始 migration。資料與 `.env` 已忽略，不應提交。停止使用 Ctrl+C；不會自動刪除個人資料。

根目錄 `.env` 可選，沒有設定時使用本機預設。可參考 `.env.example`，目前不需要設定模型 Token。若更改 API_PORT，必須同步修改 Vite 代理目標。

```powershell
bun run typecheck
bun run test
bun run build
```

以上會執行檢查、記憶體資料庫測試及產生前端 dist／TypeScript 建置快取，不會安裝套件。缺少依賴時先完成安裝，不將建置失敗視為已通過。

## 驗證與限制

已執行的後端整合檢查：12 通過、0 失敗，82 個斷言；包括真實 Argon2id 驗證、Cookie、跨來源拒絕、跨帳號讀寫與下載隔離、快照、revision 衝突、空白／手動報告匯出、AI 未設定與認證限流。另以真正的 tRPC client 驗證註冊、Session、登出與可解析的來源拒絕回應。

錯誤修補：從 `http://127.0.0.1:5173` 提交 mutation，會因與預設 `WEB_ORIGIN=http://localhost:5173` 不一致被拒絕；先前 HTTP guard 回傳一般 JSON，缺少 tRPC error code，client 因此顯示「Unable to transform response from server」。現已讓 guard 對 tRPC 路徑回傳標準錯誤代碼與資料，並提示正確網址；Vite 的監聽主機改為 localhost，與預設 Origin 一致。沒有放寬來源白名單。須重新啟動前後端，使用 `http://localhost:5173`，而非 127.0.0.1 位址。

使用者安裝依賴後，`bun run typecheck`、`bun run build` 與 `bun run test` 均通過。建置轉換 2154 個模組。另修正切換相同項目時錯誤清除未儲存狀態，並在 mutation 期間阻止切換工作內容，避免尚未完成的儲存回應干擾另一份草稿。

本機啟動檢查：API 成功監聽 127.0.0.1:3000，Vite 成功監聽 127.0.0.1:5173；測試 API 使用獨立的 `test-results/browser-check.sqlite`，沒有建立或修改預設的個人資料庫。測試服務已停止。

瀏覽器工具開啟 localhost:5173 回報 ERR_CONNECTION_TIMED_OUT，另一個執行工具的 HTTP 請求也逾時；原因尚未確認，不能當成 UI 或網路流程通過。沒有為此開放防火牆、對外監聽或修改網路隔離。瀏覽器互動、手機畫面與實際下載仍待使用者從自身環境驗收。

Bun 在工具沙箱中出現建立暫存 node alias 失敗的警告，但本次型別檢查、建置與測試指令均以 0 結束；未因此修改使用者 PATH 或全域工具。

## 使用者本機驗收順序

1. 在專案根目錄的兩個終端分別啟動 API 與網頁，開啟 `http://localhost:5173`。
2. 建立測試帳號，確認可登入及登出。
3. 在「報告範本」新增名稱與章節，填入正文預填內容及生成要求後儲存。
4. 在「我的報告」選擇範本建立報告，確認只帶入章節與正文，不帶入生成要求。
5. 編輯並儲存報告，再重新選取確認資料；使用「儲存並匯出」檢查 Markdown。
6. 勾選 AI，確認原文先儲存並顯示服務未設定，而沒有假生成結果。
7. 更改正文後切換頁面，確認未儲存提示及取消離開的行為。
8. 另建一份沒有正文預填內容的範本，建立報告後直接匯出，確認保留標題及章節。

刪除功能僅在確認資料可丟棄時自行驗收；它會永久刪除對應個人資料。上述為待執行步驟，不是已完成的 UI 測試紀錄。

錄音、TXT 逐字稿、Whisper、講者區分、真正 AI 生成與候選稿套用尚未實作。錄音頁只清楚說明進度，不提供假錄音或假轉錄。

目前只綁定本機，尚未部署或開放區域網路；iOS 連線、HTTPS、公開部署、忘記密碼、備份還原、分頁與容量配額另行規劃。應用程式啟動／記憶體測試通過不代表完成正式環境安全審查。
