// 專案總覽（進入專利專案的第一頁）：整條流程走到哪、下一步做什麼、手上的專利長什麼樣子、每批匯入的資料。
import { useState } from 'react';
import type { Paper, Project } from '../domain/types';
import { useToast } from '../components/ui';
import { emptyWorkspace, laneOf, reviewFor, type Grade } from './model';
import { combinedSuggestion, passLabel } from './screen';
import { removePapers } from './actions';

const LANES: { id: Grade | 'pending'; label: string; color: string }[] = [
  { id: 'pending', label: '待審', color: '#5b606b' },
  { id: 'A', label: 'A 核心', color: '#b5473c' },
  { id: 'B', label: 'B 相關', color: '#2f8a52' },
  { id: 'C', label: 'C 待確認', color: '#a39434' },
  { id: 'D', label: 'D 排除', color: '#3d6a7a' },
];

const batchOf = (p: Paper) => p.patent?.importSource || (p.source === 'epo' ? 'EPO 檢索' : '其他來源');

export default function Overview({ project, papers, onNavigate }: { project: Project; papers: Paper[]; onNavigate: (tab: string) => void }) {
  const toast = useToast();
  const s = project.patentWorkspace ?? emptyWorkspace();
  const [confirm, setConfirm] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const rs = papers.map((p) => ({ p, r: reviewFor(s, p.id) }));
  const byLane = Object.fromEntries(LANES.map((l) => [l.id, rs.filter((x) => laneOf(x.r) === l.id).length])) as Record<string, number>;
  const graded = papers.length - byLane.pending;
  const screened = rs.filter((x) => combinedSuggestion(x.r.screening)).length;
  const pendingSug = rs.filter((x) => { const c = combinedSuggestion(x.r.screening); return c && !c.accepted && laneOf(x.r) === 'pending'; }).length;
  const included = rs.filter((x) => x.r.relevance === 'included');
  const classified = included.filter((x) => x.r.classificationVersion === s.taxonomy.version && x.r.tags.some((t) => t.confirmed)).length;
  const starred = rs.filter((x) => x.r.starred).length;
  const passes = s.screenPasses ?? [];

  type Step = { no: string; title: string; status: string; done: boolean; tab: string; action: string };
  const steps: Step[] = [
    { no: '①', title: '描述主題、萃取檢索式', status: s.queryPlan ? s.queryPlan.groups.length + ' 個概念 · ' + s.queryPlan.groups.reduce((n, g) => n + g.terms.length, 0) + ' 個同義詞' : '還沒開始', done: !!s.queryPlan, tab: 'topic', action: '描述技術主題' },
    { no: '②', title: '到 DI 檢索、匯入 Excel', status: papers.length ? papers.length + ' 件專利' : '還沒有專利', done: papers.length > 0, tab: 'import', action: '匯入 Excel' },
    { no: '③', title: 'AI 判讀', status: passes.length ? passes.length + ' 輪 · ' + screened + ' 件有建議' + (pendingSug ? '，' + pendingSug + ' 件待採用' : '') : '還沒跑', done: screened > 0 && pendingSug === 0, tab: 'board', action: screened ? '採用 AI 建議' : '在白板按「AI 判讀」' },
    { no: '④', title: '篩選 A／B／C／D', status: graded + ' / ' + papers.length + ' 件已分等級', done: papers.length > 0 && byLane.pending === 0, tab: 'board', action: '到白板拖便利貼' },
    { no: '⑤', title: '分類（魚骨）', status: s.taxonomy.nodes.length ? classified + ' / ' + included.length + ' 件已納入的專利已分類' : '還沒有分類分支', done: included.length > 0 && classified === included.length, tab: 'board', action: '在白板下層建立分支' },
    { no: '⑥', title: '挑出關鍵專利', status: starred + ' 件', done: starred > 0, tab: 'board', action: '在卡片上按 ☆' },
    { no: '⑦', title: '分析與布局策略', status: s.strategy ? s.strategy.opportunities.length + ' 個待調查方向' : '還沒產生', done: !!s.strategy, tab: '布局策略', action: '看矩陣與布局策略' },
  ];
  const next = steps.find((x) => !x.done);

  const batches = [...rs.reduce((m, x) => m.set(batchOf(x.p), [...(m.get(batchOf(x.p)) ?? []), x.p]), new Map<string, Paper[]>())].sort((a, b) => b[1].length - a[1].length);
  const pool = included.length ? included.map((x) => x.p) : papers;
  const count = (keys: string[]) => [...keys.reduce((m, k) => m.set(k, (m.get(k) ?? 0) + 1), new Map<string, number>())];
  const applicants = count(pool.flatMap((p) => p.patent?.applicants.slice(0, 1) ?? [])).sort((a, b) => b[1] - a[1]).slice(0, 6);
  const years = count(pool.map((p) => p.patent?.pubDate?.slice(0, 4) ?? '').filter(Boolean)).sort((a, b) => a[0].localeCompare(b[0])).slice(-12);
  const maxY = Math.max(1, ...years.map((y) => y[1]));
  const maxA = Math.max(1, ...applicants.map((a) => a[1]));

  return (
    <div className="ov">
      <header className="ov-head">
        <div>
          <small>專利布局 · 專案總覽</small>
          <h1>{project.name}</h1>
          <p className="muted">{project.topic || '還沒描述技術主題'}</p>
        </div>
        {next && (
          <div className="ov-next">
            <small>下一步</small>
            <strong>{next.no} {next.title}</strong>
            <button className="btn primary" onClick={() => onNavigate(next.tab)}>{next.action} →</button>
          </div>
        )}
      </header>

      <section className="ov-steps">
        {steps.map((x) => (
          <button key={x.no} className={'ov-step' + (x.done ? ' done' : '') + (x === next ? ' next' : '')} onClick={() => onNavigate(x.tab)}>
            <span className="ov-no">{x.done ? '✓' : x.no}</span>
            <b>{x.title}</b>
            <small>{x.status}</small>
          </button>
        ))}
      </section>

      {papers.length > 0 && (
        <div className="ov-grid">
          <section className="ov-card">
            <h2>篩選進度</h2>
            <div className="ov-bar">{LANES.map((l) => byLane[l.id] ? <span key={l.id} style={{ flex: byLane[l.id], background: l.color }} title={l.label + ' ' + byLane[l.id]} /> : null)}</div>
            <div className="ov-legend">{LANES.map((l) => <span key={l.id}><i style={{ background: l.color }} />{l.label} <b>{byLane[l.id]}</b></span>)}</div>
            <p className="small muted">專利池 {papers.length} → 納入（A＋B） {included.length} → 關鍵 {starred}</p>
            {passes.length > 0 && <>
              <h3>AI 判讀紀錄</h3>
              <ul className="ov-list">{[...passes].reverse().slice(0, 5).map((x, i) => <li key={i}><span>{passLabel(x.key)}{x.scope === 'recheck' ? '（複查）' : ''}</span><small>{x.count} 件 · {new Date(x.at).toLocaleDateString()}</small></li>)}</ul>
            </>}
          </section>

          <section className="ov-card">
            <h2>{included.length ? '已納入專利' : '全部專利'}的樣貌</h2>
            <h3>主要申請人</h3>
            {applicants.map(([k, n]) => <div key={k} className="ov-hbar"><span title={k}>{k}</span><i><em style={{ width: (n / maxA) * 100 + '%' }} /></i><b>{n}</b></div>)}
            {!applicants.length && <p className="small muted">匯入檔沒有申請人欄。</p>}
            <h3>公開年</h3>
            <div className="ov-years">{years.map(([y, n]) => <div key={y} title={y + '：' + n + ' 件'}><em style={{ height: (n / maxY) * 100 + '%' }} /><small>{y.slice(2)}</small></div>)}</div>
            <button className="btn small ghost" onClick={() => onNavigate('競爭者與趨勢')}>看完整的競爭者與趨勢 →</button>
          </section>

          <section className="ov-card">
            <h2>匯入的資料</h2>
            <p className="small muted">每一批匯入都可以整批刪除，例如檢索式下錯了想重來。單件專利可以在白板的詳細面板刪除，D 排除欄也可以一次清掉。</p>
            <ul className="ov-list">
              {batches.map(([name, ps]) => (
                <li key={name}>
                  <span title={name}>{name}</span>
                  <small>{ps.length} 件</small>
                  {confirm === name
                    ? <span className="row"><button className="btn small danger" disabled={busy} onClick={async () => { setBusy(true); try { await removePapers(project.id, ps.map((p) => p.id)); toast('已刪除「' + name + '」的 ' + ps.length + ' 件專利'); } catch (e) { toast((e as Error).message, true); } finally { setBusy(false); setConfirm(null); } }}>確定刪除</button><button className="btn small ghost" onClick={() => setConfirm(null)}>取消</button></span>
                    : <button className="btn small ghost" onClick={() => setConfirm(name)} title="刪除這批匯入的專利與審閱紀錄">🗑</button>}
                </li>
              ))}
            </ul>
            <button className="btn small" onClick={() => onNavigate('import')}>＋ 再匯入一批</button>
          </section>
        </div>
      )}
    </div>
  );
}
