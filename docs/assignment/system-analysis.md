# AI助理系統軟體需求規格書（SRS）

| 文件資訊           | 內容                                                           |
| ------------------ | -------------------------------------------------------------- |
| 課程               | 系統分析與設計                                                 |
| 學校／系級／班級   | 待填                                                           |
| 學號／姓名／組員   | 待填                                                           |
| 授課教師／繳交日期 | 待填                                                           |
| 文件版本／整理日期 | 草稿 1.1／2026-11-04（Asia/Taipei）                            |
| 基準               | 目前網頁、應用程式碼與 schema 6 遷移檔；不代表個人資料庫已升級 |

本規格書供使用者、授課教師與驗收人員閱讀。前兩章說明用途與操作流程，第 3 章說明各功能應有的行為，第 4、5 章記錄需求演進與驗收依據。功能狀態分為已實作、介面預留、規劃與待驗證。

## 1. 簡介

### 1.1 系統目的和範圍

課堂、會議或訪談結束後，使用者常需要從長時間錄音中找回一段解釋、核對一項決議，或整理可供交付的文字。AI助理系統提供個人網頁工作區，讓使用者把同一場活動的多段錄音、逐字稿與報告集中在一筆紀錄中，減少反覆播放與手動抄寫的時間。每個帳號可管理自己的紀錄、音檔、範本及報告。

使用者可在瀏覽器錄音或上傳音檔，選擇錄音時顯示即時轉錄文字，或在音檔保存後開始批次轉錄。取得繁體中文逐字稿後，可依時間區段回聽，修正辨識文字與講者標記，再下載已儲存的 TXT。需要交付報告時，可選擇自訂範本、編輯正文並下載 Markdown，也可選用「AI 報告整理」，讓系統依逐字稿、範本和已有內容整理草稿，由使用者查看後決定是否套用。整理功能無法使用時，手動編輯、儲存與匯出仍可進行。

本版交付範圍為個人網頁操作及 TXT、Markdown 匯出。團隊共享、管理員後台、第三方登入、付款、原生 App、PDF／DOCX 匯出及自動講者辨識屬範圍外項目。錄音與分享音訊的使用條件見第 2.3 節，AI 報告整理的實作與驗收進度見第 5.2 節。

### 1.2 名詞定義、縮寫

| 名詞／縮寫        | 定義                                                                       |
| ----------------- | -------------------------------------------------------------------------- |
| 轉錄紀錄          | 一次整理工作的主要資源，包含標題、錄音清單、逐字稿、流程步驟與可選報告關聯 |
| 音段／音檔        | 清單中的一個完整錄音或上傳檔；一筆轉錄紀錄可包含多個音段                   |
| 傳輸區塊          | 錄音保存或即時傳送時的技術分塊，不等於逐字稿時間區段，也不保證可獨立播放   |
| 逐字稿區段        | 指向一個音檔，含起訖秒數、文字與可空的講者標記                             |
| 即時逐字稿        | 錄音時以短窗口反覆辨識的近即時結果；尾段可修訂，不代表每個字立即出現       |
| 範本快照          | 報告建立當時的範本副本；後續修改或刪除範本不會重寫既有報告                 |
| AI 整理草稿 | 系統依逐字稿、範本和現有正文整理出的報告草稿，供使用者查看並選擇套用。 |
| ASR／PCM          | 語音辨識／脈衝編碼音訊；即時傳輸採 16 kHz、單聲道、PCM16                   |
| API／tRPC         | 軟體呼叫介面／TypeScript 型別化遠端程序呼叫框架                            |
| Session／revision | 登入會話／樂觀鎖定版本號，用來防止舊畫面覆蓋新資料                         |
| SQLite／ERD       | 嵌入式關聯資料庫／實體關聯圖                                               |
| UML／SD           | 統一塑模語言／循序圖（Sequence Diagram）                                   |
| GPU／VRAM／CUDA   | 圖形處理器／顯示記憶體／NVIDIA GPU 運算平台                                |
| TXT／Markdown     | 純文字逐字稿格式／以文字標記表達報告結構的格式                             |

### 1.3 系統架構圖和概觀

![AI助理系統架構圖](diagrams/architecture-user.png)

*圖 1　AI助理系統架構圖*

本系統依圖分成七個層級。使用者透過瀏覽器操作前端，前端將需由後端處理的請求送往 API，後端再交由對應的服務處理。資料存取層依資料類型讀寫儲存媒介，運行環境則提供各元件執行所需的資源。

| 層級 | 職責 |
| --- | --- |
| **訪問層** | 使用者透過行動裝置或個人電腦的瀏覽器存取系統，進行錄音、音檔上傳、逐字稿編輯及報告匯出。 |
| **展示層** | React 呈現操作畫面，Web Audio 處理音訊擷取與混音。前端管理頁面切換、表單與工作狀態，並透過 tRPC 或 HTTP 傳送請求。圖中的 State／Router 對應目前的前端狀態與頁面切換邏輯。 |
| **介面層** | 圖中的 API 閘道是系統後端的統一入口，由 Bun 提供 tRPC 程序與 HTTP 檔案端點，負責請求驗證、登入檢查及分派。 |
| **服務層** | 依操作分工執行使用者認證、音檔管理、紀錄與範本管理、語音轉錄與報告處理。語音轉錄支援批次和即時模式，並轉換為繁體中文。報告可依範本建立、手動編輯及匯出。圖中的「報告生成」涵蓋依範本建立報告及選用 AI 報告整理。 |
| **資料存取層** | 處理使用者資料、音檔資料、轉錄紀錄、工作狀態、範本與報告的讀寫。此層表達資料存取責任，程式中的相關查詢與交易由對應的後端服務執行。 |
| **資料儲存層** | IndexedDB 由展示層直接使用，在使用者瀏覽器內暫存錄音區塊。SQLite 保存帳號、音檔資訊、紀錄、工作狀態、範本與報告等結構化資料。File System 保存音檔本身。 |
| **運行環境** | 目前前後端及 Python 語音轉錄程序可在本機執行。伺服器是後續部署選項，遠端瀏覽器可透過 HTTPS 存取部署後的服務。 |

圖中的箭頭表示各層在整體架構中的排列與責任關係。實際執行時，瀏覽器可直接讀寫 IndexedDB，後端服務則讀寫 SQLite 與私有音檔目錄。外部 LLM 報告服務位於系統責任邊界之外。應用程式透過服務介面提出整理請求，並負責顯示候選稿及處理套用。

<details>
<summary>七層架構的 Mermaid 文字版</summary>

```mermaid
flowchart TB
    A["訪問層<br/>行動裝置、個人電腦"]
    B["展示層<br/>React、Web Audio、狀態與頁面切換、tRPC／HTTP"]
    C["介面層<br/>API 閘道"]
    D["服務層<br/>使用者認證、音檔管理、紀錄與範本管理、語音轉錄、報告生成"]
    E["資料存取層<br/>使用者資料、音檔資料、轉錄紀錄、工作狀態、範本資料、報告資料"]
    F["資料儲存層<br/>IndexedDB、SQLite、File System"]
    G["運行環境<br/>本機、伺服器"]
    A --> B --> C --> D --> E --> F --> G
```

</details>

## 2. 系統整體性描述

### 2.1 產品角度和功能

使用者可以從「轉錄紀錄」完成錄音到匯出的流程，也可以從「報告範本」管理常用章節，或從「所有報告」重新開啟已保存的報告。

| 步驟 | 使用者操作 | 系統回應 |
| --- | --- | --- |
| 1. 建立紀錄 | 輸入標題或開啟已有紀錄。 | 顯示紀錄及目前步驟。遇到同名時提供覆蓋或附編號的選項。 |
| 2. 選擇音訊來源 | 錄音、上傳音檔，或選擇手動輸入。 | 顯示音檔及儲存狀態。選擇即時轉錄時，錄音中會顯示文字。 |
| 3. 確認逐字稿 | 套用辨識結果、回聽與校正，或明確略過。 | 保存確認結果，並提供已儲存內容的 TXT 下載。 |
| 4. 選擇範本 | 選擇已有範本，或先前往範本管理建立。 | 依所選範本建立報告。 |
| 5. 編輯報告 | 手動修改標題與正文，或選擇「AI 報告整理」。 | 系統儲存手動編輯的內容。使用 AI 整理時，系統顯示草稿供使用者確認。 |
| 6. 匯出報告 | 確認內容並下載。 | 下載已儲存的 Markdown。 |

