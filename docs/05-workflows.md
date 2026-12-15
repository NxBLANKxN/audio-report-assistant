# 05 核心流程草案

所有圖表描述目標行為，不表示功能已實作。[需求規格](01-requirements.md) 與 [API 草案](03-architecture-api.md) 如有更動，本文件需同步檢查。

## 1. 音訊與轉錄活動流程

```mermaid
flowchart TD
    A[登入] --> B{音訊來源}
    B -->|上傳| C[選擇音檔]
    B -->|錄音| D[偵測能力並請求授權]
    D --> E{有可用音訊來源?}
    E -->|否| F[顯示原因及替代方式]
    E -->|是| G[開始錄音]
    G --> H{即時轉錄?}
    H -->|是| I[傳送有序音訊並顯示暫定文字]
    H -->|否| J[持續收集音訊]
    I --> K[停止並確認音訊完整]
    J --> K
    C --> L[驗證音訊內容與限制]
    K --> L
    L --> M{驗證成功?}
    M -->|否| N[回報失敗並保留可恢復資料]
    M -->|是| O[建立最終轉錄工作]
    O --> P[轉錄與講者區分]
    P --> Q{工作成功?}
    Q -->|否| R[保存錯誤狀態並提供重試入口]
    Q -->|是| S[保存最終時間區段與講者]
    S --> T[人工編輯與儲存]
    T --> U[匯出 TXT]
```

「可恢復資料」的保存期限與恢復程度尚待決定，不代表已承諾完整離線恢復。

## 2. 報告活動流程

```mermaid
flowchart TD
    A[選擇範本並建立報告] --> B[選擇性填寫內容]
    B --> C{選擇 AI 處理?}
    C -->|否| D[儲存或直接匯出 Markdown]
    C -->|是| E{AI 已設定且逐字稿非空?}
    E -->|否| F[顯示原因並保留報告]
    F --> D
    E -->|是| G[建立來源與原稿快照]
    G --> H[產生或修訂候選稿]
    H --> I{成功?}
    I -->|否| J[保留原稿並回報錯誤]
    J --> D
    I -->|是| K[預覽候選稿]
    K --> L{使用者選擇套用?}
    L -->|否| D
    L -->|是| M{報告 revision 一致?}
    M -->|否| N[提示衝突並保留雙方內容]
    N --> K
    M -->|是| O[更新並儲存報告]
    O --> D
```

沒有填寫內容且不選 AI 時，D 匯出的是保留標題與章節的空白範本報告。

## 3. 檔案轉錄循序圖

```mermaid
sequenceDiagram
    actor U as 使用者
    participant W as 網頁
    participant A as Bun API
    participant S as SQLite與檔案儲存
    participant T as 轉錄服務
    U->>W: 選擇並送出音檔
    W->>A: 上傳音檔
    A->>A: 驗證登入、大小與媒體內容
    A->>S: 保存音訊與錄音資料
    A-->>W: 錄音識別碼
    W->>A: 建立轉錄工作
    A->>S: 保存 queued 工作
    A-->>W: 202 jobId
    A->>T: 非同步提交受控音訊來源
    T-->>A: 區段、講者與模型資訊／錯誤
    alt 成功
        A->>S: 交易保存最終逐字稿與成功狀態
    else 失敗
        A->>S: 保存失敗狀態與安全錯誤碼
    end
    W->>A: 查詢工作狀態
    A->>A: 驗證工作所有權
    A-->>W: 狀態及結果參照
```

## 4. AI 修訂循序圖

```mermaid
sequenceDiagram
    actor U as 使用者
    participant W as 網頁
    participant A as Bun API
    participant D as SQLite
    participant L as 報告生成接口
    U->>W: 選擇 AI 產生／修訂
    W->>A: 提交報告識別碼與 revision
    A->>A: 驗證所有權、設定與來源內容
    alt AI 未設定
        A-->>W: 503 AI_NOT_CONFIGURED
        W-->>U: 保留原稿，允許手動編輯與匯出
    else 可處理
        A->>D: 保存輸入快照與工作
        A-->>W: 202 jobId
        A->>L: 逐字稿、範本與原稿快照
        L-->>A: 候選 Markdown 或錯誤
        A->>D: 保存工作結果，不覆蓋原稿
        W->>A: 查詢候選稿
        A-->>W: 候選稿與來源 revision
        U->>W: 預覽並選擇套用
        W->>A: 套用 jobId 與預期 revision
        A->>D: 比對 revision 並更新
        A-->>W: 成功或 409 衝突
    end
```

## 5. 請使用者檢查

- 待填：錄音完成後是否一律自動進行最終轉錄？
- 待填：上傳成功後是否自動開始轉錄，或需按下按鈕？
- 待填：AI 候選稿的「預覽後套用」是否符合期望？
- 待填：哪一些失敗需要重試按鈕？重試是否需人工確認？
