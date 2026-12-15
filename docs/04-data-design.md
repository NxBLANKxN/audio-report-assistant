# 04 資料設計草案

狀態：本文件描述整體目標資料設計。第一階段已建立 users、sessions、templates、reports 的 migration；錄音、逐字稿及 jobs 尚未實作。實際範圍與驗證見 [第一階段實作](09-implementation.md)。

schema 2 已加入 transcription_records 與 reports.record_id，保存紀錄、手動文字及步驟；這不是下列目標設計中的音訊 recordings 表或講者／時間區段。詳見 [新版流程與升級](10-record-workflow.md)。

## 1. ERD

```mermaid
erDiagram
    USERS ||--o{ SESSIONS : owns
    USERS ||--o{ RECORDINGS : owns
    USERS ||--o{ TEMPLATES : owns
    USERS ||--o{ REPORTS : owns
    USERS ||--o{ JOBS : owns
    RECORDINGS ||--o| TRANSCRIPTS : has
    TRANSCRIPTS ||--o{ SPEAKERS : contains
    TRANSCRIPTS ||--o{ SEGMENTS : contains
    SPEAKERS o|--o{ SEGMENTS : labels
    TEMPLATES |o--o{ REPORTS : originates
    RECORDINGS |o--o{ REPORTS : references
    RECORDINGS |o--o{ JOBS : references
    REPORTS |o--o{ JOBS : references
```

每個錄音第一版先有一份目前逐字稿；多版本歷史保留待決。報告保存來源快照，因此不依賴原範本永遠存在。圖中可選關聯不等同已核准刪除規則。

## 2. 資料字典

共同欄位草案：文字識別碼 `id`、UTC `created_at`／`updated_at`；可編輯資源用整數 `revision` 偵測衝突。

| 資料表 | 主要欄位 | 驗證與責任 |
| --- | --- | --- |
| users | id、login_id、password_hash、created_at | login_id 唯一；帳號形式與大小寫規則待決；不存明文密碼 |
| sessions | id、user_id、token_hash、expires_at、created_at | 保存 Session token 的雜湊；登出／到期後失效 |
| recordings | id、user_id、title、storage_key、source_type、mime_type、size_bytes、duration_ms、status、created_at、updated_at | source_type 區分 upload／microphone／tab／system／mixed；storage_key 非使用者路徑 |
| transcripts | id、recording_id、revision、language、model_info_json、created_at、updated_at | recording_id 唯一；最終結果與即時暫定文字不混用 |
| speakers | id、transcript_id、speaker_key、display_name | 講者識別限單份逐字稿；不代表跨錄音的同一真人 |
| segments | id、transcript_id、speaker_id、position、start_ms、end_ms、text | 依 position 排序；speaker_id 可空代表未知 |
| templates | id、user_id、name、description、sections_json、revision、created_at、updated_at | sections_json 需依結構驗證，不是任意無驗證 JSON |
| reports | id、user_id、recording_id、template_id、title、template_snapshot_json、content_markdown、revision、created_at、updated_at | 來源可選規則待決；建立時保留範本章節與生成要求快照 |
| jobs | id、user_id、kind、recording_id、report_id、status、input_snapshot_json、result_json、error_code、created_at、started_at、finished_at | kind 為 transcription／report_generation；result_json 可存候選稿，不能直接取代報告 |

`sections_json` 草案：有序陣列，每個章節含穩定 `key`、`heading`、`defaultContentMarkdown`、`generationInstruction`。第一版建議不做任意巢狀版面。

報告的 `content_markdown` 是完整可編輯正文，建立時由範本標題與預填正文組成。後續修改範本不自動重寫既有報告。AI 工作使用當時快照；匯出只輸出正文，不輸出生成指示或工作機密。

## 3. 一致性規則

1. 所有資源的使用者必須一致，包括報告來源錄音、範本與工作的關聯。
2. SQLite 外鍵、交易與唯一約束須明確啟用／驗證，不只依賴前端檢查。
3. `0 ≤ start_ms ≤ end_ms`；與總時長比較需容許經確認的解碼／對齊誤差。重疊說話可有時間重疊，不強制所有區段互斥。
4. segment 的 speaker 必須屬於同一 transcript；逐字稿儲存以交易更新，避免只寫入部分區段。
5. 成功報告 AI 工作必須有候選稿；套用時檢查報告與來源 revision，避免覆蓋新編輯。
6. JSON 快照可能包含私人逐字稿，存取、刪除與保存政策須與原始資料一併考量。
7. 音訊保存與 SQLite 不是同一交易：先存暫存檔、驗證後定稿；失敗與孤立檔案清理流程待實作規劃。
8. 金鑰、Hugging Face Token 及模型服務密碼不放在上述業務表或工作快照。

## 4. 刪除與保存政策（待確認）

| 操作 | 草案行為 | 待決內容 |
| --- | --- | --- |
| 刪除範本 | 既有報告保留範本快照，來源關聯可設為空 | 是否需要軟刪除 |
| 刪除報告 | 不影響原範本、音訊、逐字稿 | 候選稿與工作快照是否同步清除 |
| 刪除逐字稿 | 保留音訊，先阻止進行中的相關 AI 工作 | 既有報告與來源快照保留政策 |
| 刪除錄音 | 尚未定案，不預設連動刪除 | 音檔、逐字稿、報告、快照與工作如何處理 |
| 帳號刪除 | 第一版未納入功能 | 若加入，須另定完整清除與備份政策 |

備份需包含 SQLite 與私有音訊的相容時間點；SQLite 備份方式、保存天數、容量上限及還原演練待填，不能直接把單一資料庫檔複製視為完成備份驗證。
