// 準備階段的兩個分頁：
// ① 主題與檢索式：用自然語言描述技術主題 → AI 拆成「概念 × 同義詞」＋分類號 → 程式組出 Derwent Innovation 檢索式，複製到 DI 檢索
// ② 匯入 Excel：把 DI 匯出的 Excel（含 PDF Copy 連結）匯入，每一件專利變成白板上的一張便利貼
import { useEffect, useState } from 'react';
import { updateProject } from '../db/repo';
import type { Project } from '../domain/types';
import { getActiveProvider } from '../ai/registry';
import { useToast } from '../components/ui';
import { emptyWorkspace } from './model';
import { DI_FIELDS, derwentQuery, epoCql, genericQuery, parseTerms, type DiField, type QueryPlan } from './query';
import { extractQuery, importPatentFile, importPatentText, saveQueryPlan, searchEpo, type ImportReport } from './actions';
import { SAMPLE_SOURCE, sampleCsv } from './sample';

function useRun() {
  const toast = useToast();
  const [busy, setBusy] = useState('');
  const run = async (label: string, fn: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(label);
    try { await fn(); } catch (e) { toast((e as Error).message, true); } finally { setBusy(''); }
  };
  return { busy, run, toast };
}

function CopyBox({ label, text, hint }: { label: string; text: string; hint?: string }) {
  const [done, setDone] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 1600); } catch { /* 瀏覽器不允許時讓使用者自己選取 */ }
  };
  return (
    <div className="ph-copy">
      <div className="ph-copy-head"><span>{label}</span>{hint && <small>{hint}</small>}<span className="spacer" /><button className="btn small primary" disabled={!text} onClick={() => void copy()}>{done ? '已複製 ✓' : '複製'}</button></div>
      <pre tabIndex={0}>{text || '（先在上面填概念與同義詞）'}</pre>
    </div>
  );
}

const blankPlan = (topic: string): QueryPlan => ({ topic, groups: [{ concept: '概念一', terms: [] }, { concept: '概念二', terms: [] }], ipc: [], cpc: [], notes: '', at: new Date().toISOString(), model: '手動' });