例如訪談結束後，使用者可以上傳音檔並開始批次轉錄。套用結果後，回聽有疑問的段落，確認逐字稿，再選用訪談範本整理報告。

### 2.2 系統使用者

| 角色             | 能力與前提                                                          |
| ---------------- | ------------------------------------------------------------------- |
| 未登入訪客       | 註冊及登入，無權取得私人錄音或報告                                  |
| 已登入使用者 | 管理自己的紀錄、音檔、範本與報告，並依需要使用即時轉錄與 AI 報告整理。 |
| 外部 LLM 報告服務 | 位於 AI助理系統邊界之外的獨立系統。接收報告整理所需的文字資料，回傳候選稿或處理失敗結果。 |

沒有團隊、審核者或管理員角色。使用者不需理解模型推論參數，但需授予必要收音權限並校正辨識結果。

### 2.3 系統限制和假設

| 使用情境 | 使用者需要知道的條件 |
| --- | --- |
| 麥克風與分享音訊 | 需要瀏覽器授權，可分享的來源依裝置、瀏覽器與作業系統而異。來源無法使用時，可以更換來源或改為上傳音檔。 |
| 行動裝置與遠端使用 | 手機透過瀏覽器操作。跨裝置連線需要可存取的 HTTPS 部署。iOS 的系統音訊、背景錄音及鎖屏行為待驗收。 |
| 即時與批次轉錄 | 兩種模式共用同一個 GPU 工作資源。資源忙碌時，須等候目前工作結束再開始。 |
| 轉錄品質 | 建議回聽專有名詞及多人同時說話的段落。講者標記由使用者填寫。 |
| 錄音中斷 | 可嘗試恢復或重試已保存的區塊。可恢復範圍取決於中斷前已保存的音訊。 |
| AI 報告整理 | 使用者可依需要啟用。整理功能無法使用時，仍可手動建立、編輯、儲存及匯出報告。 |

## 3. 需求詳述說明

### 3.1 使用者與系統的介面需求

#### 3.1.1 使用者介面

下表依使用者看到的畫面整理，說明入口、可執行的操作，以及完成或失敗時會看到的資訊。

| UI ID | 現有畫面／位置             | 輸入與操作                                                                 | 顯示／輸出及例外                                                |
| ----- | -------------------------- | -------------------------------------------------------------------------- | --------------------------------------------------------------- |
| UI-01 | 登入／註冊                 | 使用者名稱、密碼，切換登入與註冊                                           | 驗證錯誤、重複名稱、登入失敗                                    |
| UI-02 | 主導覽                     | 轉錄紀錄、報告範本、所有報告、登出                                         | 使用者名稱、未儲存離開提示                                      |
| UI-03 | 轉錄紀錄清單與建立入口     | 建立、選取、改名、刪除、同名處理                                           | 更新時間、紀錄狀態；沒有額外獨立第一步頁                        |
| UI-04 | 第二步：音訊來源           | 裝置選擇、麥克風／系統收音、音質、錄音、上傳、即時開關                     | 計時、音量、暫存與音檔清單、播放、重試、刪除、即時文字          |
| UI-05 | 第三步：確認逐字稿         | 開始／取消批次轉錄、套用即時／批次結果、內容與講者編輯、區段播放、全文編輯 | 進度、繁體預覽、來源與時間戳記、草稿／確認、TXT；無原始辨識檢視 |
| UI-06 | 第四步：選擇範本           | 選擇既有範本、前往範本管理、建立報告                                       | 範本說明、章節；未確認逐字稿時阻擋或要求明確略過                |
| UI-07 | 第五步／所有報告中的編輯區 | 標題、Markdown 正文、儲存、刪除、前往匯出                                  | 範本快照、版本衝突、同名覆蓋／編號                              |
| UI-08 | 報告編輯頁的 AI 報告整理區塊 | 設定整理服務網址、開始整理、查看草稿並選擇是否套用。 | 顯示網址格式、整理結果或失敗原因。 |
| UI-09 | 第六步／報告匯出區         | 下載 Markdown、返回編輯                                                    | 下載狀態；下載不觸發 AI                                         |
| UI-10 | 報告範本管理               | 新增、選取、編輯、刪除；章節、預填內容與生成要求                           | 儲存狀態與衝突；不新增匯入 Word 的介面                          |
| UI-11 | 所有報告                   | 清單選取、編輯、匯出                                                       | 可開啟已與原紀錄解除關聯的報告                                  |

介面採繁體中文、React、Tailwind CSS 與 shadcn/ui。按鈕應有可辨識名稱，忙碌時避免重複提交。手機排版與鍵盤操作列入人工驗收，不宣稱所有裝置已通過。

#### 3.1.2 硬體介面

本節不適用。錄音與播放由瀏覽器提供裝置存取，專用硬體介面無需定義。收音裝置的權限與相容性條件見第 2.3 節。

#### 3.1.3 軟體介面

| 介接對象 | 交換內容與要求 |
| --- | --- |
| 瀏覽器媒體與儲存服務 | 應用程式透過瀏覽器取得經使用者授權的音訊，並使用瀏覽器本機儲存保存待上傳的錄音區塊。若瀏覽器拒絕權限或來源不可用，系統應提示使用者更換來源或改為上傳音檔。 |
| 外部報告整理服務 | 使用者選擇「AI 報告整理」後，系統送出逐字稿、範本與現有正文，並接收整理草稿或錯誤結果。草稿由使用者確認後才套用。服務不可用時，手動編輯、儲存及匯出仍可進行。外部服務的認證及欄位格式須依介接契約確認。 |

#### 3.1.4 溝通介面

| 通訊對象 | 通訊要求 |
| --- | --- |
| 瀏覽器與應用程式服務 | 部署時使用 HTTPS，本機開發可使用 localhost 上的 HTTP。一般操作交換 JSON 訊息，音檔上傳與下載傳輸檔案內容。私人資料的讀寫與下載應驗證登入及資源權限。 |
| 應用程式服務與外部報告整理服務 | 後端透過設定的 HTTP／HTTPS 服務網址送出整理請求並接收回覆。連線失敗、逾時或回覆格式不符時，系統應提示原因並保留原稿。 |

### 3.2 功能性需求

#### 3.2.1 事件表

| 參與者（Actor） | 事件描述（Description） | 使用案例（功能）（UC） | 活動（Activity） |
| --- | --- | --- | --- |
| 使用者 | 送出註冊或登入資料。 | UC-01 帳號註冊、登入與登出 | 1. 驗證帳號資料<br>2. 成功後進入工作區，失敗時顯示原因 |
| 使用者 | 選擇登出。 | UC-01 帳號註冊、登入與登出 | 1. 結束登入狀態<br>2. 回到登入頁 |
| 使用者 | 建立、開啟、改名或確認刪除紀錄。 | UC-02 建立與管理轉錄紀錄 | 1. 檢查存取權限<br>2. 執行選定操作<br>3. 更新紀錄清單 |
| 使用者 | 選擇錄音來源，或選擇要上傳的音檔。 | UC-03 採集、保存與管理音檔 | 1. 取得音訊或接收上傳檔案<br>2. 保存音檔並顯示進度 |
| 使用者 | 停止錄音、重試保存、播放或刪除音檔。 | UC-03 採集、保存與管理音檔 | 1. 依操作完成保存、重試、播放或刪除<br>2. 更新音檔狀態 |
| 使用者 | 選擇即時轉錄，或啟動批次轉錄。 | UC-04 批次或即時轉錄 | 1. 啟動選定的轉錄模式<br>2. 顯示即時文字或批次進度 |
| 轉錄服務 | 轉錄取得文字區段、完成或失敗。 | UC-04 批次或即時轉錄 | 1. 更新轉錄工作狀態<br>2. 顯示辨識結果或錯誤 |
| 使用者 | 回聽區段、修正並儲存文字，或下載逐字稿。 | UC-05 校正、回聽與匯出逐字稿 | 1. 播放指定區段<br>2. 儲存修正內容或依請求匯出 TXT |
| 使用者 | 新增、編輯、刪除或選用範本。 | UC-06 管理與選用報告範本 | 1. 儲存範本異動或讀取所選範本<br>2. 更新範本清單或帶入所選範本 |
| 使用者 | 依範本建立報告，或送出修改後的標題與正文。 | UC-07 手動建立與編輯報告 | 1. 依範本建立報告或儲存修改<br>2. 顯示結果或衝突提示 |
| 使用者 | 選擇「AI 報告整理」。 | UC-08 AI 報告整理 | 1. 提交報告整理請求<br>2. 顯示處理狀態 |
| 外部報告整理服務 | 回傳整理草稿或錯誤。 | UC-08 AI 報告整理 | 1. 檢查回覆並顯示草稿<br>2. 失敗時提示原因並保留原稿 |
| 使用者 | 確認套用 AI 整理草稿。 | UC-08 AI 報告整理 | 1. 檢查報告版本<br>2. 版本一致時儲存套用結果 |
| 使用者 | 選擇匯出或確認刪除報告。 | UC-09 匯出或刪除報告 | 1. 依選項匯出或刪除報告<br>2. 提供 Markdown 或更新關聯紀錄 |

