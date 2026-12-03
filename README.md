# Patent Canvas

獨立的專利情報、技術分類及研發布局分析工作台。核心沿用 [Research Canvas](https://github.com/antony910911/researchcanvas)：React / TypeScript / Vite、React Flow、Dexie、AI Provider、Evidence Gate、Cloudflare Worker 及同步機制。

## GitHub 一鍵部署（手動觸發）

在此 repo 的 Settings → Secrets and variables → Actions 新增 `CLOUDFLARE_API_TOKEN`（Workers Scripts Edit、D1 Edit）與 `CLOUDFLARE_ACCOUNT_ID`。開啟 Actions → Deploy to Cloudflare → Run workflow，選 main。流程會測試、建置、建立獨立 patentcanvas D1、套用 migration 並部署 Worker；成功網址在 Summary 或 Cloudflare Workers & Pages。預設只有手動觸發，不會在 push 時自動發布。

## 快速開始

- Node.js 22：`npm ci`、`npm run dev`；`npm test`、`npm run build`。
- EPO OPS 需使用者自己的 Consumer Key / Secret；設定 → 文獻資料庫。正式環境透過獨立 Cloudflare Worker 轉送（勿重用 RC 同步端點或金鑰）。
- 正式部署：`npm run build`、`node scripts/cf-prepare.mjs`、`npx wrangler d1 migrations apply patentcanvas --remote`、`npx wrangler deploy`。需自行提供 Cloudflare 授權，勿將金鑰提交 GitHub。
- AI 可選 Gemini、Ollama、手動轉交 ChatGPT／Claude 等；MOCK 不產生專利分析。Ollama 地景另需支援 embedding 的模型，例如 nomic-embed-text，以及可存取的 CORS 設定。
- EPO 官方說明：https://www.epo.org/en/searching-for-patents/data/web-services/ops

## 完整分析流程

1. 新增專利布局、文獻研究或文獻＋專利整合專案；分析流程首頁記錄各階段進度與核准關卡。
2. 定義技術範圍、生成英文檢索式，或直接輸入 EPO CQL（ic、cpc、pa、pn、ct 等欄位）。EPO 每次最多 2,000 筆；按公開號去重，保留命中的各國文件。
3. 匯入合法取得的 XLSX、CSV、TSV（含 DWPI 整理標題）；XLSX 支援指定工作表、首列標題欄位。每次至多 5,000 筆，非 .xls 舊格式。可下載 CSV 範本。
4. 逐輪 AI 初審與人工確認：標題、摘要、請求項；每次最多 30 件。未驗證引文時只能標示待確認，AI 整理標題不是 DWPI，並且不自動覆寫。
5. 核准五維分類字典（技術、應用、功效、問題、特徵），支援新增、修改、合併、拆分與歷史版本。每批最多 20 件分類；原文引文逐字比對，人工確認標籤。
6. 專利特徵白板可拖曳、連線、群組標記；另保留 RC 研究問題白板。
7. 魚骨圖、分類樹、可點擊自訂交叉矩陣、競爭者、國家、公開／申請／優先權年、法律狀態、IPC/CPC 統計。可選 DOCDB 簡單家族暫計或公開文件。
8. 個案擴充 INPADOC 家族、EPO 法律事件、向後專利引證、說明書及請求項；新增家族／引證文件仍待審。請求項對照及依附線索僅供查核。
9. 地景：Gemini embedding、Ollama embedding 或離線 TF-IDF（非語意），UMAP 2D + HDBSCAN 分群，最多 500 個代表家族；資料、方法、參數和點位可保存與匯出。
10. AI 策略分析：以程式統計與專利原文為基礎產生布局假說、查核事項及引用，轉入 RC 研究問題或輸出 ProjectDeck 交接 JSON（未直接串接 ProjectDeck API）。
11. 原生可編輯 XLSX、PPTX、DOCX、CSV、Markdown、JSON；PDF 由列印視窗另存。Office 檔案與地景計算在本機執行（向量／AI 依所選 provider 使用服務）。

## 資料及法律邊界

- INPADOC 擴展家族不等同 DOCDB 簡單家族；未知家族按個別文件暫計，CSV 家族依來源命名空間識別。資料覆蓋率受 EPO 實際回傳限制。
- 專利法律事件不等於當前有效權利；重要個案請回各國官方登記簿核實。低密度、向量距離、AI 假說都不構成新穎性、進步性、FTO 或侵權結論。
- 原文引文驗證是字面存在性比對；語意支持、請求項解釋、效益證實和法域差異仍需人工查核。
- 大量專利與多裝置同時編輯尚需壓力測試：目前專案物件內保存審閱、分類、地景及策略快照，沿用 RC 同步與備份，可能受單筆同步大小限制。
- Office 輸出採 OOXML 基礎版；PDF 需瀏覽器列印；真實 EPO、模型、瀏覽器及 Cloudflare 部署需使用者的服務設定及整合測試。CI 使用離線測試，不代表正式 EPO 或模型服務已實測。
