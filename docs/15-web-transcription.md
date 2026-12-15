# 網頁第三步自動轉錄與繁體逐字稿

目前另已加入 [即時逐字稿與 schema 6](16-live-transcription.md)。以下 schema 5 為原批次階段說明；啟用最新版需依第 16 份文件明確升級至 schema 6。

更新日期：2026-11-03（Asia/Taipei）。本階段使用本機 Faster-Whisper Large-V3，GPU `cuda / int8_float16`。模型僅從本機載入，worker 不讀取帳號、Session 或 SQLite。

## 安裝及啟動

Python 依賴使用根目錄 `requirements.txt`；目前固定 Faster-Whisper 1.2.1、CTranslate2 4.8.5、PyAV 18.0.0。PyAV 19 移除前者使用的 `metadata_errors` 參數，因此不得直接解除版本限制而未重新驗證。

Windows x64 的 cuBLAS 12.8.4.1、cuDNN 9.10.2.21 亦已列入同一份依賴檔，透過環境條件限定安裝平台。使用者安裝指令：

```powershell
uv pip install --python .venv/Scripts/python.exe -r requirements.txt
```

繁體轉換依賴由使用者在專案根目錄安裝：

```powershell
bun add --cwd apps/api --exact opencc-js@1.4.2
```

模型預期存放於 `data/models/faster-whisper-large-v3`。本次已測下載 revision 為 `edaa852ec7e145841d8ffdb056a99866b5f0a478`；程式不自動下載或切換模型。

根目錄 `.env` 可設定：

```dotenv
TRANSCRIPTION_ENABLED=true
TRANSCRIPTION_PYTHON=.venv/Scripts/python.exe
TRANSCRIPTION_MODEL_PATH=data/models/faster-whisper-large-v3
TRANSCRIPTION_DLL_DIRECTORY=
TRANSCRIPTION_TIMEOUT_MINUTES=1440
```

請在既有檔案中新增／更新需要的鍵，不要覆蓋原設定或加入重複鍵。Windows 的 DLL 設定留空時，worker 透過目前 Python 環境的套件資訊尋找 `nvidia-cublas-cu12`、`nvidia-cudnn-cu12` 所提供的 DLL 目錄；目前位於 `.venv/Lib/site-packages/nvidia/cublas/bin`、`nvidia/cudnn/bin`。不再依賴外部 PyTorch。若有特殊部署需求，仍可設定一個包含全部必要 DLL 的自訂目錄，優先於套件探索。程式只暫時設定 worker 的 PATH 及 DLL 搜尋目錄，結束或例外時釋放搜尋控制代碼並還原 PATH，不修改全域環境。

Linux 的 Python 路徑使用 `.venv/bin/python`，CUDA／cuDNN 需依執行環境設定系統共享函式庫路徑；本輪沒有實測 Linux GPU 或 iOS 遠端連線。

### schema 5 升級

本輪沒有升級使用者資料庫。既有 schema 1–4 不會在 API 啟動時自動遷移。使用者確認升級後，先停止 API，再執行：

```powershell
bun run db:migrate
bun run typecheck
bun run test
bun run build
```

遷移前先建立包含已提交 WAL 的 SQLite 備份，才新增任務表、逐字稿區段欄位與音訊變動觸發器；既有帳號、音檔、文字及報告保留。回復必須停止 API、保留目前資料庫及音訊目錄，再以已確認備份與對應程式版本回復；會影響備份後資料，須另外確認操作。

完成後在兩個終端機分別執行 `bun run dev:api`、`bun run dev:web`，以一般瀏覽器開啟 `http://localhost:5173`。

## 第三步操作

1. 第二步完成錄音／上傳並確認音檔，進入第三步。
2. 選擇語音語言，預設中文，亦可自動偵測；按「開始轉錄」。輸出作業為 transcribe，不將外語翻譯成中文。
3. 任務可查排隊、進度、取消及失敗原因。離開頁面不取消已建立的工作，回到紀錄仍可查詢。
4. 完成後只預覽繁體轉錄結果。按「套用轉錄結果」才替換逐字稿；已有文字或未儲存編輯時先確認。畫面與結果 API 不再提供原始辨識。
5. 區段保留音檔來源與時分秒，文字及講者標記可手動修改。每段的「播放區段」會從所屬音檔起始時間播放至該段結尾，支援暫停與續播；播完再次播放會從該段開頭開始。時間戳記本階段為唯讀，每頁顯示 20 個區段。
6. 按「儲存草稿」或「確認並繼續」。確認後接續第四步範本及原有報告流程。
7. 「下載已儲存 TXT」下載資料庫中的版本，不包含尚未儲存的畫面編輯。

可改用全文編輯，但會先確認移除逐段時間與講者資料。原始任務結果仍保留；重新套用仍須通過來源與版本驗證。沒有音檔時，手動輸入與明確略過的流程仍可用。

自動講者辨識未接入，預設 `speaker=null`，TXT 顯示「講者未辨識」；不以假造的講者 1／2 冒充辨識。使用者可手動輸入講者名稱。

