# 多段錄音、24 小時上限與中斷保存

新增麥克風裝置與系統收音請見 [第 14 份文件](14-audio-input-sources.md)。本文件記錄多段錄音流程，取代第 12 份文件中單一音檔、整段 100 MiB 限制及停止後僅留記憶體的流程。未下載模型、未安裝套件，未升級使用者資料庫。

## 操作與預覽

請從 VS Code 終端機啟動前後端，再用一般 Chrome／Edge 開啟 `http://localhost:5173`。不要以 VS Code 內嵌預覽作為麥克風及音訊相容性的驗收依據。本輪尚未在實際瀏覽器重現原預覽問題，不能宣稱已確認其根因。

第二步改為錄音清單：

1. 「新增錄音」開始新的一段，不覆蓋前段；「停止錄音」完成本段。
2. 也可「新增音檔」，將檔案分塊送往後端；不需要將整檔讀入 JS 記憶體。
3. 每段有名稱、建立時間、大小及儲存狀態，完成後有時長、播放器及下載。
4. 每段可單獨刪除，其他音段保留。
5. 音段停止及儲存後仍停留第二步，可接續新增下一段。處理完未完成項目後，按「確認音檔並繼續」才進入逐字稿。

新錄音不再建立整段記憶體 Blob 作為預覽；完成儲存後，播放器讀取授權音檔 URL。WebM 會以 FFmpeg 複製音訊串流重新封裝，補齊可定位播放所需的容器資訊，不重新壓縮音訊。播放器會在來源改變時重新載入，播放失敗提供錯誤提示及重試。這些是針對可播放性與診斷的改善；實際瀏覽器預覽仍待使用者驗收。

## 時長、資料量與儲存

- **單段最長 24 小時**，同一筆轉錄紀錄可新增多段。時鐘可顯示 `24:00:00`。
- 前端以單調時鐘計時，達上限要求停止；後端以探測到的實際音訊時長驗證，超出 24 小時拒絕完成，保留區塊供處理。
- 新介面沒有 100 MiB 整段上限；仍受到瀏覽器儲存配額、磁碟空間及系統資源限制。
- 每個 HTTP 區塊預設最多 8 MiB，與整段總量無關。
- 麥克風目標位元率為 64 kbps，瀏覽器可能調整實際編碼。依目標位元率估算，24 小時約 659 MiB，另有容器及暫存開銷；此數值不是實測大小或配額承諾。

錄製事件先寫入瀏覽器 IndexedDB，取得伺服器確認後才刪除該區塊的本機 bytes；音段識別碼及進度留到整段完成才移除。伺服器區塊及完成音檔仍存於 `AUDIO_DIRECTORY`，預設 `data/audio`。組裝以串流讀寫，不使用整段 `arrayBuffer()`。

完成音檔及組裝期間可能同時占用區塊、組裝檔及重新封裝檔的磁碟空間，必須預留額外空間。未完成錄音不會因 API 重啟而刪除；應從清單保存或刪除。

### 中斷處理

| 情境 | 行為 |
| --- | --- |
| 網路斷線或區塊上傳失敗 | 已寫入本機的資料保留；每 5 秒及恢復連線時重試 |
| 回應遺失而重送區塊 | 同序號、同 SHA-256 的區塊視為成功；內容不同則拒絕 |
| 停止後上傳／整理失敗 | 清單保留「儲存中／待重試」，可重試或刪除 |
| 頁面重整或重新進入同筆紀錄 | 同帳號的未完成草稿重新出現；意外中斷者由使用者選擇「保留已錄部分」 |
| 本機暫存不存在，但伺服器有未完成音段 | 顯示「保存已收到部分」，整理伺服器已有的連續前綴 |
| IndexedDB 配額不足／寫入失敗 | 要求停止錄音，保留先前成功保存部分並顯示錯誤，後續資料不跨過遺失區塊繼續寫入 |
| 音段處理失敗或 DB 交易回復 | 移除候選組裝檔，保留已提交區塊供重試 |