export function TopicStep({ project, onNext }: { project: Project; onNext: () => void }) {
  const { busy, run, toast } = useRun();
  const provider = getActiveProvider();
  const saved = (project.patentWorkspace ?? emptyWorkspace()).queryPlan;
  const [topic, setTopic] = useState(project.topic || '');
  const [plan, setPlan] = useState<QueryPlan | undefined>(saved);
  const [field, setField] = useState<DiField>('CTB');
  const [withClasses, setWithClasses] = useState(false);
  const [limit, setLimit] = useState(200);
  // 只有 AI 重新產生（at 變了）才覆蓋畫面上的草稿
  useEffect(() => { setPlan(saved); }, [saved?.at]); // eslint-disable-line react-hooks/exhaustive-deps

  const update = (next: QueryPlan) => { setPlan(next); void saveQueryPlan(project.id, next); };
  const setGroup = (i: number, g: Partial<QueryPlan['groups'][number]>) => plan && update({ ...plan, groups: plan.groups.map((x, j) => (j === i ? { ...x, ...g } : x)) });
  const codes = (t: string) => [...new Set(t.split(/[\s,，;；]+/).map((x) => x.toUpperCase()).filter(Boolean))];
  const di = plan ? derwentQuery(plan, field, withClasses) : '';

  return (
    <div className="ph-step">
      <section className="ph-card">
        <div className="ph-step-no">①</div>
        <h2>你要分析什麼技術？</h2>
        <p className="muted">用一兩句話描述就好，像跟同事說明一樣：技術是什麼、用在哪裡、你在意的重點。AI 會拆成幾個必須同時出現的概念，各自列出英文同義詞。</p>
        <textarea className="ph-topic" rows={3} value={topic} onChange={(e) => setTopic(e.target.value)} onBlur={() => topic.trim() !== (project.topic || '') && void updateProject(project.id, { topic: topic.trim() })}
          placeholder="例如：在厭氧消化槽裡添加導電碳材料（活性碳、生物炭）促進直接種間電子傳遞，提高沼氣產量" />
        <div className="row">
          <button className="btn primary" disabled={!!busy || !topic.trim()} onClick={() => void run('AI 萃取檢索式', async () => { const p = await extractQuery(project, provider, topic); setPlan(p); toast('已拆成 ' + p.groups.length + ' 個概念，請檢查同義詞'); })}>🧭 AI 萃取檢索式</button>
          {!plan && <button className="btn ghost" disabled={!!busy} onClick={() => update(blankPlan(topic))}>自己填概念</button>}
          {busy && <span className="badge warn" role="status">{busy}…</span>}
        </div>
      </section>

      {plan && (
        <section className="ph-card">
          <h2>概念與同義詞</h2>
          <p className="muted">同一個概念內的詞用 OR 連起來，不同概念之間用 AND。一行一個詞，可以用 * 截字（例如 digest*）。改完會自動更新下方的檢索式。</p>
          <div className="ph-groups">
            {plan.groups.map((g, i) => (
              <div key={plan.at + ':' + i} className="ph-group-card">
                <div className="row">
                  <input className="ph-concept" defaultValue={g.concept} onBlur={(e) => e.target.value.trim() !== g.concept && setGroup(i, { concept: e.target.value.trim() || g.concept })} aria-label="概念名稱" />
                  <button className="btn small ghost" title="移除這個概念" onClick={() => update({ ...plan, groups: plan.groups.filter((_, j) => j !== i) })} disabled={plan.groups.length <= 1}>✕</button>
                </div>
                <textarea rows={Math.max(4, g.terms.length + 1)} defaultValue={g.terms.join('\n')} onBlur={(e) => { const t = parseTerms(e.target.value); if (t.join('\n') !== g.terms.join('\n')) setGroup(i, { terms: t }); }} aria-label={g.concept + ' 的同義詞'} placeholder={'anaerobic digest*\nbiogas'} />
                {i < plan.groups.length - 1 && <span className="ph-and">AND</span>}
              </div>
            ))}
            {plan.groups.length < 6 && <button className="ph-add-group" onClick={() => update({ ...plan, groups: [...plan.groups, { concept: '新概念', terms: [] }] })}>＋ 概念</button>}
          </div>
          <div className="ph-classes">
            <label className="field"><span>IPC（選填，空白或逗號分隔）</span><input type="text" key={plan.at + 'ipc'} defaultValue={plan.ipc.join(', ')} onBlur={(e) => update({ ...plan, ipc: codes(e.target.value) })} placeholder="C02F11/04, C12P5/02" /></label>
            <label className="field"><span>CPC（選填）</span><input type="text" key={plan.at + 'cpc'} defaultValue={plan.cpc.join(', ')} onBlur={(e) => update({ ...plan, cpc: codes(e.target.value) })} placeholder="Y02E50/30" /></label>
          </div>
          {plan.notes && <p className="ph-notes">💡 {plan.notes}</p>}
          <p className="small muted">{plan.model === '手動' ? '手動建立' : 'AI 建議（' + plan.model + '）'} · {new Date(plan.at).toLocaleString()}　AI 給的詞與分類號只是起點，請依你的專業增刪。</p>
        </section>
      )}

      {plan && (
        <section className="ph-card">
          <h2>複製到 Derwent Innovation 檢索</h2>
          <div className="row ph-di-opts">
            <label className="field inline"><span>檢索欄位</span>
              <select value={field} onChange={(e) => setField(e.target.value as DiField)}>{DI_FIELDS.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}</select>
            </label>
            <label className="row small"><input type="checkbox" checked={withClasses} onChange={(e) => setWithClasses(e.target.checked)} disabled={!plan.ipc.length && !plan.cpc.length} /> 加上 IPC／CPC 限縮</label>
          </div>
          <CopyBox label="Derwent Innovation" hint="貼到 Expert Search" text={di} />
          <ol className="ph-howto">
            <li>到 Derwent Innovation → Search → <b>Expert Search</b>，貼上檢索式。命中太多就改用 TAB 欄位或加上分類號，太少就改 ALLD 或補同義詞。</li>
            <li>在結果清單選取要分析的專利 → <b>Export</b> → 格式選 <b>Excel（.xlsx）</b>。</li>
            <li>欄位至少勾：公開號、Title、DWPI Title、Abstract、DWPI Abstract（或 Novelty／Use／Advantage）、Assignee、日期、IPC／CPC，以及 <b>PDF Copy</b>（每件專利的 PDF 連結）。想讓 AI 讀請求項就再勾 Claims 或 First Claim。</li>
            <li>下載後回到「② 匯入 Excel」。</li>
          </ol>
          <p className="small muted">欄位代碼與 ADJ／OR／AND 語法是依 DI 的說明組合的；如果 DI 回報語法錯誤，以 DI 內建的欄位清單為準微調，或用下面的通用格式。</p>
          <details className="ph-more">
            <summary>其他資料庫的寫法</summary>
            <CopyBox label="通用布林式" hint="Google Patents、Espacenet、多數資料庫" text={genericQuery(plan)} />
            <CopyBox label="EPO OPS CQL" hint="標題或摘要（ta）" text={epoCql(plan)} />
          </details>
          <details className="ph-more">
            <summary>沒有 DI？直接用 EPO 檢索（需 EPO OPS 金鑰）</summary>
            <div className="row" style={{ marginTop: 8 }}>
              <label className="row small">最多<input type="number" min={1} max={2000} value={limit} onChange={(e) => setLimit(Number(e.target.value))} style={{ width: 90 }} />件</label>
              <button className="btn" disabled={!!busy || !epoCql(plan)} onClick={() => void run('EPO 檢索中', async () => { const r = await searchEpo(project, topic || project.name, genericQuery(plan), limit); toast('已加入 ' + r.added + ' 件（EPO 命中 ' + (r.total ?? '未知') + ' 件）'); onNext(); })}>用 EPO 檢索並加入白板</button>
            </div>
          </details>
          <div className="row" style={{ marginTop: 14 }}><span className="spacer" /><button className="btn primary" onClick={onNext}>下一步：匯入 Excel →</button></div>
        </section>
      )}
    </div>
  );
}

