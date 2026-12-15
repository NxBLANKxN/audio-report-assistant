# 即時繁體逐字稿

更新日期：2026-11-03。以既有 Faster-Whisper Large-V3、CUDA `int8_float16` 實作錄音中的分塊近即時辨識；不另裝套件、不切換模型。完整音檔的批次轉錄仍可使用。

## 啟用前：明確升級 schema 6

本輪只建立與測試遷移檔，沒有升級個人資料庫、重啟服務或修改全域環境。既有 schema 1–5 在新版 API 啟動時會拒絕自動升級。

使用者確認升級後，先停止 API，再於專案根目錄執行：

```powershell
bun run db:migrate
```

命令先建立包含已提交 WAL 的一致 SQLite 備份，再新增即時工作及文字區段表；既有帳號、錄音、逐字稿、批次工作及報告保留。備份位置會印在終端機。新版 schema 不能直接搭配舊版程式；若需回復，應先停止 API，另行確認資料庫備份與程式版本的回復操作，避免遺失升級後資料。

兩個終端機分別啟動：

```powershell
bun run dev:api
```

```powershell
bun run dev:web
```

沿用 `.venv` 與本機 Large-V3。Windows 的 `TRANSCRIPTION_DLL_DIRECTORY=` 留空時，自動載入 `.venv` 的 NVIDIA DLL。`TRANSCRIPTION_ENABLED=false` 同時停用批次及即時轉錄。

## 操作

1. 在第二步選擇麥克風／系統音訊，勾選「即時轉錄」。預設未勾選，保留原本一般錄音操作。
2. 按「新增錄音」，允許收音。系統先載入模型，再開始錄音，避免模型準備期間累積大量待處理音訊。啟動即時服務失敗時會顯示錯誤，改為一般錄音。
3. 每累積五秒音訊送出一個辨識請求。「即時逐字稿」深色文字為已確認內容，淡色為可修訂尾段；顯示最近約 4000 字元，完整已確認區段保存在資料庫。
4. 按「停止錄音」，等待錄音保存與尾段處理結束。
5. 進入第三步，按「套用即時逐字稿」。若有既有內容或未儲存編輯，會先確認替換；套用後仍需「儲存草稿」或「確認並繼續」。
6. 沿用區段播放、講者手動標記、TXT、範本及 Markdown 報告流程。此功能不包含自動講者辨識或報告語言模型。

每個錄音片段可各自使用即時轉錄，時間從該音檔零秒起算；套用時按錄音清單順序合併。為避免漏掉其他音檔，只有清單中所有音檔都完成保存及即時轉錄時，才允許整筆套用。混合一般錄音、上傳音檔，或有失敗即時工作時，可使用第三步的批次轉錄處理全部音檔。

## 流程與模組責任

- `audio-inputs.ts` 管理既有收音、混音及 AudioContext。MediaRecorder 繼續保存完整壓縮錄音與本機 IndexedDB 暫存。
- `audio-worklet.js` 從同一混音來源取得單聲道音訊，跨 frame 保留重採樣狀態，輸出 16 kHz PCM16 五秒封包；停止時送出不足五秒的尾段。處理器輸出靜音，不將麥克風監聽到喇叭。
- `pcm-capture.ts` 管理 Worklet 與音訊節點生命週期。`live-transcription-client.ts` 處理順序傳送、有限重試、增量文字與積壓；即時傳送失敗不取消原 MediaRecorder。
- tRPC `liveTranscription` 提供 `settings/start/append/get/list/cancel/applyResult`。輸入為固定格式 PCM、序號與尾段旗標，不接受任意實體音檔路徑。
- `live-service.ts` 驗證所有權、來源、PCM 大小、時間、樣本數、重送摘要、錄音長度與套用版本；已確認區段逐批新增至 SQLite，不將整場音訊存在記憶體。
- `live-provider.ts` 管理獨立 Python 程序、雙向 JSONL、持續讀取、回覆驗證、逾時、取消及尾段握手。最後一筆回覆由 API 確認後 worker 才退出；異常退出另有偵測，避免只依賴 pipe EOF。
- `live_worker.py` 一個工作只載入一次模型；`live_buffer.py` 保留最多 25 秒 PCM（一般清理後不超過 20 秒），含已確認邊界前約兩秒的上下文。使用詞時間戳記，尾端約三秒保留為暫定，停止時確認剩餘文字，再依句子／長度聚合區段。
- 所有輸出經現有 OpenCC 繁體轉換。原始辨識不對前端公開，套用前不改寫既有逐字稿。

## 資源、錯誤與限制

- 一個 API 程序、一個 GPU 工作。即時期間拒絕新的批次／即時工作；已有批次排隊或執行時亦拒絕即時啟動，避免兩份 Large-V3 同時占用顯存。
- 仍採既有 stdin/stdout 子程序通訊，沒有新增公開連接埠。各 tRPC 請求沿用登入、可信來源及 1 MiB 上限。
- 每個 PCM 封包最多 160000 bytes。一般封包必須五秒；只有最後一包可較短或為空。序號連續，相同最後封包可安全重送，不重複推論；不同內容、不同尾段旗標或亂序會拒絕。
- 前端最多積壓六包（約 30 秒），每包最多嘗試三次。積壓或連線錯誤時停止即時工作、保留原錄音，要求後續批次轉錄，不悄悄漏掉音訊。
- 背景分頁、鎖屏、收音中斷及音訊處理器暫停可能影響錄音與即時辨識。即時 PCM 封包不寫入 IndexedDB；中斷後依完整錄音／既有錄音暫存恢復，不能保證自動接續原即時模型狀態。
- worker 每次指令最多 120 秒，亦受較短的 `TRANSCRIPTION_TIMEOUT_MINUTES` 設定限制。沒有進行中請求且約 90 秒未送音訊時結束工作；服務重啟將舊進行中狀態標為失敗，保留已確認文字。
- 同一音檔的 PCM 與完整錄音長度差超過 0.75 秒時拒絕套用，要求批次轉錄，以免區段播放定位錯誤。
- 單段最長 24 小時，單筆合計最多 1000 個音檔、100000 個文字區段與約 2000000 字元；達到限制需拆分紀錄。未做 24 小時實機連續推論。
- 即時模式目前固定辨識中文；不將外語翻譯成中文。滾動窗口的詞句、姓名、標點與接縫可能有辨識誤差，仍需人工校對；這不是每個字立即出現的串流模型。
- 本輪沒有實測 iOS／Linux，也未完成真實瀏覽器錄音、背景行為及播放驗收。Windows GPU 串流整合測試不等於上述平台驗收。

