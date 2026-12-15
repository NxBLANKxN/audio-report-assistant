# 本輪驗證紀錄

日期：2026-11-03（Asia/Taipei）。狀態：作業內容草稿與網址預留欄位完成；正式繳交格式、個人資料與人工驗收待補。

## 已執行檢查

| 項目 | 實際結果 | 證據 |
| --- | --- | --- |
| 教師章節結構 | 21 個必要章節字樣均存在 | `test-results/assignment/document-check.json` |
| 案例與圖表原始檔 | 9 份劇情表、9 張循序圖、13 份 Mermaid 與主稿內容一致 | 同上 |
| 文件連結及 XML | 所有作業資料夾 Markdown 的本機連結可找到；SVG XML 可解析；PlantUML 起訖標記成對 | 同上；不是圖表引擎解析測試 |
| ERD 與實際 schema | 記憶體資料庫檢查：11 張表、86 個欄位名稱及 14 組外鍵關聯集合一致 | `test-results/assignment/schema-check.json` |
| 使用案例圖版面 | 以 SVG 圖形元素產生 GDI 預覽並實際檢視，文字與角色／用例無明顯裁切或重疊 | `diagrams/use-cases.png`；保留向量 SVG |
| TypeScript | `bun --no-install run typecheck` 通過 | `test-results/assignment/typecheck.log` |
| 前端建置 | `bun --no-install run build` 通過 | `test-results/assignment/build.log` |
| 既有回歸 | 135 項通過、0 項失敗、758 個斷言 | `test-results/assignment/tests.log` |
| 參考入口 | 主稿列出的 10 個公開技術頁面可讀；未藉此變更套件版本 | 主稿 5.4 的直接來源連結 |

Typecheck 有執行環境無法建立 Bun node alias 的警告，但 exit code 為 0，前端建置亦完成；沒有為此安裝或更新環境。

## 檢查限制與未執行項目

- Headless Edge 嘗試未產出截圖，因此採本機 GDI 的圖形預覽；這不是 Edge 的原生 SVG／網頁畫面驗收。
- 本輪未找到可用的 Mermaid CLI／PlantUML renderer，也未安裝。Mermaid 進行區塊、同步、結構及內容檢查，PlantUML 進行文字檢查；未聲稱 13 張 Mermaid 與 2 張 PlantUML 均經引擎渲染。正式 Word／PDF 排版前應渲染與逐圖檢視。
- 未新增無關測試或更換套件。既有 135 項回歸不涵蓋這次網址欄位的真實瀏覽器點擊；該欄位已通過型別與建置，人工格式驗收見下方。
- 未執行外部 AI 請求、模型生成或連線成功測試，也不以輸入網址代表已連線。
- 未重新執行 GPU 效能或 Python 測試；本輪未修改該部分。主稿所列 GPU 數字明確引用上一階段紀錄。
- 未改寫 `docs/01–08` 使用者原填內容，未安裝套件、未啟動／重啟專案 API，未遷移或修改個人資料庫。

## API 網址欄位人工驗收

位置：報告編輯頁勾選「使用外部 AI 整理（預留）」。

| 操作 | 預期結果；目前未人工驗收 |
| --- | --- |
| 空白網址、未選外部 AI | 可照常儲存與匯出手動報告 |
| `http://localhost:8080/v1/chat/completions` | 可通過網址格式檢查，但不會連線 |
| `https://ai.example/api/reports` | 可通過格式檢查，不表示服務存在或協定相容 |
| 缺少協定、FTP、帳密嵌入網址、片段或空白字元 | 離開欄位時顯示格式錯誤，不阻擋手動報告保存 |
| 勾選預留選項後儲存 | 正文有變更時先保存，提示尚未串接；沒有外部 API 請求 |
| 離開並重新開啟編輯 | 網址清空；SQLite／localStorage／報告正文沒有新增網址設定 |

## 本輪檔案異動

- 新增 `docs/assignment/system-analysis.md`、`README.md`、`teacher-checklist.md`、`validation.md`、`project-log.csv`：作業、教師對照、結果及補填入口。
- 新增 `docs/assignment/diagrams/`：13 份 `.mmd`、2 份 `.puml`、使用案例 SVG 與 PNG 預覽。
- 修改 `apps/web/src/features/reports/report-editor.tsx`：外部 AI 選項、網址暫存／格式檢查及明確未串接提示；不再從該預留選項提交生成請求，後端既有未設定接口保留。
- 修改專案根目錄 `README.md`：新增作業入口。
- 新增忽略目錄 `test-results/assignment/` 內的建稿、結構、schema 檢查腳本、預覽及紀錄，供本輪驗證；不需要部署這些產物。