「保留已錄部分」保存已收到的資料，不能恢復未交給應用程式的聲音。關機、強制終止或瀏覽器背景限制可能使最後一小段尚未收到的資料遺失；不能承諾零遺失或鎖屏後仍持續收音。再次錄製需重新取得麥克風，以新增下一段繼續。瀏覽器 `dataavailable` 的時機並非精準排程，詳見 [MDN](https://developer.mozilla.org/en-US/docs/Web/API/MediaRecorder/dataavailable_event)。

本機草稿依帳號與轉錄紀錄篩選，僅顯示於目前瀏覽器／網站來源。無痕模式、清除網站資料或變更網站來源可能使草稿無法恢復；伺服器已收到的部分仍可由清單處理。目前支援單頁操作，不提供多個分頁同時控制同一個草稿的協調。

## 逐字稿與報告

新介面完成新增或刪除一個已完成音段後，保留既有逐字稿文字、取消確認並回到第二步；原報告解除關聯，保留於報告清單。這樣新增補充錄音時不會清空已整理的文字，下一步可重新確認。

刪除未完成音段不改寫已確認逐字稿。刪除整筆紀錄會清除所有完成音段、未完成區塊及逐字稿，仍保留原報告。紀錄改名覆蓋另一筆紀錄時，移轉來源的所有音段與未完成區塊，移除目標被覆蓋的音段。

Whisper、自動時間戳記、講者辨識及 TXT 匯出仍未接入；現在多段音訊接續手動逐字稿流程。

## 設定與升級

本輪不需要新增 Bun 套件。需由使用者安裝 FFmpeg，並確認 `ffmpeg` 與 `ffprobe` 均可用；Windows 安裝方式同第 12 份文件。若 VS Code／Codex 尚未繼承更新的 PATH，重新開啟相關程式，或在既有 `.env` 增加執行檔路徑，不要覆蓋原設定。

| 設定 | 預設 | 用途 |
| --- | --- | --- |
| `AUDIO_CHUNK_MIB` | `8` | 每次傳輸區塊上限，允許 1–32 整數 |
| `AUDIO_DIRECTORY` | `data/audio` | 私有音檔及區塊目錄 |
| `FFPROBE_PATH` | `ffprobe` | 音訊容器／時長探測，最長 120 秒 |
| `FFMPEG_PATH` | `ffmpeg` | WebM 重新封裝，最長 300 秒 |
| `AUDIO_MAX_MIB` | `100` | 僅供保留的舊版整檔替換接口，新介面不使用此接口 |

舊 `POST /api/records/:id/audio` 與不指定音段 ID 的下載仍保留相容性；其替換語意、整檔限制及清除逐字稿的行為不變。新介面只使用以下分塊與清單接口，沒有整段 100 MiB 限制。

### schema 4

先停止 API，再由使用者明確執行：

```powershell
ffmpeg -version
ffprobe -version
bun run db:migrate
bun run typecheck
bun run test
bun run build
```

`db:migrate` 會先備份 SQLite（含已提交 WAL）再升到版本 4。版本 3 的既有音檔會轉為一個已完成音段，保留實體檔名、位置及資訊。新表支援多音段、狀態、區塊序號、雜湊及版本。未執行此指令時，既有 schema 1–3 的 API 啟動會拒絕自行升級。

回復需先停止服務並保留目前 SQLite／WAL／SHM 及音檔目錄，再以已確認的備份與對應程式版本回復；不能在執行中覆蓋資料庫。本輪未執行使用者資料庫遷移、回復或正式檔案刪除。

啟動方式：兩個終端機分別執行 `bun run dev:api`、`bun run dev:web`，再從一般瀏覽器開啟 `http://localhost:5173`。目前仍只監聽本機，不提供手機跨裝置 HTTPS 部署。

## 接口

| 接口 | 用途 |
| --- | --- |
| `audio.settings` | 每次區塊上限與單段 24 小時上限 |
| `audio.list` | 同筆紀錄的全部音段與狀態 |
| `audio.begin` | 以用戶端 UUID 建立可重試的音段 |
| `POST /api/records/:record/audio/:audio/chunks/:sequence` | 依序傳輸原始 bytes，每個區塊有大小限制與雜湊 |
| `audio.finish` | 檢查區塊數、組裝、探測及完成音段，可冪等重試 |
| `audio.delete` | 依音段版本刪除，清理實體檔與區塊 |
| `GET /api/records/:record/audio/:audio` | 授權播放，支援單一 bytes Range |
| 同上加 `?download=1` | 下載指定音段 |

所有路徑都驗證登入及紀錄所有權；POST 保留 Origin 檢查。音檔 URL 不公開實體儲存路徑，回應禁止快取。新增空音段不立即修改逐字稿；完成及刪除已完成音段時才調整進度。正在處理的同音段禁止同時追加／刪除。尚有未完成音段時，前後端均禁止跳到後續步驟、確認逐字稿或建立報告；刪除未完成項目後可繼續。

## 本輪檔案異動

| 類型 | 檔案 | 用途 |
| --- | --- | --- |
| 新增 | `apps/api/src/db/migrations/004_audio_clips.sql` | 保留舊音檔，建立多音段與區塊結構 |
| 修改 | `apps/api/src/db/database.ts`、`apps/api/src/db/migrate.ts` | 明確備份升級至 schema 4 |
| 新增 | `apps/api/src/modules/audio/clips.ts` | 新增、分塊、組裝、完成、刪除及授權讀取 |
| 新增 | `apps/api/src/modules/audio/storage.ts` | 共用候選檔 journal、清理及處理中保護 |
| 修改 | `apps/api/src/modules/audio/service.ts`、`probe.ts`、`http.ts` | 相容接口、音段讀取、時長探測與 WebM 整理 |
| 修改 | `apps/api/src/modules/records/service.ts`、`apps/api/src/modules/reports/service.ts` | 音段計數、多音段關聯及覆蓋移轉，阻擋未完成音段跳關 |
| 修改 | `apps/api/src/router.ts`、`apps/api/src/http.ts`、`apps/api/src/config.ts`、`apps/api/src/server.ts` | tRPC、二進位路由、分塊設定及 HTTP 限制 |
| 新增 | `apps/web/src/features/records/audio-drafts.ts` | IndexedDB 草稿與區塊持久化 |
| 新增 | `apps/web/src/features/records/audio-upload.ts` | 重試、依序上傳、ACK 與完成流程 |
| 新增 | `apps/web/src/features/records/audio-time.ts` | 可顯示 24 小時的時長格式 |
| 新增 | `apps/web/src/features/records/audio-player.tsx` | 播放器生命週期、錯誤及重試 |
| 修改 | `apps/web/src/features/records/use-audio-recorder.ts` | 分塊錄音、時長限制、暫存及中斷恢復 |
| 修改 | `apps/web/src/features/records/audio-source-step.tsx` | 多音段清單、新增、播放、下載及刪除 |
| 修改 | `apps/web/src/features/records/record-detail.tsx`、`records-page.tsx` | 多音段摘要與流程 |
| 新增 | `apps/api/tests/audio-clips.test.ts` | 分塊、104 MiB、24 小時邊界與生命週期回歸 |
| 修改 | `apps/api/tests/audio.test.ts`、`migration.test.ts` | 共用儲存回歸、重新封裝及舊音檔遷移 |
| 修改／新增 | `.env.example`、`README.md`、本文件及第 12 份文件導引 | 設定、操作與驗收 |

## 驗證與限制

- `bun --no-install run typecheck`：通過。
- `bun --no-install run test`：**71 pass、0 fail、1 skip，468 次 assertion，5 份測試檔**。
- `bun --no-install run build`：通過。
- 新前端模組的 targeted ESLint：未能執行規則檢查，現有 `typescript-eslint` 啟動即回報不支援 TS 7.0；未安裝、更換或降版任何套件。
- 所有測試只使用 `:memory:` SQLite 與已限制在 `test-results` 的測試資料夾；104 MiB 測試會建立／組裝測試 bytes，結束後清除，未量測真實錄音的尖峰記憶體。
- 傳輸與生命週期使用明確的 probe stub，24 小時測試為時長邊界模擬，**未實際錄製 24 小時**。
- 唯一跳過項目是實際 FFmpeg／ffprobe 測試，包含 WAV、無容器時長的 WebM、WebM 重新封裝及無效／影片拒絕；目前工具不在此終端機 PATH。
- 尚未完成實際 Chrome／Edge、Safari、IndexedDB 配額／重整及麥克風的瀏覽器驗收。這些不能由型別與後端測試取代。

人工驗收應依序進行：短錄音停止後播放／拖曳／下載；新增第二段並刪除第一段；錄音途中斷網再恢復；停止前重新整理並選擇保存已錄部分；關閉 API 再重啟；最後才做長時間錄製、儲存配額及 24 小時實測。音檔需要模型轉錄與多段合併時間軸時，另依後續計畫接入。
