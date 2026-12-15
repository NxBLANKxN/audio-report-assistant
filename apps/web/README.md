# 錄音與報告助理前端

本目錄是 Bun workspace 的 React 應用。請先依[根目錄安裝說明](../../README.md)安裝相依套件。前端共用後端的 tRPC 型別，開發時需要完整專案。

## 本機開發

在專案根目錄分別執行 `bun run dev:api` 與 `bun run dev:web`，再開啟 [http://localhost:5173](http://localhost:5173)。

[Vite](vite.config.ts) 將 `/trpc` 和 `/api` 代理至 `http://127.0.0.1:3000`。若 API 無法連線，先核對代理目標、API_PORT 和 WEB_ORIGIN。錄音需要瀏覽器權限，系統音訊支援程度依瀏覽器和分享來源而異。

## 程式入口

| 路徑 | 功能 |
| --- | --- |
| [App.tsx](src/App.tsx) | 登入狀態、頁面切換與未儲存變更提示 |
| [lib/api.ts](src/lib/api.ts) | tRPC 用戶端、後端型別與 TanStack Query |
| [features/auth](src/features/auth) | 註冊與登入 |
| [features/records](src/features/records) | 錄音、上傳、即時及批次轉錄、區段回放與逐字稿校對 |
| [public/audio-worklet.js](public/audio-worklet.js) | 擷取即時轉錄的 PCM 音訊 |
| [features/templates](src/features/templates) | 報告範本管理 |
| [features/reports](src/features/reports) | 報告編輯與 Markdown 匯出 |

在根目錄執行 `bun run typecheck` 檢查型別，執行 `bun run build` 將前端建置到 `apps/web/dist/`。建置產物不含 API 或 Python Worker。