#### 3.2.2 使用案例圖與活動圖

![使用案例圖](diagrams/use-cases.png)

向量版本：[use-cases.svg](diagrams/use-cases.svg)。

圖中九個用例的編號與名稱直接對應事件表。同一用例涵蓋的多項事件集中在同一個橢圓中。圖與事件表統一以「使用者」表示操作角色。UC-01 的劇情表說明何時可註冊、登入或登出。轉錄服務在事件表中是系統內部的事件來源，外部報告整理服務則是 UC-08 的外部參與者。

可編輯原始檔見 [use-cases.puml](diagrams/use-cases.puml)。實作進度見第 5.2 節。

![使用者與系統活動泳道圖](diagrams/workflow.png)

<details>
<summary>活動圖文字版</summary>

```mermaid
flowchart TB
    subgraph USER[使用者]
      START((開始))
      LOGIN[輸入帳號與密碼]
      SOURCE{建立或開啟紀錄後選擇來源}
      AUDIO[錄音或上傳音檔]
      REVIEW[校正轉錄結果或手動輸入]
      REPORT[選擇範本並編輯報告]
      AI{使用 AI 報告整理?}
      CONFIRM[有草稿時查看並決定是否套用]
      EXPORT[確認報告並選擇匯出]
      END((結束))
    end
    subgraph SYSTEM[AI助理系統]
      AUTH[驗證登入並顯示紀錄清單]
      TRANS[保存音檔及處理即時或批次轉錄]
      SAVE_TEXT[儲存逐字稿]
      DRAFT[取得整理草稿或提示失敗]
      SAVE_REPORT[儲存報告並提供 Markdown]
    end
    START --> LOGIN --> AUTH --> SOURCE
    SOURCE -->|錄音或上傳| AUDIO --> TRANS --> REVIEW
    SOURCE -->|手動輸入| REVIEW
    REVIEW --> SAVE_TEXT --> REPORT --> AI
    AI -->|是| DRAFT --> CONFIRM --> EXPORT
    AI -->|否| EXPORT
    EXPORT --> SAVE_REPORT --> END
```

</details>

活動泳道圖呈現從建立紀錄到匯出報告的主要操作。轉錄失敗時可重試或手動輸入，詳細流程見 UC-04。AI 報告整理屬選用流程，失敗時保留原稿，詳見 UC-08。可編輯的泳道原始檔見 [workflow.puml](diagrams/workflow.puml)。

#### 3.2.3 案例 1：帳號註冊、登入與登出（UC-01）

##### 3.2.3.1 劇情描述（Table）

| 項目             | 描述                                                                                                                                                                                         |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 使用案例編號 | UC-01 |
| 主要／次要參與者 | 未登入訪客／已登入使用者                                                                                                                                                                     |
| 對應介面         | UI-01、02                                                                                                                                                                                    |
| 前置條件         | 註冊／登入時可連線至 API；登出時已有 Session。                                                                                                                                               |
| 觸發事件         | 使用者提交帳密或按登出。                                                                                                                                                                     |
| 正常劇情 | 輸入帳密並送出。註冊或登入成功後進入自己的工作區，使用完畢可登出。 |
| 替代／例外劇情 | 名稱重複或帳密錯誤時，畫面顯示原因，使用者可修正後重試。 |
| 後置條件         | 成功登入只可操作自己的資源；失敗不建立有效新會話。                                                                                                                                           |
| 實作與驗證狀態   | 已實作；正式瀏覽器登入與登出驗收待補記錄。                                                                                                                                                   |

##### 3.2.3.2 流程描述（循序圖，SD）

```mermaid
sequenceDiagram
    actor U as 使用者
    participant W as 登入網頁
    participant A as tRPC與AuthService
    participant D as SQLite
    U->>W: 提交註冊或登入
    W->>A: auth.register或auth.login
    A->>A: 格式與可信來源檢查
    A->>D: 查詢帳號
    alt 註冊且名稱可用
      A->>A: Argon2id雜湊
      A->>D: 新增使用者
    else 登入
      A->>A: 驗證密碼雜湊
    end
    alt 通過驗證
      A->>D: 保存Session token雜湊與期限
      A-->>W: 使用者與HttpOnly Cookie
      W-->>U: 顯示紀錄清單
    else 失敗
      A-->>W: 安全錯誤訊息
    end
    U->>W: 登出
    W->>A: auth.logout
    A->>D: 刪除Session
    A-->>W: 清除Cookie
    W-->>U: 回登入頁
```

#### 3.2.4 案例 2：建立與管理轉錄紀錄（UC-02）

##### 3.2.4.1 劇情描述（Table）

| 項目             | 描述                                                                                                                                             |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| 使用案例編號 | UC-02 |
| 主要／次要參與者 | 已登入使用者                                                                                                                                     |
| 對應介面         | UI-03                                                                                                                                            |
| 前置條件         | 登入有效，改名或刪除時擁有該紀錄與目前 revision。                                                                                                |
| 觸發事件         | 從轉錄紀錄清單新增、開啟、改名或刪除。                                                                                                           |
| 正常劇情 | 在轉錄紀錄清單新增標題，建立後選擇音訊來源。回到清單可重新開啟、改名或刪除。 |
| 替代／例外劇情 | 同名時可選擇覆蓋或附編號。紀錄已有更新時，畫面提示重新載入。 |
| 後置條件         | 成功結果只屬目前使用者；刪除的紀錄及依存音訊／工作不可再查詢。                                                                                   |
| 實作與驗證狀態   | 已實作；同名與版本保護已有回歸測試。                                                                                                             |

##### 3.2.4.2 流程描述（循序圖，SD）

```mermaid
sequenceDiagram
    actor U as 使用者
    participant W as 紀錄清單
    participant A as tRPC與RecordService
    participant D as SQLite
    U->>W: 建立或改名紀錄
    W->>A: records.create或records.update
    A->>D: 檢查所有權與同名
    alt 同名且尚未選擇
      A-->>W: 名稱衝突與選項
      W-->>U: 覆蓋或附編號
      U->>W: 明確選擇
      W->>A: 重送操作與衝突處理選擇
    end
    A->>D: 交易檢查revision並建立或更新
    A-->>W: 新版紀錄
    W-->>U: 清單與對應步驟
    opt 刪除紀錄
      U->>W: 確認刪除
      W->>A: records.delete與revision
      A->>D: 解除報告關聯並刪除依存資料
      A-->>W: 刪除結果
    end
```

#### 3.2.5 案例 3：採集、保存與管理音檔（UC-03）

##### 3.2.5.1 劇情描述（Table）

