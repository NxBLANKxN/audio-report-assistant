# 逐字稿的自動講者標記

## 安裝與啟用

在專案根目錄使用與後端 `TRANSCRIPTION_PYTHON` 相同的 Python 3.12 環境。以下為 Windows PowerShell 指令，已有虛擬環境時可直接安裝相依套件。

```powershell
if (!(Test-Path .venv)) { py -3.12 -m venv .venv }
.\.venv\Scripts\python.exe -m pip install -r requirements-speakers.txt
.\.venv\Scripts\python.exe scripts/setup_speakers.py
```

Linux 上使用 `.venv/bin/python`。安裝程式會從 [sherpa-onnx 分段模型](https://github.com/k2-fsa/sherpa-onnx/releases/tag/speaker-segmentation-models)及 [sherpa-onnx 講者向量模型](https://github.com/k2-fsa/sherpa-onnx/releases/tag/speaker-recongition-models)下載公開檔案，檢查 SHA-256 後存入 `data/models/diarization/`。已通過檢查的模型不會重複下載。離線部署時可先在連網電腦執行安裝，保留授權檔並複製整個模型目錄。模型權重不隨原始碼提供。

| 本機檔案 | 上游模型 |
|---|---|
| `segmentation.onnx` | sherpa-onnx-pyannote-segmentation-3-0，封存檔內的 model.onnx |
| `embedding.onnx` | 3dspeaker_speech_eres2net_base_sv_zh-cn_3dspeaker_16k.onnx |

預設使用 CPU，模型裝好後重新啟動 API。若自訂位置，請將 `scripts/setup_speakers.py --model-dir` 的路徑與 `.env` 的 `SPEAKER_MODEL_DIR` 設為同一目錄。`SPEAKER_ENABLED=false` 可關閉分析，保留手動標記。語音轉文字仍依 README 的 Faster-Whisper 步驟安裝。

## 操作

1. 錄音或上傳音檔，完成批次或即時轉錄，在第三步套用轉錄結果。需要有時間區段的逐字稿，純文字沒有音檔定位資料。
2. 在「自動區分講者」選擇自動估計或指定 1 至 8 人，按「分析講者」。知道人數時可以指定，模型仍可能因發言過短或重疊而漏掉部分人。
3. 對照代表片段、回聽並確認各組是否屬於同一人，必要時修改「講者 A」等代稱。代稱僅在這一次分析中有效，系統不推測真實姓名。
4. 選擇套用或放棄。預設只填空白，選取覆蓋才會替換已填欄位。模型無法判斷的區段保留原有標記。套用後仍可以逐段調整，再按「儲存草稿」或「確認並繼續」。
5. 下載已儲存的 TXT，確認時間和講者。改用全文編輯並儲存會移除分段資料。

## 資料與限制

- 後端核對帳號、紀錄版本及音檔來源。講者分析程序只讀取本機音檔、區段時間、模型路徑與指定人數，不需要 API 金鑰，不會另存聲紋或上傳音訊。之後若使用 AI 報告整理，請另外留意該服務的文字傳送範圍。
- 音檔逐塊解碼成 16 kHz 單聲道，相鄰檔案之間補一秒空白，整筆一次分群，讓同一人在不同音段能獲分配相同代稱。結果對齊既有時間區段，不拆句、不改文字。一段只標一位，兩人同時說話或中途換人時請人工核對。
- 每段選取發言重疊時間最長的群組。若重疊不足 0.1 秒、少於該段長度的 20%，或次高者達第一名的 80%，則不指定講者。若所有區段都不明確，系統會提示改用手動標記。
- 一次分析最多 1,000 個相關音檔，總長 60 分鐘，逐字稿最多 100,000 段。分析須在記憶體中合併音訊並執行推論，實際耗時依硬體而異。若超過 `SPEAKER_TIMEOUT_MS`（預設 210,000 毫秒）請縮短錄音或拆分會議。分析失敗不會改寫原逐字稿。

## 重現測試

一般 Python 單元測試不下載模型。若要驗證實際推論，先安裝上述模型及支援 Flite 的 FFmpeg，再執行下列指令。

```powershell
$env:SPEAKER_MODEL_DIR = "data/models/diarization"
.\.venv\Scripts\python.exe -B -m unittest discover -s workers/transcription -p "test_diarize.py" -v
```

測試使用兩種英語合成聲線，依 A、B、A 的順序建立三個暫存 WAV，檢查不同檔案能否辨認出相同講者。測試沒有評估中文多人會議的辨識準確率。正式驗收建議再用經同意的短中文錄音比對人數、切換位置、重疊發言及人工校正後的 TXT。
