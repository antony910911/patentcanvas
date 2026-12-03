# Patent Canvas

獨立專利布局分析工作台，沿用 [Research Canvas](https://github.com/antony910911/researchcanvas) 的 React / TypeScript / Vite、Dexie、Evidence Gate、AI providers、Cloudflare Worker 與同步機制。

## 快速開始

- Node.js 22：`npm ci`、`npm run dev`。
- `npm test`、`npm run build` 檢查測試與建置。
- EPO OPS 需 Consumer Key / Secret，並使用獨立的 Cloudflare Worker 轉送。設定 → 文獻資料庫可輸入 EPO 金鑰。正式部署用 `npm run build`、`node scripts/cf-prepare.mjs`、`npx wrangler d1 migrations apply patentcanvas --remote`、`npx wrangler deploy`；勿把 RC 的同步端點或金鑰用在 PC。部署前確認 Cloudflare 設定。
- Gemini、Ollama 或手動轉交 AI 助手沿用 RC 設定；MOCK 不會產生專利分類。

## 使用流程

1. 建立專案，輸入技術主題及布林檢索式，從 EPO 匯入公開文件。搜尋結果按公開號去重，保留搜尋命中的同家族文件。EPO 單次最多 2,000 筆；不代表完整家族。
2. 可匯入合法取得的 UTF-8 CSV/TSV（例如 Excel 另存的 DWPI 清單），下載空白欄位範本；保留原始與整理標題。逐輪標題、摘要、請求項審閱；人工納入／排除與關鍵專利標記。
3. 由 AI 建立或人工編輯五維分類字典；核准後批次分類（每批最多 20 筆）。模型僅能使用已有分類 ID，原文引文需逐字比對，AI 標籤需人工確認。分類字典修改會建立新版本。
4. 使用技術特徵卡、魚骨圖、自訂矩陣及管理分析；點選數字可追溯文件。可切換家族或公開文件，未知家族以文件暫計，外部 CSV 家族依來源命名空間識別，不與 EPO 家族自動合併，跨格不能相加。
5. 比較兩件請求項、人工記錄官方法律狀態；低密度區域僅是待調查機會，不代表可專利性或不侵權。
6. 匯出 CSV、Markdown 或上方選單的完整 JSON 備份。原 RC 研究白板可切換使用。

## 已知限制

- 尚未完整擴充 INPADOC/DOCDB 全家族、法律事件 API、說明書全文及引證鏈；IPC/CPC 與日期依 EPO 實際回傳，缺漏標為未知。
- 首版使用同一個專案物件保存分類字典及審閱資料，沿用同步／備份路徑；大量專利或同時多裝置編輯需後續驗證及正規化資料表。
- 專利特徵卡尚未做成獨立拖拉圖；可透過 RC 研究問題白板進行自由連結。
- 語意 UMAP/HDBSCAN、AI 布局策略代理、原生 XLSX/PPTX/DOCX/PDF 報告尚未實作；現階段提供可追溯統計與 CSV/Markdown。
- 需使用者自己的 EPO、模型與 Cloudflare 設定；不要將金鑰加入 GitHub。