| 項目             | 描述                                                                                                                                                                                            |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 使用案例編號 | UC-03 |
| 主要／次要參與者 | 已登入使用者                                                                                                                                                                                    |
| 對應介面         | UI-04                                                                                                                                                                                           |
| 前置條件         | 擁有紀錄；錄音需要可用裝置與瀏覽器媒體能力。                                                                                                                                                    |
| 觸發事件         | 新增錄音、選擇音檔、重試保存或刪除音段。                                                                                                                                                        |
| 正常劇情 | 選擇麥克風或分享音訊後錄音，也可直接上傳音檔。保存完成的音檔出現在清單，可播放或刪除。 |
| 替代／例外劇情 | 權限或來源不可用時，可更換來源或上傳音檔。中斷時可嘗試重試已暫存的部分。 |
| 後置條件         | 成功音檔可受保護播放；來源變更使舊逐字稿待確認並清除失效時間區段。                                                                                                                              |
| 實作與驗證狀態   | 已實作；本機錄音有使用者先前回饋，iOS／背景等能力仍待逐項驗收。                                                                                                                                 |

##### 3.2.5.2 流程描述（循序圖，SD）

```mermaid
sequenceDiagram
    actor U as 使用者
    participant W as 錄音頁與MediaRecorder
    participant L as IndexedDB
    participant A as 音訊API與AudioClipService
    participant S as SQLite與私有檔案
    U->>W: 選來源並開始錄音
    W->>W: 請求權限並混音
    loop 取得錄音區塊
      W->>L: 先保存區塊
      W->>A: audio.begin與有序區塊上傳
      A->>S: 摘要去重並保存區塊
      A-->>W: 已收到序號
      W->>L: 標記已確認
    end
    U->>W: 停止錄音
    W->>A: audio.finish與expectedChunks
    A->>S: 合併、媒體驗證與WebM正規化
    alt 成功
      A->>S: 更新complete及紀錄版本
      A-->>W: 完整音檔資訊
      W->>L: 清除已完成本機暫存
    else 失敗或斷線
      A-->>W: 保留可恢復資料與錯誤
    end
```

#### 3.2.6 案例 4：批次或即時轉錄（UC-04）

##### 3.2.6.1 劇情描述（Table）

| 項目             | 描述                                                                                                                                                                                                                  |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 使用案例編號 | UC-04 |
| 主要／次要參與者 | 已登入使用者                                                                                                                                                                                                          |
| 對應介面         | UI-04、05                                                                                                                                                                                                             |
| 前置條件         | GPU 與本機模型可用；批次需完整音檔，即時需正在建立的錄音與可用 PCM 擷取。                                                                                                                                             |
| 觸發事件         | 第三步開始音檔轉錄，或第二步勾選即時轉錄後開始錄音。                                                                                                                                                                  |
| 正常劇情 | 錄音時可勾選即時轉錄並查看文字，也可在保存音檔後開始批次轉錄。完成後選擇是否套用結果。 |
| 替代／例外劇情 | GPU 忙碌時可稍後重試。即時轉錄中斷時，可用已保存的音檔改做批次轉錄。 |
| 後置條件         | 工作結果與現有逐字稿分離；只在使用者明確套用後更新，且仍為待確認文字。                                                                                                                                                |
| 實作與驗證狀態   | 已實作；即時 GPU 通路用合成語音驗證，真實瀏覽器待驗收。                                                                                                                                                               |

##### 3.2.6.2 流程描述（循序圖，SD）

```mermaid
sequenceDiagram
    actor U as 使用者
    participant W as 網頁
    participant A as 轉錄服務與API
    participant P as Python GPU worker
    participant D as SQLite
    alt 批次
      U->>W: 開始轉錄
      W->>A: transcription.start
      A->>D: 保存queued工作與來源快照
      A->>P: 有序完整音檔
      P-->>A: 進度與區段
      A->>D: 保存繁體待套用結果
      W->>A: 查詢工作及結果
      A-->>W: 狀態與繁體預覽
    else 即時
      U->>W: 勾選即時並開始錄音
      W->>A: liveTranscription.start
      A->>P: 載入並保留一份模型
      P-->>W: 經API通知準備完成
      loop 每五秒PCM
        W->>A: append與序號
        A->>P: 滾動音訊窗口
        P-->>A: 已確認與暫定區段
        A->>D: 增量保存
        A-->>W: 增量繁體文字
      end
      U->>W: 停止錄音
      W->>A: final尾段
      A->>P: 確認尾段並結束worker
    end
    U->>W: 明確套用
    W->>A: applyResult與紀錄revision
    A->>D: 檢查來源與版本後更新待確認逐字稿
    A-->>W: 新版紀錄
```

#### 3.2.7 案例 5：校正、回聽與匯出逐字稿（UC-05）

##### 3.2.7.1 劇情描述（Table）

| 項目             | 描述                                                                                                                                                                                       |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 使用案例編號 | UC-05 |
| 主要／次要參與者 | 已登入使用者                                                                                                                                                                               |
| 對應介面         | UI-05                                                                                                                                                                                      |
| 前置條件         | 擁有紀錄並完成或刪除未完成錄音；有已套用區段或選擇手動輸入。                                                                                                                               |
| 觸發事件         | 進入第三步確認逐字稿。                                                                                                                                                                     |
| 正常劇情 | 選擇時間區段回聽，修正文字與講者，再儲存草稿或確認。需要帶走文字時，可下載 TXT。 |
| 替代／例外劇情 | 播放失敗時可重新載入或下載音檔。切換全文模式前，系統提示時間及講者區段會移除。 |
| 後置條件         | 確認後可進入範本步驟；修改文字不會自動重寫已有報告。                                                                                                                                       |
| 實作與驗證狀態   | 已實作；區段播放用模擬媒體事件驗證，實機邊界待驗收。                                                                                                                                       |

##### 3.2.7.2 流程描述（循序圖，SD）

```mermaid
sequenceDiagram
    actor U as 使用者
    participant W as 逐字稿編輯頁
    participant A as API與RecordService
    participant D as SQLite
    U->>W: 播放某個區段
    W->>A: 取得對應受保護音檔Range
    A-->>W: 音訊內容
    W->>W: 定位起點並於終點停止
    U->>W: 修改內容／講者並儲存
    W->>A: records.saveTranscript與revision
    A->>A: 驗證來源與文字一致，轉繁體
    A->>D: 版本一致才交易更新
    A-->>W: 已儲存文字與新版revision
    U->>W: 下載已儲存TXT
    W->>A: transcript/export
    A->>D: 讀取擁有的已儲存內容
    A-->>W: UTF-8 TXT含時間與講者
```

#### 3.2.8 案例 6：管理與選用報告範本（UC-06）

##### 3.2.8.1 劇情描述（Table）

| 項目             | 描述                                                                                                                                       |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| 使用案例編號 | UC-06 |
| 主要／次要參與者 | 已登入使用者                                                                                                                               |
| 對應介面         | UI-06、10                                                                                                                                  |
| 前置條件         | 登入有效；修改／刪除時擁有該範本。                                                                                                         |
| 觸發事件         | 從報告範本導覽管理，或第四步選擇範本。                                                                                                     |
| 正常劇情 | 在範本管理建立章節與預填內容，再從第四步選擇所需範本。 |
| 替代／例外劇情 | 沒有範本時可先建立。刪除範本後，既有報告仍保留建立時的範本內容。 |
| 後置條件         | 範本可重複使用，既有報告不隨範本變更而被改寫。                                                                                             |
| 實作與驗證狀態   | 已實作；沒有 Word 範本匯入功能。                                                                                                           |

##### 3.2.8.2 流程描述（循序圖，SD）

```mermaid
sequenceDiagram
    actor U as 使用者
    participant W as 範本管理與第四步
    participant A as TemplateService與ReportService
    participant D as SQLite
    U->>W: 編輯章節並儲存
    W->>A: templates.create或update
    A->>A: 驗證結構與所有權
    A->>D: 保存sections_json及revision
    A-->>W: 範本
    U->>W: 選取範本建立報告
    W->>A: records.createReport
    A->>D: 讀取範本並保存template_snapshot_json
    A-->>W: 報告及預填正文
    opt 後續刪除範本
      W->>A: templates.delete
      A->>D: 刪除範本，報告保留快照
    end
```

#### 3.2.9 案例 7：手動建立與編輯報告（UC-07）

##### 3.2.9.1 劇情描述（Table）

