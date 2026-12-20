# 系統分析與設計作業

主文件：[AI助理系統軟體需求規格書（SRS）](system-analysis.md)。本目錄保留課程設計階段的文件與圖表。新版已新增[自動區分講者](../diarization.md)與[AI 報告整理](../report-generation.md)，設定及操作請以[專案 README](../../README.md)為準。

| 檔案 | 用途 |
| --- | --- |
| [system-analysis.md](system-analysis.md) | 完整主稿，含 9 個案例劇情表／循序圖、架構、介面、類別、ERD、敏捷過程與附錄 |
| [teacher-checklist.md](teacher-checklist.md) | 教師逐項要求與文件位置對照 |
| [project-log.csv](project-log.csv) | 實際日期、組員、工時與證據補填表；未填值不代表已完成紀錄 |
| [validation.md](validation.md) | 本輪自動檢查、圖表與測試的實際結果／限制 |
| [diagrams/use-cases.svg](diagrams/use-cases.svg) | 可縮放的使用案例圖 |
| [diagrams/use-cases.png](diagrams/use-cases.png) | 使用案例圖的本機圖形預覽，可供排版參考 |
| [diagrams/use-cases.puml](diagrams/use-cases.puml) | 使用案例 UML 原始檔 |
| [diagrams/workflow.puml](diagrams/workflow.puml) | 活動圖 UML 原始檔 |
| `diagrams/*.mmd` | 主稿中 13 張 Mermaid 圖的獨立原始檔，含 9 張循序圖 |

建議先閱讀主稿的第 1、2 章及 3.1 介面需求，確認與展示範圍一致，再補上封面、分工、日期、實測與外部 AI 未決事項。不要把「規劃」或「待驗證」直接改為「完成」。

目前交付 Markdown／圖表原始檔，尚未輸出 Word 或 PDF，也未宣稱已依教師的字型、頁數與頁面規範排版。若需正式輸出，應另行渲染全部圖表並檢查跨頁、圖說與目錄。

既有 `docs/01–08` 的使用者填答未被改寫；本輪不修改資料庫、安裝套件或呼叫外部 AI。