## 繁體與資料保護

OpenCC 使用 `cn → tw`，轉成臺灣繁體字形，不啟用可選的臺灣詞彙重寫。無論選擇中文或自動偵測，轉錄輸出皆經過轉換；手動全文、區段內容及講者標記亦在儲存時轉換，儲存回應會顯示轉換後文字。英文、數字及時間資料保留。既有逐字稿會在下次儲存時套用規則，不批次改寫個人資料庫。原始辨識僅保留於任務內部，不再回傳至前端；未套用前不更新既有逐字稿。

區段播放共用一個音訊元素，使用既有登入驗證與 Range 音檔接口，不建立剪輯副本。開始其他區段或完整錄音時停止前一段；換頁、改全文、儲存、套用結果及離開第三步亦停止區段播放。讀取失敗或瀏覽器拒絕播放時顯示錯誤，可再次點選重試。瀏覽器排程、媒體定位及時間戳記本身可能產生邊界誤差，並非重新切割的精準音訊片段。

套用、編輯與刪除皆驗證使用者及版本；任務完成後若音檔新增、移除、重設或移轉，舊結果不可直接套用。執行中的來源若變更或紀錄刪除，監控會取消子程序。修改逐字稿不會自動重新產生報告。

音訊來源改變會清除舊結構化時間區段，保留原文字供重新確認。紀錄改名覆蓋時，來源音段與區段資料一起移轉；來源已完成的任務結果一起移轉；合併中的任務取消，被覆蓋目標的舊任務清除。

## Worker 與限制

- 一個 API 程序管理一條 GPU 佇列，同筆紀錄只能有一個進行中工作；全域最多 64 個排隊／執行中工作。
- 每個任務按需建立獨立 Python 程序，批次處理同筆紀錄的全部已完成音段；結束、失敗或取消後退出並釋放 GPU，不常駐模型。
- 每個音檔以 16 kHz 單聲道串流解碼，每塊最多 300 秒，再送進模型；時間戳記加回原音檔偏移。音段之間時間各自從零開始，不捏造錄音中斷期間的實際時鐘時間。
- 使用 beam size 5、VAD 關閉、每次一個音檔，沿用本次已驗證的 GPU 精度。固定分塊邊界仍可能影響跨邊界詞句，需人工校對；未做 24 小時持續推論實測。
- worker 與 API 透過 stdin/stdout JSONL 溝通，不開新連接埠；API 路徑不接受用戶端指定實體音檔路徑。
- API 限制 worker 事件長度、內容總量及執行時間。每筆最多 1000 個音段、100000 個文字區段及約 2000000 字元，超出時要求拆分紀錄。
- 逐字稿儲存請求上限 16 MiB，其他 tRPC 維持 1 MiB，音檔仍依既有分塊上限處理。
- 服務重啟將先前排隊／執行中工作標為失敗，要求明確重試，不自行重跑 GPU。正常關閉會終止 worker；worker 亦監視 API 程序的存活狀態。
- 目前單一 API 程序使用；不支援多個 API 實例共用同一工作佇列。

## 本輪異動

| 類型 | 路徑 | 用途 |
| --- | --- | --- |
| 新增 | `workers/transcription/worker.py`、`audio_chunks.py`、`parent_guard.py` | 離線 GPU worker、分段解碼及生命週期 |
| 新增 | `workers/transcription/test_audio_chunks.py` | 合成音訊的解碼與時間偏移測試 |
| 新增／修改 | `workers/transcription/gpu_runtime.py`、`test_gpu_runtime.py`、`worker.py`、`.env`、`.env.example`、`requirements.txt` | 專案 Python 環境的 NVIDIA DLL 探索、例外清理、設定與固定依賴 |
| 新增 | `apps/web/src/features/records/segment-playback.ts`、`use-segment-playback.ts`、`apps/api/tests/segment-playback.test.ts` | 單一播放器的區段定位、暫停、停止與播放競態測試 |
| 修改 | `apps/web/src/features/records/audio-player.tsx`、`transcript-step.tsx`、`transcription-panel.tsx`、`apps/api/src/modules/records/service.ts`、`apps/api/src/modules/transcription/service.ts`、`apps/api/tests/transcription.test.ts` | 區段操作、完整錄音互斥播放、移除原始結果公開介面與手動文字繁體儲存 |
| 新增 | `apps/api/src/db/migrations/005_transcription_jobs.sql` | 任務、逐字稿區段與失效保護 |
| 修改 | `apps/api/src/db/database.ts`、`migrate.ts` | 明確備份與 schema 5 升級 |
| 新增／修改 | `apps/api/src/modules/transcription/contracts.ts`、`schema.ts`、`provider.ts`、`service.ts`、`traditional.ts`、`transcript.ts` | 通訊、驗證、佇列、轉換、套用及匯出 |
| 修改 | `apps/api/src/modules/records/service.ts` | 結構化編輯、來源移轉及版本保護 |
| 修改 | `apps/api/src/services.ts`、`config.ts`、`server.ts`、`router.ts`、`http.ts` | 組裝、設定、關閉、tRPC 及 TXT 接口 |
| 新增 | `apps/web/src/features/records/transcription-panel.tsx`、`transcript-step.tsx` | 任務控制、結果預覽及區段編輯 |
| 修改 | `apps/web/src/features/records/record-detail.tsx` | 第三步串接及責任拆分 |
| 新增 | `apps/api/tests/transcription.test.ts`、`transcription-provider.test.ts`、`traditional.test.ts` | 狀態、權限、衝突、通訊與實際繁體轉換 |
| 修改 | `apps/api/tests/migration.test.ts` | 舊 schema 4 資料保留測試 |
| 修改 | `apps/api/package.json`、`.env.example`、`README.md` | 明確依賴、設定及操作導覽 |
| 新增 | `test-results/transcription-smoke/web-integration.ts` 與隔離測試輸出 | 真實本機模型與 HTTP/tRPC 整合，不寫個人資料庫 |