| 項目             | 描述                                                                                                                                            |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| 使用案例編號 | UC-07 |
| 主要／次要參與者 | 已登入使用者                                                                                                                                    |
| 對應介面         | UI-06、07、11                                                                                                                                   |
| 前置條件         | 從紀錄建立時，逐字稿已確認或明確略過，選有自己的範本；同筆紀錄沒有另一份關聯報告。                                                              |
| 觸發事件         | 第四步建立報告，或從所有報告開啟既有報告。                                                                                                      |
| 正常劇情 | 選用範本建立報告，修改標題與正文後儲存，接著繼續編輯或前往匯出。 |
| 替代／例外劇情 | 同名時可覆蓋或附編號另存。內容已有更新時，先保留草稿再重新載入。 |
| 後置條件         | 報告保存正文與快照，手動模式可獨立完成。                                                                                                        |
| 實作與驗證狀態   | 已實作；外部 AI 欄位不影響手動儲存或匯出。                                                                                                      |

##### 3.2.9.2 流程描述（循序圖，SD）

```mermaid
sequenceDiagram
    actor U as 使用者
    participant W as 報告編輯頁
    participant A as RecordService與ReportService
    participant D as SQLite
    U->>W: 選範本建立報告
    W->>A: records.createReport與revision
    A->>D: 驗證逐字稿確認狀態與範本所有權
    A->>D: 保存快照、正文及紀錄關聯
    A-->>W: 已建立報告
    U->>W: 填寫或保留空白正文
    W->>A: reports.update與revision
    alt 名稱與版本通過
      A->>D: 更新Markdown與revision
      A-->>W: 已儲存報告
    else 衝突
      A-->>W: 名稱選項或版本衝突
      W-->>U: 保留草稿供確認
    end
```

#### 3.2.10 案例 8：AI 報告整理（UC-08）

##### 3.2.10.1 劇情描述（Table）

| 項目 | 描述 |
| --- | --- |
| 使用案例編號 | UC-08 |
| 主要／次要參與者 | 已登入使用者與外部 LLM 報告服務。外部 LLM 是獨立系統。 |
| 對應介面 | UI-08，報告編輯頁的 AI 報告整理區塊。 |
| 前置條件 | 使用者已開啟自己的報告，並有可供整理的逐字稿與有效的外部服務設定。 |
| 觸發事件 | 使用者在報告編輯頁選擇「AI 報告整理」。 |
| 正常劇情 | 系統依逐字稿、範本及已寫好的正文產生整理草稿。使用者可先查看，再決定是否套用。若報告在整理期間已有更新，系統會提示重新載入。 |
| 替代／例外劇情 | 網址格式錯誤、服務未設定、逾時或處理失敗時，系統提示原因並保留原稿。若報告已被更新，系統提示重新載入。使用者可繼續手動編輯與匯出。 |
| 後置條件 | 選擇套用且檢查通過時，報告保存更新內容。放棄候選稿或服務失敗時，原稿保持可編輯及匯出。 |

##### 3.2.10.2 流程描述（循序圖，SD）

```mermaid
sequenceDiagram
    actor U as 使用者
    participant W as 報告編輯頁
    participant A as 應用API
    participant D as SQLite
    participant E as 外部AI報告服務
    U->>W: 勾選預留選項並輸入網址
    W->>W: 本頁暫存與格式檢查
    U->>W: 儲存報告
    opt 正文或標題有變更
      W->>A: 只送正文與報告revision
      A->>D: 保存手動報告
      A-->>W: 已儲存報告
    end
    W-->>U: 顯示尚未串接，不呼叫外部API
    Note over W,E: 以下是未來規劃，不是目前的執行路徑
    opt 未來外部整合完成且使用者選擇AI
      W->>A: 請求候選稿
      A->>A: 驗證所有權、非空逐字稿及服務設定
      A->>E: 逐字稿、範本與原稿快照
      alt 外部成功且格式正確
        E-->>A: candidateMarkdown與來源版本
        A-->>W: 候選稿
        U->>W: 預覽後選擇套用
        W->>A: 候選稿與revision
        A->>D: 版本一致才儲存
      else 外部失敗或版本過期
        A-->>W: 保留原稿並顯示原因
      end
    end
```

#### 3.2.11 案例 9：匯出或刪除報告（UC-09）

##### 3.2.11.1 劇情描述（Table）

| 項目             | 描述                                                                                                                                                        |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 使用案例編號 | UC-09 |
| 主要／次要參與者 | 已登入使用者                                                                                                                                                |
| 對應介面         | UI-07、09、11                                                                                                                                               |
| 前置條件         | 擁有該報告；刪除時持有目前 revision。                                                                                                                       |
| 觸發事件         | 使用者按下載 Markdown 或確認刪除報告。                                                                                                                      |
| 正常劇情 | 從匯出畫面下載已儲存的 Markdown，或回到編輯畫面確認刪除報告。 |
| 替代／例外劇情 | 未儲存的修改須先保存才能匯出。刪除關聯報告後，可回到第四步重新選擇範本。 |
| 後置條件         | 匯出不改變資料；刪除報告後原範本與錄音保留，紀錄可重新選範本。                                                                                              |
| 實作與驗證狀態   | 已實作；空白範本與資料關聯已有回歸證據。                                                                                                                    |

##### 3.2.11.2 流程描述（循序圖，SD）

```mermaid
sequenceDiagram
    actor U as 使用者
    participant W as 報告編輯與匯出頁
    participant A as 應用API與ReportService
    participant D as SQLite
    alt 匯出
      U->>W: 下載Markdown
      W->>A: report/export
      A->>D: 讀取擁有的已儲存正文
      A-->>W: Markdown附件
      W-->>U: 下載檔案
    else 刪除
      U->>W: 確認刪除
      W->>A: reports.delete與revision
      A->>D: 檢查所有權與版本後刪除
      A->>D: 關聯紀錄退回第四步
      A-->>W: 刪除結果與新版紀錄
      W-->>U: 更新清單與步驟
    end
```


### 3.3 系統類別圖（Class Diagram）

下圖是實作對應的主要服務與資料型別，不將每個 React 元件都畫成領域類別。`<<type>>` 是 TypeScript 資料型別；`<<interface>>` 是介面；規劃的外部 adapter 並非目前存在的類別。

```mermaid
classDiagram
    class AuthService {
      +register(username, password)
      +login(username, password)
      +createSession(userId)
      +getUser(token)
      +logout(token)
    }
    class RecordService {
      +list(userId)
      +create(userId, title, collision)
      +update(userId, id, revision, title, collision)
      +saveTranscript(userId, id, revision, text, confirm, segments)
      +delete(userId, id, revision)
    }
    class AudioService {
      +upload(userId, id, revision, file, origin)
      +read(userId, id, clipId)
    }
    class AudioClipService {
      +begin(userId, recordId, revision, input)
      +append(userId, recordId, id, sequence, data)
      +finish(userId, recordId, id, expectedChunks)
      +remove(userId, recordId, id, revision)
    }
    class TranscriptionService {
      +start(userId, recordId, revision, language)
      +cancel(userId, id)
      +apply(userId, id, revision)
    }
    class LiveTranscriptionService {
      +start(userId, recordId, audioId)
      +append(userId, id, sequence, pcm, final, after)
      +get(userId, id, after)
      +apply(userId, recordId, revision)
      +close()
    }
    class TranscriptionProvider {
      <<interface>>
      +transcribe(input)
    }
    class PythonTranscriptionProvider {
      +transcribe(input)
    }
    class TemplateService {
      +create(userId, input)
      +update(userId, id, revision, input)
      +delete(userId, id, revision)
    }
    class ReportService {
      +create(userId, title, template, record, collision)
      +update(userId, id, revision, title, contentMarkdown, collision)
      +delete(userId, id, revision)
    }
    class ReportGenerator {
      <<interface>>
      +generate(input)
    }
    class UnconfiguredReportGenerator {
      +generate(input)
    }
    class ExternalReportAdapter {
      <<planned>>
      +generate(input)
    }
    class TranscriptionRecord {
      <<type>>
      +string id
      +string transcriptText
      +int revision
      +int currentStep
      +TranscriptSegment[] transcriptSegments
    }
    class TranscriptSegment {
      <<type>>
      +string audioId
      +number startSeconds
      +number endSeconds
      +string text
      +string speaker
    }
    class Template {
      <<type>>
      +string id
      +TemplateSection[] sections
      +int revision
    }
    class Report {
      <<type>>
      +string id
      +string recordId
      +Template templateSnapshot
      +string contentMarkdown
      +int revision
    }
    AudioService *-- AudioClipService : owns
    AudioService --> RecordService : authorizes
    AudioClipService --> RecordService : authorizes
    TranscriptionService --> RecordService
    LiveTranscriptionService --> RecordService
    TranscriptionService --> TranscriptionProvider
    PythonTranscriptionProvider ..|> TranscriptionProvider
    UnconfiguredReportGenerator ..|> ReportGenerator
    ExternalReportAdapter ..|> ReportGenerator : planned
    RecordService --> TranscriptionRecord
    TranscriptionRecord *-- TranscriptSegment : stores JSON
    TemplateService --> Template
    ReportService --> Report
    Report --> Template : snapshot
```

