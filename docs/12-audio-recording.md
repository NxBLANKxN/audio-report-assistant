# 麥克風錄音與音檔管理

本文件保留 schema 3 單音檔階段紀錄；目前多段錄音、分塊與 24 小時上限以 [第 13 份文件](13-audio-clips-recovery.md) 為準。

本階段完成錄音／上傳、私有儲存、播放與下載。Whisper、即時轉錄、講者辨識、分頁／系統聲音及 llama.cpp 尚未接入。本文件描述程式實作及驗證限制，不代表已完成瀏覽器驗收。

## 安裝與啟動

不需要新增 Bun 套件。FFmpeg 由使用者安裝，Windows PowerShell：

```powershell
winget install --id Gyan.FFmpeg --exact --source winget
```

重新開啟終端機確認 PATH：

```powershell
ffmpeg -version
ffprobe -version
```

來源：[Microsoft WinGet manifest](https://github.com/microsoft/winget-pkgs/tree/master/manifests/g/Gyan/FFmpeg)、[FFmpeg 官方下載](https://ffmpeg.org/download.html)。Linux 請依發行版套件管理器安裝 FFmpeg；iOS 僅執行網頁，不安裝後端或模型。

若 CLI 可執行但 Codex／後端找不到指令，重新啟動相關程式讓它繼承新版 PATH；也可在根目錄 `.env` 設定 `FFPROBE_PATH` 為 ffprobe 執行檔絕對路徑。檔名或路徑不會組合成 shell 指令。

### 升級既有資料庫

本輪沒有執行使用者資料庫的遷移。schema 1／2 啟動會提示需要升級，不會自行遷移。使用者確認升級後，在專案根目錄先停止 API（原終端機 Ctrl+C），再執行：

```powershell
bun run db:migrate
bun run typecheck
bun run test
bun run build
```

`db:migrate` 會先將包含已提交 WAL 資料的 SQLite 快照備份到資料庫同層 `backups` 目錄，再升到 schema 3。備份失敗會中止；升級已是最新版則不再變更。請保留終端機顯示的備份路徑。遷移新增音檔表及待刪檔案佇列，保留原帳號、範本、逐字稿、進度、版本及報告關聯。

若需回復，停止 API，保留目前資料庫／WAL／SHM 及音檔目錄，再以已確認的備份回復資料庫，並使用對應舊版程式；不要在服務執行中直接覆蓋 SQLite。回復備份會失去備份後的新資料，需另外確認後才操作。後續完整備份必須同時涵蓋 SQLite 與音檔目錄。

通過檢查後分別開啟兩個終端機：

```powershell
bun run dev:api
```

```powershell
bun run dev:web
```

電腦瀏覽器使用 `http://localhost:5173`。目前僅綁本機位址；本輪未開放區網、防火牆或 HTTPS。iOS 跨裝置使用需後續另外規劃 HTTPS 與部署，不能直接使用手機自己的 localhost。

## 操作

1. 建立轉錄紀錄，進入第二步。
2. 「開始錄音」取得麥克風權限，完成後按「停止錄音」；或直接選擇音檔。
3. 可播放尚未儲存的音檔，選擇「儲存音檔並繼續」後進入第三步。
4. 第三步可播放／下載已存音檔，目前先手動輸入、儲存及確認逐字稿，再接續範本與報告流程。

錄音使用 MediaRecorder，依瀏覽器支援選擇 WebM/Opus、MP4 或 OGG；結束或離開頁面會停止麥克風並釋放預覽 URL。離開有錄音或未存音檔的畫面會走既有未儲存確認；上傳期間禁止切換及登出。

替換音檔需確認：刪除原音檔、清空逐字稿與確認狀態、回第三步，原報告解除關聯但保留在報告清單。新音檔驗證或儲存失敗則保留舊資料；版本衝突不覆蓋。上傳失敗時本機預覽保留，可重新嘗試或捨棄。

## 設定與責任

| 設定 | 預設 | 用途 |
| --- | --- | --- |
| `AUDIO_DIRECTORY` | `data/audio` | 相對專案根目錄解析，應保持為私有目錄 |
| `AUDIO_MAX_MIB` | `100` | 音檔上限，允許 1–1024 整數 MiB |
| `FFPROBE_PATH` | `ffprobe` | 音檔探測工具路徑 |

目前容器探測接受 WAV、MP3、FLAC、OGG、M4A/MP4、AAC、WebM/Matroska 的純音訊；拒絕含影片或其他類型串流的檔案，不依副檔名／用戶端 MIME 判斷。ffprobe 設本機協定與格式白名單、15 秒執行上限及輸出限制。WebM 缺少容器時長時以封包時間戳記計算，逐筆處理以限制記憶體。這是格式與串流探測，並非逐樣本完整解碼或瀏覽器相容性保證。

音檔原始 bytes 保留，不轉碼；若瀏覽器不支援該編碼，可先下載以外部播放器使用。未安裝 ffprobe 時回 503 並明確提示，不能略過驗證當成儲存成功。

上傳資料有串流大小限制，同一 API 實例一次處理一個音檔；此版本上傳會緩衝 multipart，記憶體使用可能超過檔案本身大小。調高限制前需確認可用記憶體。此設計適用目前單一 Bun API 程序，不支援多程序共用儲存目錄。

音訊 origin 記在 `record_audio.origin`（microphone/upload）；舊 `source_type` 繼續表示逐字稿輸入模式，目前仍為 manual/pending。儲存音檔後允許第三步手動編輯，不偽造已完成模型轉錄。

## API 與檔案生命週期

| 接口 | 功能 |
| --- | --- |
| `audio.settings` tRPC query | 登入後取得音檔大小限制 |
| `POST /api/records/:id/audio` | multipart 欄位 `file`、`revision`、`origin`；回完整紀錄 |
| `GET /api/records/:id/audio` | 授權播放，支援單一 bytes Range |
| `GET /api/records/:id/audio?download=1` | 授權下載原音檔 |

所有接口檢查登入與紀錄擁有者；POST 同時驗證 Origin，音檔回應不快取且加 nosniff。儲存路徑不透過 API 公開，實體檔名使用伺服器 UUID。未登入 401、他人或遺失檔案 404、格式錯誤 400、過期版本 409、過大／空檔 413、處理中 429、工具未就緒 503。

刪除紀錄：移除音檔、逐字稿及流程，保留報告。建立同名紀錄並覆蓋：移除目標音檔並重設流程。改名並覆蓋另一筆紀錄：來源音檔與來源報告移到保留的目標 ID，被覆蓋的舊音檔移除、舊報告保留。報告單獨刪除不刪音檔，紀錄仍回第四步。

檔案刪除與資料庫交易分開處理：交易內排入待刪佇列，提交後清理；失敗保留佇列，在後續 API 操作或下次啟動重試。新檔案寫入前先登記候選檔，提交成功才移出佇列，程序中斷留下的 `.part` 或未提交檔案可在啟動後清理。作業系統拒絕刪除時，實體檔案可能延後移除；資料庫已解除其存取。

## 檔案異動

| 類型 | 檔案 | 用途 |
| --- | --- | --- |
| 新增 | `apps/api/src/db/migrations/003_record_audio.sql` | 音檔 metadata、刪除佇列及 trigger |
| 修改 | `apps/api/src/db/database.ts`、`apps/api/src/db/migrate.ts` | schema 3、備份與升級檢查 |
| 新增 | `apps/api/src/modules/audio/probe.ts` | 有限制的 ffprobe 探測 |
| 新增 | `apps/api/src/modules/audio/service.ts` | 儲存、替換、版本檢查、授權讀取與檔案清理 |
| 新增 | `apps/api/src/modules/audio/http.ts`、`apps/api/src/http-body.ts` | multipart、串流大小限制、播放／下載及 Range |
| 修改 | `apps/api/src/modules/records/service.ts` | 音檔摘要與刪除／覆蓋時的關聯移轉 |
| 修改 | `apps/api/src/services.ts`、`apps/api/src/config.ts`、`apps/api/src/server.ts` | 組裝音檔服務與設定 |
| 修改 | `apps/api/src/http.ts`、`apps/api/src/router.ts`、`apps/api/src/errors.ts` | 路由及錯誤碼 |
| 新增 | `apps/api/src/modules/transcription/contracts.ts` | 後續模型接口，含秒數區段與 nullable speaker |
| 新增 | `apps/web/src/features/records/use-audio-recorder.ts` | 麥克風、錄音與預覽資源管理 |
| 新增 | `apps/web/src/features/records/audio-source-step.tsx` | 第二步錄音／上傳及共用已存音檔播放器 |
| 修改 | `apps/web/src/features/records/record-detail.tsx`、`apps/web/src/features/records/records-page.tsx` | 分步流程與音檔來源顯示 |
| 新增／修改 | `apps/api/tests/audio.test.ts`、`apps/api/tests/migration.test.ts` | 音檔、傳輸及 schema 2→3 回歸測試 |
| 修改／新增 | `.env.example`、`README.md`、本文件 | 設定、操作與驗收說明 |

## 驗證結果與待驗收

已執行 `bun --no-install run typecheck`、`bun --no-install run test`、`bun --no-install run build`。型別與建置通過；測試 **57 pass、0 fail、1 skip，393 次 assertion**。僅使用記憶體 SQLite 與 `test-results/audio-*`／`migration-*` 隔離檔案，未遷移個人資料庫。

音檔傳輸及生命週期測試採明確的 probe stub，不能視為實際媒體解碼通過。唯一跳過的測試需要 PATH 中同時有 FFmpeg／ffprobe，會產生 WAV、缺少容器 duration 的 WebM 及影片，驗證有效音檔、偽造 bytes 與影片拒絕。工具裝好後重新 `bun run test`，該測試應執行而非 skip；若 Codex 終端機仍沒有工具，請提供使用者終端機的實際輸出。

瀏覽器／裝置尚未驗收，需逐項確認：

- Windows／Linux 瀏覽器：允許與拒絕麥克風權限、錄音後停止、預覽、儲存、重新整理後播放及拖曳播放位置。
- iOS Safari：HTTPS、錄音格式、螢幕鎖定／切到背景後中斷行為；尚未建置跨裝置 HTTPS。
- 上傳支援格式、超大檔、空檔、無效檔及含影片檔的錯誤訊息。
- 開始錄音／取得權限／未儲存音檔時離開的提示及麥克風釋放。
- 替換來源後逐字稿重設、舊報告保留；刪除及兩種覆蓋行為。

本階段尚未提供轉錄任務、模型下載、時間戳記／講者逐段編輯及 TXT 匯出；後續接入 Whisper 時依預留接口另提實作計畫。