## 驗證結果

- `bun --no-install run test`：135 項通過、0 項失敗、758 個斷言。包含既有回歸、新增即時服務 12 項、worker 協定 6 項、PCM Worklet 3 項、schema 5→6 備份與資料保留測試。
- `.venv/Scripts/python.exe -B -m unittest discover -s workers/transcription -p 'test_*.py'`：10 項通過，包括音訊解碼、DLL 載入及滾動音訊／文字邊界。
- `bun --no-install run typecheck`、`bun --no-install run build`：通過。紀錄位於 `test-results/live-transcription/tests.log`、`build.log`。
- 原先核准的真實測試音檔已不存在，因此改用本機 Microsoft Zira 產生的合成英文語音，取 60 秒 PCM，按實際速度每五秒透過 HTTP/tRPC 送入真實 GPU；全部應用寫入使用記憶體 SQLite，未讀取其他個人錄音。確認持續回覆、繁體轉換的冪等性、尾段完成、GPU 工作釋放、明確套用、TXT 及 Markdown 報告匯出。

最後一次真實 GPU 測試：`test-results/live-transcription/run-192e005c-86dd-4d1a-9627-d29f62e7c38f/result.json`。

| 指標 | 本次觀察 |
| --- | --- |
| 模型準備 | 約 5.14 秒，在錄音開始前 |
| 首次出字／首次確認 | 錄音開始後約 6.37 秒 |
| 每五秒封包的辨識時間 | 約 0.86–2.09 秒 |
| 停止後尾段處理 | 約 1.08 秒 |
| 最終區段 | 17 個 |
| 全機 GPU 顯存 | 基線 449 MiB、峰值 2806 MiB，包含其他程序 |

辨識時間不是每個詞的端到端延遲；音訊累積、暫定尾段及網路亦會增加延遲。以上為單次合成英文語音的通路與效能觀察，不代表中文準確率、所有音訊負載或瀏覽器實測成績。測試用轉錄文字保存在對應 `transcript.txt`，不作為品質分數。

## 本輪檔案異動

| 類型 | 路徑 | 用途 |
| --- | --- | --- |
| 新增 | `apps/api/src/db/migrations/006_live_transcription.sql` | 即時工作、增量區段、索引與關聯 |
| 修改 | `apps/api/src/db/database.ts`、`migrate.ts` | 明確 schema 6 升級與備份 |
| 新增 | `apps/api/src/modules/transcription/live-service.ts`、`live-provider.ts` | 即時生命週期、資料驗證、套用、GPU worker 通訊 |
| 修改 | `apps/api/src/modules/transcription/service.ts`、`services.ts`、`router.ts`、`server.ts` | GPU 互斥、組裝、tRPC、服務關閉 |
| 新增 | `workers/transcription/live_worker.py`、`live_buffer.py`、`test_live_buffer.py` | 常駐模型、滾動窗口與測試 |
| 新增 | `apps/web/public/audio-worklet.js`、`apps/web/src/features/records/pcm-capture.ts`、`live-transcription-client.ts` | PCM 擷取、傳送與增量預覽 |
| 新增 | `apps/web/src/features/records/live-transcript-results.tsx` | 第三步確認套用即時結果 |
| 修改 | `apps/web/src/features/records/audio-inputs.ts`、`use-audio-recorder.ts`、`audio-source-step.tsx`、`transcript-step.tsx` | 共用收音、開關、尾段、結果串接 |
| 新增 | `apps/api/tests/live-transcription.test.ts`、`live-provider.test.ts`、`pcm-worklet.test.ts` | 權限、順序、協定故障、取樣與狀態測試 |
| 修改 | `apps/api/tests/migration.test.ts` | schema 6 驗證及舊資料保留 |
| 新增／修改 | `docs/16-live-transcription.md`、`docs/15-web-transcription.md`、`README.md` | 操作、升級、實測與限制 |
| 新增 | `test-results/live-transcription/` 的合成音訊、測試腳本、紀錄及輸出 | 隔離驗證；不需部署或提交測試產物 |

## 瀏覽器人工驗收

- Chrome／Edge 的 HTTPS 或 localhost：勾選即時轉錄，載入模型後說話至少 20 秒，確認錄音持續且文字更新；測試停止在不足五秒的尾段。
- 停止並完成音檔保存後，第三步明確套用，確認各區段播放及 TXT；另測試原有全文、區段編輯與報告流程。
- 麥克風、分頁聲音、兩者混音各測一次；實際可分享的系統音訊仍受瀏覽器與作業系統限制。
- 測試中斷網路、取消分享、離開畫面及服務重啟；確認顯示中斷並保留可恢復的錄音，不宣稱即時結果完整。
- 測試已有手動逐字稿、多音段、一般／即時混用，以及 GPU 正在批次工作等情況；確認替換前詢問、缺少結果時改走批次，GPU 忙碌時不啟動第二模型。