可空的 `speaker`、`recordId` 等在 TypeScript／資料庫中有明確空值型別；圖中簡化顯示。即時 provider 是工廠函式及 `LiveWorker` 型別，不虛構為現有 `LiveWorkerService` 類別。

### 3.4 系統資料庫設計（ERD）

以 schema 6 遷移後的實際資料表為準。音檔本文放在私有檔案目錄，資料庫只保存受控 storage key；本機 IndexedDB 是瀏覽器暫存，不是伺服器 ERD 的資料表。

```mermaid
erDiagram
    USERS ||--o{ SESSIONS : owns
    USERS ||--o{ TEMPLATES : owns
    USERS ||--o{ REPORTS : owns
    USERS ||--o{ TRANSCRIPTION_RECORDS : owns
    USERS ||--o{ TRANSCRIPTION_JOBS : owns
    USERS ||--o{ LIVE_TRANSCRIPTION_SESSIONS : owns
    TRANSCRIPTION_RECORDS ||--o{ RECORD_AUDIO : contains
    TRANSCRIPTION_RECORDS |o--o| REPORTS : links
    TEMPLATES |o--o{ REPORTS : source
    TRANSCRIPTION_RECORDS ||--o{ TRANSCRIPTION_JOBS : runs
    RECORD_AUDIO ||--o{ AUDIO_CHUNKS : uploading
    TRANSCRIPTION_RECORDS ||--o{ LIVE_TRANSCRIPTION_SESSIONS : runs
    RECORD_AUDIO ||--o{ LIVE_TRANSCRIPTION_SESSIONS : source
    LIVE_TRANSCRIPTION_SESSIONS ||--o{ LIVE_TRANSCRIPTION_SEGMENTS : confirms
    USERS {
      text id PK
      text username UK
      text password_hash
      text created_at
    }
    SESSIONS {
      text token_hash PK
      text user_id FK
      integer expires_at
    }
    TEMPLATES {
      text id PK
      text user_id FK
      text name
      text description
      text sections_json
      integer revision
      text created_at
      text updated_at
    }
    TRANSCRIPTION_RECORDS {
      text id PK
      text user_id FK
      text title
      text source_type
      text transcript_text
      text transcript_segments_json
      integer transcript_confirmed
      integer current_step
      integer revision
      text created_at
      text updated_at
    }
    RECORD_AUDIO {
      text id PK
      text record_id FK
      text storage_key UK
      text original_name
      text origin
      text mime_type
      integer byte_size
      real duration_seconds
      text status
      integer revision
      text created_at
    }
    AUDIO_CHUNKS {
      text audio_id PK,FK
      integer sequence PK
      text storage_key UK
      integer byte_size
      text digest
    }
    AUDIO_GARBAGE {
      text storage_key PK
    }
    REPORTS {
      text id PK
      text user_id FK
      text template_id FK
      text record_id FK,UK
      text title
      text template_snapshot_json
      text content_markdown
      integer revision
      text created_at
      text updated_at
    }
    TRANSCRIPTION_JOBS {
      text id PK
      text user_id FK
      text record_id FK
      text status
      real progress
      text language
      text snapshot_json
      text raw_result_json
      text result_json
      text error
      text created_at
      text started_at
      text finished_at
    }
    LIVE_TRANSCRIPTION_SESSIONS {
      text id PK
      text user_id FK
      text record_id FK
      text audio_id FK
      text storage_key
      text status
      integer next_sequence
      integer samples
      text last_digest
      integer confirmed_count
      integer characters
      text provisional_json
      text error
      text created_at
      text updated_at
    }
    LIVE_TRANSCRIPTION_SEGMENTS {
      text session_id PK,FK
      integer ordinal PK
      real start_seconds
      real end_seconds
      text text
    }
```

#### 3.4.1 資料字典與完整性

| 資料                              | 規則／用途                                                                                                       |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| users.username／password_hash     | 名稱正規化並唯一；密碼使用 Argon2id，不保存明文                                                                  |
| sessions                          | 只存 token 雜湊，`expires_at` 是毫秒 Unix 時間；目前會話期限七天                                                 |
| transcription_records.source_type | 現有值為 `pending/manual`，代表流程／輸入狀態，不直接表示麥克風或系統音訊                                        |
| record_audio.origin               | 現有值為 `microphone/upload`；混音錄音仍屬錄音來源，不能虛構另有 `system` enum                                   |
| transcript_segments_json          | 每區段含 audioId、audioName、startSeconds、endSeconds、text、可空 speaker；沒有獨立 transcripts／speakers 資料表 |
| templates.sections_json           | 章節 key、heading、defaultContentMarkdown、generationInstruction，正文預填與 AI 指示分開                         |
| reports                           | template_id、record_id 可空；非空 record_id 唯一，因此一筆紀錄至多關聯一份報告                                   |
| reports.template_snapshot_json    | 範本刪除後仍可編輯／匯出；生成要求不混入匯出正文                                                                 |
| transcription_jobs                | 保存來源快照、狀態及結果；同筆紀錄只能有一個 queued/running 工作                                                 |
| live_transcription_sessions       | 全系統至多一個 starting/listening 即時工作；序號與摘要供去重，samples 供時間驗證                                 |
| live_transcription_segments       | 複合主鍵 session_id＋ordinal，已確認區段增量保存；與可修訂 provisional_json 分開                                 |
| audio_chunks／audio_garbage       | 前者為上傳分塊，後者為待回收檔案 key；回收表無外鍵，不能畫成虛構關聯                                             |
| revision                          | 更新／刪除／套用帶入舊版本，若不符則拒絕覆蓋，要求使用者保留並重新載入                                           |
| 時間                              | created_at／updated_at 保存 UTC 字串，介面顯示臺北時區至秒；音訊區段是相對秒數                                   |

#### 3.4.2 刪除與資料關聯

| 操作           | 目前行為                                                                               |
| -------------- | -------------------------------------------------------------------------------------- |
| 刪除報告       | 原範本與音訊保留，所屬紀錄退回第四步                                                   |
| 刪除範本       | 報告保留快照，template_id 設空                                                         |
| 刪除轉錄紀錄   | 音訊、批次／即時工作依關聯清除；報告先解除關聯並保留                                   |
| 刪除音段       | 保留其他音段；既有文字供重新確認，清除不再可靠的結構化時間區段；相關即時工作隨音段移除 |
| 清除逐字稿內容 | 透過編輯／儲存清空或明確略過，沒有獨立「刪除逐字稿資源」頁                             |
| 同名覆蓋       | 使用者選擇後才執行，含版本檢查與服務定義的移轉／解除關聯，不等於任意刪檔               |

### 3.5 設計限制

部署與資源限制會影響使用者能否使用轉錄功能。目前 API 只在本機位址監聽。跨裝置使用須另外安排 HTTPS、網路路由與憑證。現行語音轉錄固定使用 NVIDIA CUDA 和 `int8_float16`，並由單一 API 程序安排 GPU 工作。RTX 3050 Laptop 6 GB 是已有測試的裝置。

