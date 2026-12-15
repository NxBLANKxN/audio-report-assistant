# 錄音、逐字稿與報告 AI 助理

在瀏覽器錄音或匯入音檔，透過本機 Faster-Whisper 取得繁體中文逐字稿，再依自訂範本撰寫報告。音檔、逐字稿與報告保存在執行 API 的電腦上。

- **錄音**　選擇麥克風，在瀏覽器支援時混合系統音訊。支援多段錄音與分塊上傳。
- **轉錄**　錄音時分塊顯示近即時文字，或對完整音檔執行批次辨識。確認結果後再套用。
- **校對**　按時間區段回放、修改文字與講者標記，匯出 TXT。
- **報告**　管理個人範本、編輯報告並匯出 Markdown。

目前沒有自動講者辨識。AI 報告生成只預留介面，尚未接入語言模型。

## 快速開始

下列指令適用於 Windows PowerShell，請在專案根目錄執行。需要 Bun 1.4.4 以上版本，處理音訊還需要可從 PATH 執行的 FFmpeg 和 FFprobe。第一次使用可先關閉轉錄，體驗錄音、手動編輯與報告功能。

```powershell
bun install --frozen-lockfile
if (!(Test-Path .env)) { Copy-Item .env.example .env }
```

開啟根目錄的 `.env`，將 `TRANSCRIPTION_ENABLED` 改為 `false`。已有設定檔時請保留原本的資料路徑。若使用既有資料庫，啟動前先閱讀下方的[升級說明](#資料庫升級)。

分別在兩個終端機啟動 API 和網頁。

```powershell
bun run dev:api
```

```powershell
bun run dev:web
```

開啟 [http://localhost:5173](http://localhost:5173)，註冊或登入後進入「轉錄紀錄」。使用麥克風時需允許瀏覽器存取。API 預設只監聽本機 `127.0.0.1:3000`。

## 啟用本機 GPU 轉錄

批次與即時轉錄都需要 NVIDIA GPU、相容的驅動與 CUDA 執行環境。兩個 Worker 固定使用 `cuda` 和 `int8_float16`，不會自動改用 CPU。以下以 Python 3.12 和 Windows x64 為例。

1. 建立虛擬環境並安裝依賴。若已有相容的 `.venv`，可略過第一行。Windows x64 的 cuBLAS 與 cuDNN 套件已列在 [requirements.txt](requirements.txt)。

   ```powershell
   py -3.12 -m venv .venv
   .\.venv\Scripts\python.exe -m pip install -r requirements.txt
   ```

2. 從 [Faster-Whisper Large-V3 模型庫](https://huggingface.co/Systran/faster-whisper-large-v3/tree/edaa852ec7e145841d8ffdb056a99866b5f0a478) 下載該版本的完整模型檔案至 `data/models/faster-whisper-large-v3/`。確認 `model.bin`、`config.json`、`tokenizer.json` 等檔案直接位於該目錄。Worker 只讀取本機模型。
3. 在根目錄 `.env` 設定以下欄位，重新啟動 API 後即可使用轉錄功能。

   ```dotenv
   TRANSCRIPTION_ENABLED=true
   TRANSCRIPTION_PYTHON=.venv/Scripts/python.exe
   TRANSCRIPTION_MODEL_PATH=data/models/faster-whisper-large-v3
   ```

其他平台請調整 Python 路徑，例如 `.venv/bin/python`，並自行準備相容的 GPU 程式庫。

## 系統架構

```mermaid
flowchart LR
    Web["React + Vite"] -->|"/trpc 業務操作與即時轉錄"| API["Bun API"]
    Web -->|"/api 音檔上傳與播放"| API
    API --> DB[("SQLite")]
    API --> Audio["本機音檔"]
    API -->|子程序| Batch["批次 Worker"]
    API -->|子程序| Live["即時 Worker"]
    Batch --> Model["Faster-Whisper Large-V3"]
    Live --> Model
```

| 目錄 | 職責 |
| --- | --- |
| [apps/web](apps/web/README.md) | React、TypeScript、Tailwind CSS、TanStack Query 與瀏覽器收音 |
| [apps/api](apps/api/src) | Bun HTTP、tRPC、帳號驗證、錄音管理、轉錄排程、繁體轉換、範本與報告 |
| [workers/transcription](workers/transcription) | Python 音訊分段、GPU 推論與即時緩衝 |
| [apps/api/src/db/migrations](apps/api/src/db/migrations) | SQLite 結構版本與升級腳本 |
| `data/` | 本機資料庫、備份、錄音及模型，已由 Git 排除 |

## 環境設定

完整預設值見 [.env.example](.env.example)。API 優先讀取程序環境變數，其次讀取根目錄 `.env`。相對資料路徑以專案根目錄為準。

| 變數 | 用途 |
| --- | --- |
| `API_PORT`、`WEB_ORIGIN` | API 連接埠與允許的網頁來源。變更時需同步核對 [Vite 代理設定](apps/web/vite.config.ts) |
| `DATABASE_PATH`、`AUDIO_DIRECTORY` | 預設為 `data/assistant.sqlite` 與 `data/audio` |
| `FFMPEG_PATH`、`FFPROBE_PATH` | 工具不在 PATH 時，指定執行檔路徑 |
| `AUDIO_CHUNK_MIB`、`AUDIO_MAX_MIB` | 分塊大小與舊版整檔上傳上限，兩者都不代表分塊錄音的總長度 |
| `TRANSCRIPTION_ENABLED` | 預設開啟，未準備 GPU 或模型時設為 `false` |

### 資料庫升級

首次啟動會自動建立新資料庫並初始化到 schema 6。若已有 schema 1–5，請先停止 API、確認 `DATABASE_PATH` 與備份空間，再執行 `bun run db:migrate`。升級程序會在資料庫旁的 `backups/` 建立 SQLite 快照，音訊檔案需另外備份。詳見[升級與驗收](docs/16-live-transcription.md)。

## 開發與驗證

請先完成依賴安裝。部分測試會使用專案內的 Python 虛擬環境、FFmpeg 與臨時檔案。單元測試無法取代實際 GPU 推論和瀏覽器錄音驗收。

```powershell
bun run typecheck
bun run test
.\.venv\Scripts\python.exe -B -m unittest discover -s workers/transcription -p "test_*.py"
bun run build
```

## 設計與課程文件

[系統分析與設計作業](docs/assignment/README.md) 收錄課程報告與圖表。下列 01–08 為需求和設計草案，09–16 記錄各階段實作。舊文件中的安裝與升級步驟僅供追溯。


| 順序 | 文件 | 用途 |
| --- | --- | --- |
| 1 | [需求規格](docs/01-requirements.md) | 確認背景、範圍、功能與限制 |
| 2 | [使用案例與頁面](docs/02-use-cases.md) | 填寫操作規則、頁面與例外情境 |
| 3 | [架構與 API 草案](docs/03-architecture-api.md) | 確認模組責任、接口與相依方向 |
| 4 | [資料設計](docs/04-data-design.md) | 檢查 ERD、欄位與資料生命週期 |
| 5 | [核心流程](docs/05-workflows.md) | 檢查活動流程與循序圖 |
| 6 | [平台與環境檢查](docs/06-platform-environment.md) | 規劃相容性、套件與安裝驗證 |
| 7 | [測試與需求追溯](docs/07-verification.md) | 定義驗收條件並連回需求 |
| 8 | [待決事項與審查表](docs/08-decisions-review.md) | 集中填答及完整性審查 |
| 9 | [第一階段實作](docs/09-implementation.md) | 實際接口、安裝、啟動、驗證結果與限制 |
| 10 | [轉錄紀錄流程](docs/10-record-workflow.md) | 新版版面、分步操作、schema 2 升級及目前驗證結果 |
| 11 | [同名儲存與時間](docs/11-save-names-time.md) | 覆蓋、編號、資料關聯與秒數顯示 |
| 12 | [錄音與音檔管理](docs/12-audio-recording.md) | 單音檔階段紀錄及 FFmpeg 安裝 |
| 13 | [多段錄音與中斷保存](docs/13-audio-clips-recovery.md) | 24 小時、錄音清單、分塊、schema 4 與驗收 |
| 14 | [麥克風與系統收音](docs/14-audio-input-sources.md) | 裝置選擇、分享音訊、混音與平台限制 |
| 15 | [網頁自動轉錄](docs/15-web-transcription.md) | GPU 工作、繁體、逐字稿編輯、TXT 與 schema 5 |
| 16 | [即時逐字稿](docs/16-live-transcription.md) | 錄音中逐字稿、常駐 GPU、schema 6 與驗收 |