## 驗證狀態

使用者已安裝 OpenCC 1.4.2。初次串接驗證紀錄如下；後續 DLL 與區段播放驗證見本節末尾：

- `bun --no-install run typecheck`：通過，包含後端及前端。
- `bun --no-install run test`：104 項通過、0 項失敗、636 個斷言；包含實際 OpenCC 簡轉繁、權限、版本衝突、取消、來源變更、schema 4 升級資料保留及 tRPC 流程。
- `.venv/Scripts/python.exe -B -m unittest discover -s workers/transcription -p 'test_*.py'`：3 項通過。
- `bun --no-install run build`：通過。
- `bun --no-install test-results/transcription-smoke/web-integration.ts`：使用真實本機 GPU、核准的 60.66 秒音檔及記憶體 SQLite，經 HTTP/tRPC 開始、查詢、取得結果、明確套用、確認逐字稿、下載 TXT、建立與匯出 Markdown 報告，全程通過。約 14.07 秒完成，16 個區段、345 字元；模型此次已輸出繁體，因此 OpenCC 實際改寫區段為 0，簡轉繁能力另由上述測試句驗證。這不代表已驗證辨識準確率。

測試紀錄位於 `test-results/transcription-smoke/final-tests.log`、`final-build.log`；真實整合輸出位於 `test-results/transcription-smoke/web-9669f434-6c62-42f7-94a0-e9d43327aeb9/`。測試指令的 FFmpeg PATH 僅在測試程序設定，沒有改動全域環境。

正式 worker 已用核准的約 60.66 秒音檔離線執行成功，含載入約 14.1 秒，回傳 16 個區段。這是 worker 通路測試，不能當作辨識準確率或網頁人工驗收通過。

未在個人資料庫上執行 schema 5 migration，未覆寫音檔或既有逐字稿。實際瀏覽器按鈕、離頁再回來、未儲存編輯確認及 TXT 檔案下載仍需人工驗收。ESLint 的既有 TypeScript 7 相容性限制本輪未處理，未更換套件版本。

### 改用專案 NVIDIA 套件後的驗證

- Python 測試共 7 項通過：原有 3 項音訊測試，加上套件探索、兩目錄載入、例外清理、自訂目錄及非 Windows 行為的 4 項測試。
- `bun --no-install test-results/transcription-smoke/configured-web-integration.ts` 直接使用應用程式設定，不覆寫 DLL 路徑；在 `TRANSCRIPTION_DLL_DIRECTORY` 留空時完成真實 GPU／tRPC、逐字稿套用、TXT 與 Markdown 匯出。60.66 秒音檔耗時約 17.61 秒，16 個區段。此時間僅代表本次測試，不作為效能比較結論。
- 隔離輸出：`test-results/transcription-smoke/web-436ad73c-486c-4163-9b58-dc042218d54b/result.json`。未寫入個人資料庫，未重啟既有服務。部署時需由使用者重新啟動 API 才會載入新設定。

### 統一繁體與區段播放驗證

- `bun --no-install run typecheck`、`bun --no-install run build` 均通過。
- 完整測試 113 項通過、0 項失敗、677 個斷言。包括 7 項區段播放器測試，以及手動全文／區段繁體儲存、TXT 一致性、tRPC 不回傳原始辨識等檢查；原有音檔接口權限與 Range 測試亦通過。
- 紀錄：`test-results/transcription-smoke/segment-tests.log`、`segment-build.log`。播放器測試使用模擬媒體事件，涵蓋定位、停止、暫停續播、切換來源、取消載入、過期 Promise、失敗及計時停止，不代表已完成實際瀏覽器音訊驗收。
- 此輪未更改 Python worker、未再次執行 GPU 推論、未遷移或批次改寫個人資料庫，也未重啟使用者服務。前端與 API 更新後，請用 Chrome／Edge 測試每段起點、結尾與暫停續播；全文手動輸入沒有時間區段時仍使用完整錄音播放器。