1. 前端沿用 TypeScript、React、Tailwind CSS、shadcn/ui；後端沿用 Bun、tRPC、SQLite，不另導入 Hono 或 ORM。
2. 模組以帳號、紀錄、音訊、轉錄、範本與報告職責區分。使用明確介面與普通函式，不為外部 AI 導入插件系統或事件匯流排。
3. 轉錄保留獨立 Python，不為統一語言強行改寫模型執行；本機離線載入已安裝模型，不自動換權重、下載或改用其他模型。
4. 外部 AI 整理屬選用整合。現階段網頁網址欄位只存在元件記憶體，不寫入 SQLite、localStorage、URL 或認證設定，重新開啟會清空。
5. 轉錄與報告工作不應隱含覆蓋使用者文字。外部 AI 接入後仍須預覽、確認及 revision 檢查，此為未來驗收條件。
6. 模型與套件由使用者安裝；變更資料庫先明確確認並建立備份，不將 schema 遷移當作啟動副作用。

前端使用 React、TypeScript、Tailwind CSS 與 shadcn/ui，後端使用 Bun、tRPC、Zod 與 SQLite。音檔處理使用 FFmpeg／ffprobe，語音辨識由 Python 程序執行，應用程式與轉錄程序透過標準輸入輸出的 JSONL 訊息交換工作與結果。模型、執行庫和套件版本見工程文件與專案依賴清單。

### 3.6 軟體系統屬性（特性）

| ID     | 屬性       | 規格／現況與可驗收條件                                                                                                               |
| ------ | ---------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| NFR-01 | 安全性     | 登入後，使用者只能查看、修改及下載自己的資料。連結轉交給其他帳號時，系統應拒絕存取。 |
| NFR-02 | 隱私       | 錄音在系統內完成語音轉錄。若日後啟用外部 AI，應先說明會送出的資料及外部保存方式。 |
| NFR-03 | 可靠性     | 網路或轉錄失敗時，系統應保留已保存的報告及可恢復的錄音區塊，並提供重試或替代操作。 |
| NFR-04 | 一致性     | 兩個畫面同時編輯同一筆資料時，較舊的畫面應收到重新載入提示。重送錄音區塊時，系統應避免重複保存。 |
| NFR-05 | 效能與容量 | 單一音段上限為 24 小時。逐字稿上限約 200 萬字元及 10 萬區段，套用轉錄結果時最多處理 1000 個音檔。這些是程式限制，長時間與大量資料仍待實測。 |
| NFR-06 | 可維護性   | 維護人員應能分別修改介面、轉錄服務與外部 AI 串接，並檢查各自的行為。 |
| NFR-07 | 相容性     | 目標平台為 Windows、Linux 與 iOS。錄音、音訊分享、播放與即時轉錄應分別驗收，並記錄實際使用的瀏覽器。 |
| NFR-08 | 可用性     | 操作介面應以繁體中文顯示，並提供未儲存提示、可理解的錯誤與後續操作。外部 AI 不可用時，使用者應仍能手動編輯與匯出。 |
| NFR-09 | 可重現性   | 維護人員應能依套件版本、模型、裝置、精度與測試指令重建驗證環境。 |
| NFR-10 | 可復原性   | 升級資料庫前應建立備份。需要回復時，維護人員應能找出相符的程式版本與備份。正式環境的回復流程待驗收。 |

### 3.7 其他需求

- 報告正文與範本生成指示分離。未填正文、不選 AI 時，匯出保留標題與章節的空白範本，不是零位元組檔。
- 外部 AI 成功不能只以 HTTP 200 判定；未來需檢查回應結構、候選稿及來源版本。錯誤或過期回應不改寫原報告。
- 未來呼叫由後端管理認證及允許的外部服務位址；不把金鑰嵌入前端或記錄在報告正文。
- 自動講者辨識、時間戳記人工修改、原生手機背景錄音與 DOCX／PDF 匯出均不列為本版已交付功能。
- 正式備份排程、資料保存期限、可接受的中文辨識錯誤率、效能門檻與瀏覽器版本，由使用者補填後再驗收。

## 4. 敏捷式專案管理的過程

### 4.1 方法與角色

本專案以需求澄清、小批實作、使用者測試回饋及修正的迭代方式推進。以下是依對話與程式證據整理的回顧，不宣稱實際執行了固定兩週 Sprint、每日站會或正式 Scrum 儀式。

| 工作責任         | 實際／待填                                                               |
| ---------------- | ------------------------------------------------------------------------ |
| 需求決策與驗收   | 使用者提出使用情境、版面及行為規則並回覆實測；課程中的正式負責人姓名待填 |
| 分析、開發與驗證 | 學生專案，使用工程助理協助；組員、分工及作者責任待補確認                 |
| 環境與模型安裝   | 使用者執行安裝，工程助理提供指令與檢查                                   |
| 計畫與核准       | 修改前檢查、提出範圍、取得核准，再交付可核對的結果                       |

### 4.2 產品待辦清單（Product Backlog）

| PB    | 使用者故事／價值                   | 優先級 | 對應需求      | 目前狀態                           |
| ----- | ---------------------------------- | ------ | ------------- | ---------------------------------- |
| PB-01 | 我希望登入後只看到自己的資料       | 高     | UC-01 | 程式與隔離測試完成                 |
| PB-02 | 我希望依錄音到報告的順序完成整理   | 高     | UC-02、UC-07、UC-09 | 程式完成，展示待驗收               |
| PB-03 | 我希望中斷錄音時仍能保存已有音段   | 高     | UC-03 | 分塊與恢復已實作，跨平台待驗收     |
| PB-04 | 我希望錄完即可取得繁體逐字稿並回聽 | 高     | UC-04、UC-05 | GPU 通路完成，真實瀏覽器待驗收     |
| PB-05 | 我希望錄音同時看到文字             | 高     | UC-04 | 已完成合成音訊串流測試，人工待驗收 |
| PB-06 | 我希望自訂範本並手動編輯、匯出報告 | 高     | UC-06、UC-07、UC-09 | 已實作及回歸測試                   |
| PB-07 | 我希望同名資料可覆蓋或自動編號     | 中     | UC-02、UC-09 | 已實作及回歸測試                   |
| PB-08 | 我希望讓 AI 先整理出報告草稿，再由我確認內容   | 中     | UC-08 | 網址欄位預留；實際整合待辦         |
| PB-09 | 我希望系統能自動分辨不同講者       | 後續   | UC-05 延伸 | 未實作；先用人工講者標記           |
| PB-10 | 我希望作業圖表與系統現況一致       | 高     | 文件完整性    | 本次整理，教師格式待最終確認       |

### 4.3 迭代與回饋紀錄

本節從使用者的問題回顧需求演進。例如，錄音中斷衍生出分塊暫存與重試需求，逐字稿校正衍生出區段回聽需求。驗收時可按這些情境重現操作，確認問題是否已改善。

下列是功能演進順序，沒有證據的起訖日、工時與點數不補造。2026-11-03 的測試數字有執行紀錄；其他日期請使用者依實際專案記錄補填。

| 迭代 | 需求／回饋                               | 處理與產出                              | 日期／證據                       |
| ---- | ---------------------------------------- | --------------------------------------- | -------------------------------- |
| I-01 | 確認個人錄音、範本、可選 AI；後端改 tRPC | 初始需求與登入／報告骨架                | 日期待填；docs/01–09 與目前程式  |
| I-02 | 希望介面按建立到匯出的順序               | 六步紀錄流程、清單、精簡文字            | 日期待填；docs/10                |
| I-03 | 需要編輯、刪除、退回第四步、同名處理     | 資料關聯、revision、覆蓋／編號          | 日期待填；docs/11 與回歸測試     |
| I-04 | 錄音預覽、24 小時、多音段及中斷問題      | 音檔清單、分塊、恢復、來源與音質選擇    | 日期待填；docs/12–14             |
| I-05 | 決定 Faster-Whisper、uv 與繁體輸出       | GPU worker、DLL 獨立化、批次轉錄及編輯  | 2026-11-03 驗證；docs/15         |
| I-06 | 原始辨識多餘、需要區段播放與即時文字     | 移除原始結果入口、播放控制、即時 worker | 2026-11-03 驗證；docs/16         |
| I-07 | 開始作業，AI 整理列外部，介面依現況刪減  | 本規格書、圖表、需求對照及網址預留      | 2026-11-03；本文件與本次檢查紀錄 |

