# 06 平台、環境與安裝規劃

本階段不安裝、不下載模型、不啟動服務。使用者執行安裝；工程助理確認版本、來源與指令後，再由使用者操作。

## 1. 平台角色

| 平台 | 網頁使用端 | 後端／模型執行端 |
| --- | --- | --- |
| Windows | 目標支援；瀏覽器與版本待定 | 可規劃，尚未實測 |
| Linux | 目標支援；瀏覽器與版本待定 | 可規劃，尚未實測 |
| iOS | 響應式網頁；權限、錄音與背景限制需實測 | 不列入後端與模型執行端 |

macOS 尚未列入本次需求；若需要可另外納入相容性表。

## 2. 錄音能力驗證表

以下全部為未測試，不能視為支援承諾。即使 API 存在，也要確認取得的串流實際有音軌、音訊內容與可解碼格式。

| 能力 | Windows／待選瀏覽器 | Linux／待選瀏覽器 | iOS／待選瀏覽器 |
| --- | --- | --- | --- |
| 音檔上傳與轉錄 | 未測試 | 未測試 | 未測試 |
| 麥克風錄音 | 未測試 | 未測試 | 未測試 |
| 分頁音訊 | 未測試 | 未測試 | 未測試，不保證可用 |
| 整台電腦系統音訊 | 未測試 | 未測試 | 不列為保證功能 |
| 麥克風與分享音訊混合 | 待決／未測試 | 待決／未測試 | 待決／未測試 |
| 前景即時轉錄 | 未測試 | 未測試 | 未測試 |
| 鎖定螢幕／切換背景 | 未測試 | 未測試 | 不承諾持續錄音，需個別驗證 |

驗證記錄欄位：OS 與版本、瀏覽器版本、裝置、網址是否為安全來源、音訊來源、授權結果、MIME／編碼、時長、是否成功解碼、實際行為與日期。

系統音訊的選項不保證一定可用；也不能偷偷選取來源或略過授權。參考：[MDN getDisplayMedia](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getDisplayMedia)。

## 3. 本次開發電腦唯讀觀察（2026-11-02）

| 項目 | 觀察結果 | 限制 |
| --- | --- | --- |
| Bun | 1.3.12 | 尚未在本專案安裝依賴或建置 |
| Node.js | 22.19.0 | 不代表本系統必須依賴 Node 執行後端 |
| Python | PATH 指向 Python314 目錄 | py launcher 回報未列出 Python，需另外核對實際版本與執行路徑 |
| GPU | NVIDIA RTX 3050 Laptop，6144 MiB VRAM | 未測推論速度或可用 VRAM |
| NVIDIA driver | 621.01 | 不代表所需 CUDA／cuDNN 執行庫已齊全 |
| PyTorch | PATH 對應 Python 環境有 2.10.0+cu126 | 套件存在不代表 GPU 可正常使用；不直接沿用此全域環境 |
| faster-whisper／WhisperX／pyannote.audio | 該 Python 環境的 pip 未找到 | 不代表其他環境均未安裝 |
| FFmpeg | PATH 未找到 | 不能斷言電腦完全未安裝 |

以上是時間點觀察，後續安裝前應重新檢查。

## 4. 依賴分類（尚未定版）

| 分類 | 需求／候選方案 | 決策與驗證 |
| --- | --- | --- |
| 前端 | 已確認 React、TypeScript、Tailwind CSS、shadcn/ui | 建置工具、相容版本與必要 UI 元件另提清單 |
| 後端 | 已確認 Bun、TypeScript、SQLite | 優先評估 Bun 原生 SQLite；HTTP 框架、驗證、migration 待定 |
| 轉錄 | 指定 Large-V3；候選 faster-whisper | 確認 Python／CTranslate2／CUDA 相容性及原模型設定 |
| 講者與對齊 | 候選 WhisperX、pyannote.audio | 模型、授權、Token、語言支援與記憶體需確認 |
| 音訊工具 | 解碼、混音、格式轉換 | 是否需要 FFmpeg CLI 依採用流程確認，不一律要求 |
| 報告 AI | llama.cpp 接口 | 現階段不安裝；模型、API 與部署另議 |

faster-whisper 的 PyAV 帶有 FFmpeg 函式庫，但這不代表所有後續音訊工具都不需要 FFmpeg CLI；兩者應分開核對。參考：[faster-whisper](https://github.com/SYSTRAN/faster-whisper)、[WhisperX](https://github.com/m-bain/whisperX)。

不因現有 Python 3.14 就直接指定其為轉錄環境；先查候選套件的正式相容範圍，再選擇獨立虛擬環境。不改動現有全域 PyTorch。

## 5. 後續提供安裝指令的格式

每組安裝指令應附：用途、適用 OS／shell、執行目錄、固定或受控版本、寫入位置、下載量估計、驗證指令及移除方式。涉及模型條款或 Token 時，請使用者自行完成授權，不在聊天中貼出 Token。

JS／TS 依賴由 Bun 管理並保存 lockfile；Python 使用專屬虛擬環境及可重現的依賴檔。**本文件沒有可直接執行的安裝指令**，避免在版本與框架尚未確認前修改環境。

下列僅是日後重新檢查環境的唯讀 PowerShell 指令，不是安裝步驟：

```powershell
Get-Command bun,node,python,py,ffmpeg,nvidia-smi -ErrorAction SilentlyContinue
bun --version
node --version
python -B --version
python -B -m pip show torch faster-whisper whisperx pyannote.audio
nvidia-smi --query-gpu=name,memory.total,driver_version --format=csv,noheader
```

## 6. 模型效能驗證規劃

測試前固定：模型版本、量化／計算型別、語言、音訊編碼、測試音檔、講者數、轉錄／對齊／講者服務是否同時駐留。

記錄：首次載入時間、每段延遲、最終處理時間、即時係數（處理秒數／音訊秒數）、VRAM 峰值、RAM 峰值、轉錄錯誤與講者錯分情況。量化或 CPU 回退可能影響速度／品質，不未經確認自行更換模型或設定。

## 7. 部署待填

- 待填：只在本機、區域網路，或公開伺服器使用？
- 待填：後端執行平台、模型執行平台、儲存位置與容量。
- 待填：iOS 如何連線至後端、HTTPS／憑證信任如何處理。
- 待填：模型服務認證、備份、日誌保存及還原方式。

本階段未開放連接埠、修改防火牆、部署或啟動任何服務。