const today = () => new Date().toISOString().slice(0, 10);

export function ImportStep({ project, count, onDone, onBack }: { project: Project; count: number; onDone: () => void; onBack: () => void }) {
  const { busy, run, toast } = useRun();
  const [source, setSource] = useState('Derwent Innovation 匯出 ' + today());
  const [drag, setDrag] = useState(false);
  const [report,setReport]=useState<ImportReport|null>(null);
  const importFile = (f: File) => run('匯入中', async () => {
    setReport(null);
    const n = await importPatentFile(project.id, f, source.trim() || f.name,setReport);
    toast('已處理 ' + n + ' 件專利；請核對下方實際寫入資料庫的欄位數量。');
  });
  return (
    <div className="ph-step">
      <section className="ph-card">
        <div className="ph-step-no">②</div>
        <h2>匯入 Derwent Innovation 的 Excel</h2>
        <p className="muted">一列一件專利，匯入後每件就是白板上的一張便利貼。依公開號自動去重，重複匯入會補充摘要、DWPI 摘要與請求項，不新增重複卡片，也保留人工審閱。{count > 0 && <> 目前已有 <b>{count}</b> 件。</>}</p>
        <label className="field"><span>這批資料的來源（會記在每件專利上）</span><input type="text" value={source} onChange={(e) => setSource(e.target.value)} /></label>
        <label className={'ph-drop' + (drag ? ' over' : '') + (busy ? ' busy' : '')}
          onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
          onDrop={(e) => { e.preventDefault(); setDrag(false); const f = e.dataTransfer.files[0]; if (f) void importFile(f); }}>
          <input type="file" disabled={!!busy} accept=".xlsx,.csv,.tsv,text/csv,text/tab-separated-values,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void importFile(f); }} />
          <strong>{busy ? busy + '…' : '把 .xlsx 拖到這裡，或按一下選檔'}</strong>
          <small>也接受 CSV、TSV；每次 5,000 筆內</small>
        </label>
        {report&&<section className="stack" role="status"><h3>匯入後資料庫檢查（{report.total} 件）</h3>
          <p>原始摘要 {report.abstract}/{report.total} · DWPI 摘要 {report.dwpiAbstract}/{report.total} · Claims {report.claims}/{report.total} · PDF 連結 {report.pdf}/{report.total}</p>
          {(!report.abstract||!report.claims)&&<p className="warn-text">摘要或請求項尚未寫入；請確認匯出檔案欄位。</p>}
        </section>}
        <div className="row" style={{ marginTop: 12 }}>
          <button className="btn ghost" onClick={onBack}>← 回到檢索式</button>
          <span className="spacer" />
          <button className="btn ghost" disabled={!!busy} onClick={() => void run('載入示範專利', async () => { const n = await importPatentText(project.id, sampleCsv(), SAMPLE_SOURCE); toast('已加入 ' + n + ' 件虛構示範專利'); onDone(); })}>沒有檔案？載入虛構示範專利</button>
          {count > 0 && <button className="btn primary" onClick={onDone}>到白板分類 →</button>}
        </div>
      </section>
      <section className="ph-card">
        <h2>會讀哪些欄位</h2>
        <table className="ph-cols">
          <tbody>
            <tr><th>公開號</th><td>Publication Number、Publication Number - Original、公開號、公告號</td></tr>
            <tr><th>標題</th><td>Title、Title - Original；<b>DWPI Title</b> 會當作便利貼上的整理標題</td></tr>
            <tr><th>摘要</th><td>Abstract；<b>DWPI 摘要</b>（Abstract - DWPI，或 Novelty／Use／Advantage 各欄）會另外保存，AI 判讀時可以單獨選</td></tr>
            <tr><th>請求項</th><td>Claims、First Claim、Independent Claims、請求項（選填，AI 判讀可以只讀請求項）</td></tr>
            <tr><th>PDF 連結</th><td><b>PDF Copy</b>、PDF、PDF Link、原文連結。儲存格超連結及 DI 的可點擊圖片也可讀取，卡片和詳細面板會出現 📄 PDF</td></tr>
            <tr><th>申請人</th><td>Assignee - Standardized、Assignee - Original、Optimized Assignee、專利權人</td></tr>
            <tr><th>日期</th><td>Publication Date、Application Date、Priority Date - Earliest</td></tr>
            <tr><th>分類與家族</th><td>IPC - Current、CPC - Current、DWPI Family ID、INPADOC Family ID</td></tr>
          </tbody>
        </table>
        <p className="small muted">如果 PDF 連結打不開，先確認這個瀏覽器已登入 Derwent Innovation。</p>
      </section>
    </div>
  );
}