### 4.4 每次迭代的管理方式

1. 從使用者回饋選擇一個明確目標，檢查現有架構與影響範圍。
2. 列計畫、檔案異動、驗證及回復方式，取得核准後實作。
3. 維持小範圍修改，套件安裝由使用者執行；敏感操作另行確認。
4. 執行適切的型別檢查、回歸、建置或真實 GPU 測試。
5. 回報成功、失敗與未驗證項目；請使用者在自己的瀏覽器驗收。
6. 依回饋更新 Backlog。驗收未完成的工作標為「待驗收」，不以程式完成取代使用者接受。

### 4.5 完成定義、風險及回顧

完成定義分成兩層：「程式完成」要求範圍內程式、相應自動檢查、文件及錯誤處理齊備；「功能驗收完成」另需使用者在目標環境確認操作。外部 AI 真正呼叫、自動講者辨識及 iOS 相容性不能標為已驗收完成。

| 風險／回顧               | 已採取措施                     | 剩餘工作                             |
| ------------------------ | ------------------------------ | ------------------------------------ |
| GPU DLL 依賴外部環境     | 改由 `.venv` NVIDIA 套件探索   | 換機／Linux 部署驗證                 |
| 長錄音或中斷失去全部資料 | 分塊、本機暫存及保留已收到部分 | 長時間與瀏覽器背景測試               |
| AI 或舊版本結果覆蓋原稿  | 明確套用、快照與 revision      | 外部 AI adapter 與候選稿 UI 尚待完成 |
| 網頁與早期文件不同步     | 本次另建作業稿並依實作繪圖     | 後續每次變更同步更新需求追溯         |
| 只有單人／AI 協作紀錄    | 依實際證據揭露開發方式         | 組員、工時、課程要求與實際會議待補   |

時程、實際工時與工作分配使用 [project-log.csv](project-log.csv) 補填；目前未填欄位不能當作已執行的 Sprint 統計，不製作沒有資料依據的燃盡圖。

## 5. 附錄

### 5.1 需求、畫面、用例與驗收追溯

| 功能      | 畫面                    | 用例      | 驗收方法／證據狀態                                                  |
| --------- | ----------------------- | --------- | ------------------------------------------------------------------- |
| 帳號與資料權限 | UI-01、02；全部私人畫面 | UC-01～09 | auth／workflow／audio／transcription／live 測試中的登入與跨帳號拒絕 |
| 轉錄紀錄管理 | UI-03                   | UC-02     | 建立、同名覆蓋／編號、版本衝突與刪除測試                            |
| 錄音與音檔管理 | UI-04                   | UC-03     | 音訊來源、分塊、Range、恢復測試；真實瀏覽器能力仍待驗收             |
| 批次轉錄 | UI-05                   | UC-04     | 真實 GPU/tRPC 批次歷史驗證與目前服務回歸                            |
| 即時轉錄 | UI-04、05               | UC-04     | 即時協定、重採樣、邊界、合成語音串流；真實錄音未驗收                |
| 逐字稿編輯與下載 | UI-05                   | UC-05     | OpenCC、結構化儲存、TXT、播放控制事件；實際播放待驗收               |
| 範本管理 | UI-06、10               | UC-06     | 範本 CRUD、快照保留與跨帳號檢查                                     |
| 手動報告與匯出 | UI-07、09、11           | UC-07、09 | 報告 CRUD、空白範本、Markdown 下載及關聯測試                        |
| 整理服務網址設定 | UI-08                   | UC-08     | 本次欄位與型別／建置檢查；網址不傳送，實際瀏覽器待驗收              |
| AI 報告整理 | 未新增候選稿頁          | UC-08     | 未實作，不能將未設定分支視為生成成功                                |
| 刪除關聯報告 | UI-07、03               | UC-09     | 刪除報告退回第四步、其他資源保留的回歸測試                          |

#### 使用者驗收情境

| 試做情境 | 使用者應看到的結果 |
| --- | --- |
| 上傳音檔、完成批次轉錄 | 完成後可查看結果，使用者選擇套用後才更新逐字稿。 |
| 修正逐字稿後下載 | 儲存後下載的 TXT 應包含修正文字。若保有時間區段，亦應顯示來源、時間與講者標記。 |
| 選用範本並保留空白正文 | 下載的 Markdown 應包含報告標題及範本章節。 |
| 輸入外部 AI 網址 | 系統檢查網址格式。外部服務未設定或不可用時，仍可手動儲存與匯出。 |
| 刪除關聯報告 | 系統回到第四步，可重新選擇範本，錄音及逐字稿仍可查看。 |

### 5.2 測試摘要及其限制

UC-08 描述「AI 報告整理」的選用功能。目前已實作網址欄位與格式檢查，實際呼叫、候選稿預覽及套用仍待串接與驗收。手動報告流程可獨立操作。

即時轉錄階段的已觀察證據為 135 項 Bun 測試、10 項 Python 測試通過，並通過型別檢查與前端建置。真實 GPU 合成英文語音按實際速度送入 60 秒音訊，模型準備約 5.14 秒，錄音開始後約 6.37 秒首次出字，每次五秒封包辨識約 0.86–2.09 秒，全機 GPU 顯存峰值約 2806 MiB。這不是中文辨識準確率、24 小時負載、iOS 或真實瀏覽器成績。

本次作業與 API 網址欄位的實際檢查結果另列 [validation.md](validation.md)，與歷史證據區分。範本／手動報告及未設定外部 AI 分支可驗收，不代表外部 AI 成功生成。

### 5.3 待補資料與繳交檢查

- [ ] 學校、系級、學號、姓名、組員、教師、截止日。
- [ ] 老師是否指定 Word／PDF、封面、頁數、字型、圖表編號及參考格式。
- [ ] 實際專案日期、分工、估計與實際工時、會議或驗收紀錄。
- [ ] 真實使用情境與現有痛點的訪談／問卷證據；本文件背景為需求情境整理，非已完成使用者研究。
- [ ] 目標瀏覽器版本、中文準確率／延遲驗收門檻、資料與備份保存期限。
- [ ] schema 6 是否已由使用者升級及實際瀏覽器驗收證據；本輪不操作個人資料庫。
- [ ] 外部 AI 的協定、認證、模型、可傳輸資料、保存政策及候選稿規則。
- [ ] 將主文件、SVG 與圖表原始檔一併保留；轉 Word／PDF 時另行渲染與版面驗收。

### 5.4 參考與證據來源

主要需求來源為使用者對話、教師提供的章節清單及專案現況。程式核對來源包括 `apps/web/src/App.tsx`、`features/records`、`features/reports`、`apps/api/src/router.ts`、`modules`、`db/migrations/001–006`、`workers/transcription` 及測試；工程驗證詳見上層 `docs/15–16`。本文件沒有引用不存在的教師評分規準或捏造測試資料。

下列為技術參考入口，具體安裝與版本以專案鎖定及實測為準：

- [React 文件](https://react.dev/learn)、[TypeScript 文件](https://www.typescriptlang.org/docs/)
- [Bun 文件](https://bun.com/docs)、[tRPC 文件](https://trpc.io/docs)
- [SQLite 文件](https://www.sqlite.org/docs.html)
- [Faster-Whisper 專案](https://github.com/SYSTRAN/faster-whisper)
- [MediaRecorder](https://developer.mozilla.org/en-US/docs/Web/API/MediaRecorder)、[AudioWorklet](https://developer.mozilla.org/en-US/docs/Web/API/AudioWorklet)
- [Mermaid 圖表語法](https://mermaid.js.org/intro/)、[PlantUML 使用案例語法](https://plantuml.com/use-case-diagram)

參考入口於 2026-11-03 確認可讀，未據此更換套件版本；本文的「已觀察」狀態以本專案原始碼與執行紀錄為依據。

介面需求章節的編排參考 [NASA Software Requirements Specification 指引](https://swehb.nasa.gov/pages/viewpage.action?pageId=50889104)。
