// 專利白板（雙層看板，Mothership 風格）：上層依相關性篩選（待審／A／B／C／D／★ 關鍵），
// 下層依分類分支歸納（魚骨邊審邊長）。卡片可以在欄與欄、上層與下層之間拖曳。
// 所有動作寫回同一份資料，表格、魚骨圖、矩陣與報告同步更新。
import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo, useState, useEffect } from 'react';
import { poolChunks } from '../db/repo';
import type { Paper, Project } from '../domain/types';
import { getActiveProvider } from '../ai/registry';
import { espacenetUrl } from '../sources/epo';
import { Dialog, useToast } from '../components/ui';
import {
  defaultProfile, dimensionNames, dimensions, emptyWorkspace, laneOf, publicationKey, reviewFor,
  type Dimension, type Grade, type PatentReview, type PatentWorkspaceState, type Taxon,
} from './model';
import {
  acceptSuggestions, addBranch, approveTaxonomy, classifyBatch, importPatentFile, importPatentText, moveTag,
  proposeTaxonomy, screenBatch, searchEpo, setGrade, setNote, setProfile, setStar, suggestQuery, toggleTag,
} from './actions';
import { SAMPLE_SOURCE, sampleCsv } from './sample';
import './canvas.css';

interface Lane { id: string; title: string; hint: string; color: string }

// 上層：篩選（PDF 第五節 A／B／C／D）＋關鍵專利（第八節）
const SCREEN_LANES: Lane[] = [
  { id: 'pending', title: '待審', hint: '不確定就留著，不要急著排除', color: '#3a3e47' },
  { id: 'A', title: 'A　核心相關', hint: '與自身核心技術直接相關', color: '#7b2a24' },
  { id: 'B', title: 'B　相關技術', hint: '相關或替代技術，納入分類', color: '#1e6a3c' },
  { id: 'C', title: 'C　待確認', hint: '周邊技術或資訊不足', color: '#6e6522' },
  { id: 'D', title: 'D　排除', hint: '明顯無關，保留紀錄供抽查', color: '#2b4a56' },
];
const STAR_LANE: Lane = { id: 'star', title: '★　關鍵專利', hint: '細讀請求項、比對自身技術、思考迴避設計', color: '#4f4a7d' };
const BRANCH_COLORS = ['#1f5a37', '#2b4a56', '#8b3d1d', '#4f4a7d', '#7b2a24', '#6e6522', '#1e6a3c', '#5a2d4f'];
const UNSORTED: Lane = { id: '__none', title: '未分類', hint: '已納入（A、B）但這個維度還沒分到分支', color: '#3a3e47' };

/** 依樹狀順序攤平分類節點，子分支名稱前面加上父分支 */
function flatten(nodes: Taxon[], dim: Dimension): { node: Taxon; label: string }[] {
  const out: { node: Taxon; label: string }[] = [];
  const walk = (parent: string | null, prefix: string) => {
    for (const n of nodes.filter((x) => x.dimension === dim && x.parentId === parent)) {
      out.push({ node: n, label: prefix + n.name });
      walk(n.id, prefix + n.name + ' › ');
    }
  };
  walk(null, '');
  return out;
}

const suggestionOf = (r: PatentReview) => r.screening?.abstract ?? r.screening?.title ?? r.screening?.claims;
const DRAG = 'application/x-patent-card';
type Tier = 'top' | 'bottom';

function Card({ paper, review, tier, gradeColor, aiTag, tags, selected, onOpen, onAccept, onStar }: {
  paper: Paper; review: PatentReview; tier: Tier; gradeColor: string; aiTag?: string; tags: string[]; selected: boolean;
  onOpen: () => void; onAccept: () => void; onStar: () => void;
}) {
  const sug = suggestionOf(review);
  const showSug = tier === 'top' && sug && !sug.accepted;
  return (
    <div
      className={'kb-card' + (selected ? ' selected' : '')} draggable
      onDragStart={(e) => { e.dataTransfer.setData(DRAG, JSON.stringify({ id: paper.id, tier })); e.dataTransfer.effectAllowed = 'move'; (e.currentTarget as HTMLElement).classList.add('dragging'); }}
      onDragEnd={(e) => (e.currentTarget as HTMLElement).classList.remove('dragging')}
      onClick={onOpen} role="button" tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && onOpen()}
    >
      <div className="kb-pills">
        <span className="kb-pill" style={{ background: gradeColor }}>{publicationKey(paper)}</span>
        {showSug && (
          <button className="kb-pill ai" onClick={(e) => { e.stopPropagation(); onAccept(); }} title={sug.reason + '（按一下採用）'}>
            AI {sug.decision === 'included' ? '建議納入' : sug.decision === 'excluded' ? '建議排除' : '不確定'} ✓
          </button>
        )}
        {aiTag && <span className="kb-pill dashed" title="AI 建議的分類，拖到分支或在右側確認後才算數">AI：{aiTag}</span>}
        <button className={'kb-star' + (review.starred ? ' on' : '')} onClick={(e) => { e.stopPropagation(); onStar(); }} title={review.starred ? '取消關鍵專利' : '標為關鍵專利'}>{review.starred ? '★' : '☆'}</button>
      </div>
      <div className="kb-title">{review.normalizedTitle || paper.title}</div>
      <div className="kb-meta">{paper.patent?.applicants[0] ?? '申請人未知'}{paper.patent?.pubDate ? ' · ' + paper.patent.pubDate.slice(0, 4) : ''}{!paper.abstract ? ' · 僅標題' : ''}</div>
      {tags.length > 0 && <div className="kb-tags">{tags.map((t) => <span key={t}>{t}</span>)}</div>}
    </div>
  );
}

function Column({ lane, count, children, folded, onDrop, footer }: {
  lane: Lane; count: number; children: React.ReactNode; folded?: { label: string; cards: React.ReactNode[] };
  onDrop: (id: string, from: Tier) => void; footer?: React.ReactNode;
}) {
  const [over, setOver] = useState(false);
  const [open, setOpen] = useState(false);
  const empty = !count || (folded && count === folded.cards.length && !open);
  return (
    <section
      className={'kb-col' + (over ? ' over' : '')} style={{ '--c': lane.color } as React.CSSProperties}
      onDragOver={(e) => { if (e.dataTransfer.types.includes(DRAG)) { e.preventDefault(); setOver(true); } }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false); }}
      onDrop={(e) => { e.preventDefault(); setOver(false); try { const d = JSON.parse(e.dataTransfer.getData(DRAG)); onDrop(d.id, d.tier); } catch { /* 不是卡片 */ } }}
    >
      <header className="kb-col-head">
        <h3 title={lane.hint}>{lane.title}</h3>
        <span className="kb-count">{count}</span>
      </header>
      <div className="kb-col-hint">{lane.hint}</div>
      <div className="kb-list">
        {children}
        {empty && <div className="kb-drop">拖曳卡片到這裡</div>}
      </div>
      {folded && folded.cards.length > 0 && (
        <div className="kb-fold">
          <button onClick={() => setOpen((v) => !v)} aria-expanded={open}><span className={'kb-caret' + (open ? ' open' : '')}>›</span> ✓ {folded.label} {folded.cards.length} 張</button>
          {open && <div className="kb-list">{folded.cards}</div>}
        </div>
      )}
      {footer}
    </section>
  );
}

export default function PatentCanvas({ project, onTable, onSettings }: { project: Project; onTable: (tab?: string) => void; onSettings: () => void }) {
  const toast = useToast();
  const provider = getActiveProvider();
  const s: PatentWorkspaceState = useMemo(() => project.patentWorkspace ?? emptyWorkspace(), [project.patentWorkspace]);
  const data = useLiveQuery(() => poolChunks(project.id, project.currentPoolVersion), [project.id, project.currentPoolVersion]);
  const papers = useMemo(() => (data?.papers ?? []).filter((p) => !!p.patent), [data]);
  const allChunks = data?.chunks ?? [];
  const [dim, setDim] = useState<Dimension>('technology');
  const [selected, setSelected] = useState<string | null>(null);
  const [busy, setBusy] = useState('');
  const [adding, setAdding] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [lowerOpen, setLowerOpen] = useState(true);
  const [query, setQuery] = useState('');
  const [newBranch, setNewBranch] = useState<string | null>(null);

  const run = async (label: string, fn: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(label);
    try { await fn(); } catch (e) { toast((e as Error).message, true); } finally { setBusy(''); }
  };

  const tagsOf = (r: PatentReview) => (r.classificationVersion === s.taxonomy.version ? r.tags : []);
  const branches = flatten(s.taxonomy.nodes, dim);
  const allBranches = dimensions.flatMap((d) => flatten(s.taxonomy.nodes, d));
  const q = query.trim().toLowerCase();
  const shown = papers.filter((p) => !q || [publicationKey(p), p.title, reviewFor(s, p.id).normalizedTitle, ...(p.patent?.applicants ?? [])].join(' ').toLowerCase().includes(q));
  const gradeColor = (r: PatentReview) => (r.starred ? STAR_LANE.color : (SCREEN_LANES.find((l) => l.id === laneOf(r)) ?? SCREEN_LANES[0]).color);
  const topLane = (r: PatentReview) => (r.starred && r.relevance === 'included' ? 'star' : laneOf(r));
  const bottomPlace = (r: PatentReview) => {
    const mine = branches.filter((b) => tagsOf(r).some((t) => t.taxonId === b.node.id));
    const confirmed = mine.filter((b) => tagsOf(r).some((t) => t.taxonId === b.node.id && t.confirmed));
    const first = confirmed[0] ?? mine[0];
    return { lane: first ? first.node.id : '__none', aiTag: first && !confirmed.length ? first.label : undefined };
  };
  const confirmedLabels = (r: PatentReview) => allBranches.filter((b) => tagsOf(r).some((t) => t.taxonId === b.node.id && t.confirmed)).map((b) => b.label);

  const card = (p: Paper, tier: Tier) => {
    const r = reviewFor(s, p.id);
    const place = tier === 'bottom' ? bottomPlace(r) : null;
    const tags = tier === 'top' ? confirmedLabels(r).slice(0, 3) : branches.filter((b) => b.node.id !== place?.lane && tagsOf(r).some((t) => t.taxonId === b.node.id)).map((b) => b.label).slice(0, 3);
    return (
      <Card key={tier + p.id} paper={p} review={r} tier={tier} gradeColor={gradeColor(r)} aiTag={place?.aiTag} tags={tags} selected={selected === p.id}
        onOpen={() => setSelected(p.id)}
        onAccept={() => void run('採用 AI 建議', () => acceptSuggestions(project.id, [p.id]))}
        onStar={() => void run('關鍵專利', () => setStar(project.id, p.id, !r.starred))} />
    );
  };

  // 拖到上層：改等級／關鍵
  const dropTop = (laneId: string) => (id: string) => {
    const r = reviewFor(s, id);
    if (topLane(r) === laneId) return;
    if (laneId === 'star') void run('關鍵專利', async () => { if (r.relevance !== 'included') await setGrade(project.id, [id], 'A'); await setStar(project.id, id, true); });
    else void run('移動', async () => { if (r.starred) await setStar(project.id, id, false); await setGrade(project.id, [id], laneId as Grade | 'pending'); });
  };
  // 拖到下層：從下層拖＝換分支；從上層拖＝加上這個分支（尚未納入的先放進 B）
  const dropBottom = (laneId: string) => (id: string, from: Tier) => {
    const r = reviewFor(s, id);
    const cur = bottomPlace(r).lane;
    if (from === 'bottom' && cur === laneId) return;
    if (from === 'top' && laneId === '__none') return;
    void run('分類', async () => {
      if (r.relevance !== 'included') await setGrade(project.id, [id], 'B');
      await moveTag(project.id, id, dim, from === 'bottom' && cur !== '__none' ? cur : null, laneId === '__none' ? null : laneId);
    });
  };

  const byTop = new Map<string, Paper[]>([...SCREEN_LANES, STAR_LANE].map((l) => [l.id, []]));
  for (const p of shown) byTop.get(topLane(reviewFor(s, p.id)))?.push(p);
  const included = shown.filter((p) => reviewFor(s, p.id).relevance === 'included');
  const byBottom = new Map<string, Paper[]>([UNSORTED.id, ...branches.map((b) => b.node.id)].map((id) => [id, []]));
  for (const p of included) byBottom.get(bottomPlace(reviewFor(s, p.id)).lane)?.push(p);
  const isClassified = (p: Paper) => confirmedLabels(reviewFor(s, p.id)).length > 0;

  const pendingSug = papers.filter((p) => { const r = reviewFor(s, p.id); const x = suggestionOf(r); return x && !x.accepted && laneOf(r) === 'pending'; });
  const counts = { total: papers.length, included: papers.filter((p) => reviewFor(s, p.id).relevance === 'included').length, key: papers.filter((p) => reviewFor(s, p.id).starred).length };
  const sel = papers.find((p) => p.id === selected) ?? null;
  const addFooter = <button className="kb-add" onClick={() => setAdding(true)}>＋ 新增卡片</button>;

  return (
    <div className="pc-canvas">
      <div className="kb-head">
        <h1>專利白板</h1>
        <span className="kb-head-hint">上層依相關性篩選，下層依分類分支歸納；卡片可以左右、上下互相拖曳</span>
        <span className="spacer" />
        {busy && <span className="badge warn" role="status">{busy}…</span>}
        <button className="btn" onClick={() => onTable()} title="表格、魚骨圖、矩陣、競爭者、地景、布局策略與報告">▦ 表格與分析</button>
        <button className="btn" onClick={onSettings}>⚙️ AI／EPO</button>
      </div>
      <div className="kb-tools">
        <label className="kb-search"><span aria-hidden="true">⌕</span><input type="text" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜尋專利、申請人…" /></label>
        <ProfileCard project={project} state={s} open={profileOpen} onToggle={() => setProfileOpen((v) => !v)} />
        <span className="kb-funnel" title="專利收斂漏斗">專利池 <b>{counts.total}</b> → 納入 <b>{counts.included}</b> → 關鍵 <b>{counts.key}</b></span>
        <span className="spacer" />
        <button className="btn" disabled={!!busy} onClick={() => void run('AI 初審', async () => { const n = await screenBatch(project, provider, papers, allChunks, setBusy); toast('已為 ' + n + ' 件專利建立初審建議；按卡片上的 ✓ 採用'); })}>🧭 AI 初審</button>
        <button className="btn" disabled={!!busy || !pendingSug.length} onClick={() => void run('採用 AI 建議', () => acceptSuggestions(project.id, pendingSug.map((p) => p.id)))}>✓ 全部採用（{pendingSug.length}）</button>
        <button className="btn primary" onClick={() => setAdding(true)}>＋ 加入專利</button>
      </div>

      {s.taxonomy.nodes.length > 0 && !s.taxonomy.approved && (
        <div className="pc-banner">
          AI 提議了分類字典 v{s.taxonomy.version}（{s.taxonomy.nodes.length} 個分支）。看過覺得可以，再請 AI 批次分類。
          <button className="btn small primary" onClick={() => void run('核准分類字典', () => approveTaxonomy(project.id))}>核准這版分類</button>
        </div>
      )}

      <div className="kb-scroll">
        {papers.length === 0 && data ? (
          <div className="kb-empty">
            <h2>先把專利放上白板</h2>
            <p className="muted">從 EPO 檢索，或匯入你手上的 Excel／CSV（DWPI 匯出檔也可以）。沒有資料也可以先用虛構的示範專利試試看怎麼拖。</p>
            <div className="row">
              <button className="btn primary" onClick={() => setAdding(true)}>加入專利</button>
              <button className="btn" onClick={() => void run('載入示範專利', async () => { const n = await importPatentText(project.id, sampleCsv(), SAMPLE_SOURCE); toast('已加入 ' + n + ' 件虛構示範專利'); })}>載入示範專利</button>
            </div>
          </div>
        ) : (
          <>
            <div className="kb-row">
              {SCREEN_LANES.map((lane) => {
                const list = byTop.get(lane.id) ?? [];
                const foldDone = lane.id === 'A' || lane.id === 'B';
                const open = lane.id === 'D' ? [] : foldDone ? list.filter((p) => !isClassified(p)) : list;
                const done = lane.id === 'D' ? list : foldDone ? list.filter(isClassified) : [];
                return (
                  <Column key={lane.id} lane={lane} count={list.length} onDrop={dropTop(lane.id)}
                    folded={lane.id === 'D' || foldDone ? { label: lane.id === 'D' ? '已排除' : '已分類', cards: done.map((p) => card(p, 'top')) } : undefined}
                    footer={lane.id === 'pending' ? addFooter : undefined}>
                    {open.map((p) => card(p, 'top'))}
                  </Column>
                );
              })}
              <Column lane={STAR_LANE} count={byTop.get('star')!.length} onDrop={dropTop('star')}
                footer={<button className="kb-add" onClick={() => onTable('布局策略')}>📑 請求項比對與布局策略</button>}>
                {byTop.get('star')!.map((p) => card(p, 'top'))}
              </Column>
            </div>

            <div className="kb-divider"><span>⋯</span></div>

            <section className={'kb-tier' + (lowerOpen ? ' open' : '')}>
              <header className="kb-tier-head">
                <button className="kb-tier-toggle" onClick={() => setLowerOpen((v) => !v)} aria-expanded={lowerOpen}>
                  <span className={'kb-caret' + (lowerOpen ? ' open' : '')}>›</span> 分類魚骨
                </button>
                <span className="kb-count">{branches.length}</span>
                <span className="muted small">個{dimensionNames[dim]}分支 · 只放已納入（A、B）的專利</span>
                <span className="kb-dims">{dimensions.map((d) => <button key={d} className={'chip' + (dim === d ? ' on' : '')} onClick={() => setDim(d)}>{dimensionNames[d]}</button>)}</span>
                <span className="spacer" />
                <button className="btn small" disabled={!!busy} onClick={() => void run('AI 建議分類字典', async () => { await proposeTaxonomy(project, provider, papers, allChunks); toast('分類字典草案已建立，請檢查後核准'); })}>🧭 AI 建議分類字典</button>
                <button className="btn small" disabled={!!busy || !s.taxonomy.nodes.length} onClick={() => void run('AI 批次分類', async () => { const n = await classifyBatch(project, provider, papers, setBusy); toast('已分類 ' + n + ' 件；虛線標籤是 AI 建議，拖動或確認後才算數'); })}>🏷 AI 批次分類</button>
              </header>
              {lowerOpen && (
                <div className="kb-row">
                  {[UNSORTED, ...branches.map((b, i) => ({ id: b.node.id, title: b.label, hint: dimensionNames[dim] + '分支', color: BRANCH_COLORS[i % BRANCH_COLORS.length] }))].map((lane) => (
                    <Column key={lane.id} lane={lane} count={byBottom.get(lane.id)?.length ?? 0} onDrop={dropBottom(lane.id)}>
                      {(byBottom.get(lane.id) ?? []).map((p) => card(p, 'bottom'))}
                    </Column>
                  ))}
                  <div className="kb-newcol">
                    {newBranch === null ? (
                      <button className="kb-plus" onClick={() => setNewBranch('')} title={'新增' + dimensionNames[dim] + '分支'} aria-label="新增分支">＋</button>
                    ) : (
                      <form className="kb-newform" onSubmit={(e) => { e.preventDefault(); const n = newBranch; void run('新增分支', async () => { await addBranch(project.id, dim, n, null); setNewBranch(null); }); }}>
                        <input autoFocus type="text" value={newBranch} onChange={(e) => setNewBranch(e.target.value)} placeholder={'新的' + dimensionNames[dim] + '分支，例如：導電碳材料'} onKeyDown={(e) => e.key === 'Escape' && setNewBranch(null)} />
                        <div className="row"><button className="btn small primary" disabled={!newBranch.trim()}>新增分支</button><button type="button" className="btn small ghost" onClick={() => setNewBranch(null)}>取消</button></div>
                      </form>
                    )}
                  </div>
                </div>
              )}
            </section>
          </>
        )}
      </div>

      {sel && <DetailPanel project={project} state={s} paper={sel} onClose={() => setSelected(null)} run={run} />}
      {adding && <AddDialog project={project} onClose={() => setAdding(false)} />}
    </div>
  );
}

function ProfileCard({ project, state, open, onToggle }: { project: Project; state: PatentWorkspaceState; open: boolean; onToggle: () => void }) {
  const [items, setItems] = useState(state.profile ?? defaultProfile());
  useEffect(() => setItems(state.profile ?? defaultProfile()), [state.profile]);
  const filled = items.filter((x) => x.value.trim()).length;
  const commit = () => { if (JSON.stringify(items) !== JSON.stringify(state.profile ?? defaultProfile())) void setProfile(project.id, items); };
  return (
    <aside className={'pc-profile' + (open ? ' open' : '')}>
      <button className="pc-profile-head" onClick={onToggle} aria-expanded={open}>
        <span className="pc-profile-kicker">自身技術輪廓</span>
        <span className="pc-profile-topic">{project.topic || project.name}</span>
        <span className="muted small">{filled}/{items.length} 項 {open ? '▾' : '▸'}</span>
      </button>
      {open && (
        <div className="pc-profile-body">
          <p className="small muted">寫下自己的研發方向。AI 初審與分類會參考這些內容；關鍵專利階段用來逐項比對。未公開的技術請改用本機模型。</p>
          {items.map((it, i) => (
            <label key={it.label} className="pc-profile-row">
              <span>{it.label}</span>
              <input type="text" value={it.value} onChange={(e) => setItems(items.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))} onBlur={commit} placeholder="—" />
            </label>
          ))}
        </div>
      )}
    </aside>
  );
}

function DetailPanel({ project, state, paper, onClose, run }: { project: Project; state: PatentWorkspaceState; paper: Paper; onClose: () => void; run: (l: string, fn: () => Promise<unknown>) => Promise<void> }) {
  const r = reviewFor(state, paper.id);
  const sug = suggestionOf(r);
  const lane = laneOf(r);
  const [note, setNoteText] = useState(r.note);
  useEffect(() => setNoteText(r.note), [paper.id, r.note]);
  const tags = r.classificationVersion === state.taxonomy.version ? r.tags : [];
  return (
    <aside className="pc-detail-panel" aria-label="專利內容">
      <header>
        <span className="badge">{publicationKey(paper)}</span>
        <span className="spacer" />
        <a className="btn small ghost" href={espacenetUrl(paper.patent!)} target="_blank" rel="noreferrer">Espacenet ↗</a>
        <button className="btn small ghost" onClick={onClose} aria-label="關閉">✕</button>
      </header>
      <h2>{r.normalizedTitle || paper.title}</h2>
      {r.normalizedTitle && <p className="small muted">原始標題：{paper.title}　（整理標題由 AI 或匯入資料提供，不是 DWPI）</p>}
      <p className="small muted">{paper.patent?.applicants.join('、') || '申請人未知'} · 公開 {paper.patent?.pubDate ?? '日期未知'}{paper.patent?.ipc?.length ? ' · ' + paper.patent.ipc.slice(0, 3).join('、') : ''}</p>

      <div className="pc-grade">
        {(['A', 'B', 'C', 'D'] as Grade[]).map((g) => (
          <button key={g} className={'pc-grade-btn' + (lane === g ? ' on' : '')} style={{ '--g': SCREEN_LANES.find((l) => l.id === g)!.color } as React.CSSProperties} onClick={() => void run('設定等級', () => setGrade(project.id, [paper.id], lane === g ? 'pending' : g))}>
            {g}<small>{SCREEN_LANES.find((l) => l.id === g)!.title.slice(2)}</small>
          </button>
        ))}
        <button className={'pc-grade-btn star' + (r.starred ? ' on' : '')} style={{ '--g': STAR_LANE.color } as React.CSSProperties} onClick={() => void run('關鍵專利', () => setStar(project.id, paper.id, !r.starred))}>★<small>關鍵</small></button>
      </div>

      {sug && (
        <section className="pc-sug">
          <div className="pc-sug-head">
            <strong>AI 初審：{sug.decision === 'included' ? '建議納入' : sug.decision === 'excluded' ? '建議排除' : '不確定'}</strong>
            {sug.accepted ? <span className="badge ok">已採用</span> : <button className="btn small primary" onClick={() => void run('採用 AI 建議', () => acceptSuggestions(project.id, [paper.id]))}>採用</button>}
          </div>
          <p>{sug.reason}</p>
          {sug.evidence.map((e, i) => <blockquote key={i}>「{e.quote}」</blockquote>)}
          <p className="small muted">{sug.model} · 只讀了{sug.stage === 'title' ? '標題' : sug.stage === 'abstract' ? '標題與摘要' : '請求項'}</p>
        </section>
      )}

      {paper.abstract && <section><h3>摘要</h3><p className="pc-abstract">{paper.abstract}</p></section>}
      {!paper.abstract && <p className="small warn-text">只有標題，沒有摘要或內文。判斷前請到 Espacenet 看原文。</p>}

      {state.taxonomy.nodes.length > 0 && (
        <section>
          <h3>分類</h3>
          {dimensions.filter((d) => state.taxonomy.nodes.some((n) => n.dimension === d)).map((d) => (
            <div key={d} className="pc-tagrow2">
              <span className="small muted">{dimensionNames[d]}</span>
              <div className="row" style={{ gap: 4 }}>
                {flatten(state.taxonomy.nodes, d).map(({ node, label }) => {
                  const t = tags.find((x) => x.taxonId === node.id);
                  return <button key={node.id} className={'chip' + (t?.confirmed ? ' on' : '') + (t && !t.confirmed ? ' ai' : '')} title={t?.quote ? '原文：' + t.quote : undefined} onClick={() => void run('分類', () => toggleTag(project.id, paper.id, node.id))}>{label}{t && !t.confirmed ? ' ?' : ''}</button>;
                })}
              </div>
            </div>
          ))}
          <p className="small muted">實心＝已確認；虛線「?」＝AI 建議，點一下確認，再點一下移除。</p>
        </section>
      )}

      <section>
        <h3>審閱筆記</h3>
        <textarea value={note} onChange={(e) => setNoteText(e.target.value)} onBlur={() => note !== r.note && void setNote(project.id, paper.id, note)} placeholder="判斷理由、要再確認的請求項、和自身技術的差異…" />
      </section>
    </aside>
  );
}

function AddDialog({ project, onClose }: { project: Project; onClose: () => void }) {
  const toast = useToast();
  const provider = getActiveProvider();
  const [tab, setTab] = useState<'file' | 'epo'>('file');
  const [source, setSource] = useState('');
  const [topic, setTopic] = useState(project.topic || project.name);
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(200);
  const [busy, setBusy] = useState('');
  const run = async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    try { await fn(); } catch (e) { toast((e as Error).message, true); } finally { setBusy(''); }
  };
  return (
    <Dialog title="加入專利" onClose={onClose}>
      <div className="row" style={{ marginBottom: 12 }}>
        <button className={'chip' + (tab === 'file' ? ' on' : '')} onClick={() => setTab('file')}>匯入 Excel／CSV</button>
        <button className={'chip' + (tab === 'epo' ? ' on' : '')} onClick={() => setTab('epo')}>EPO 檢索</button>
      </div>
      {tab === 'file' ? (
        <div className="stack">
          <p className="small muted">支援 XLSX、CSV、TSV（每次 5,000 筆內）。至少要有公開號與標題欄；有「DWPI Title」或「整理標題」欄會直接顯示在卡片上。依公開號自動去重。</p>
          <label className="field"><span>資料來源（會記在每筆專利上）</span><input type="text" value={source} onChange={(e) => setSource(e.target.value)} placeholder="例如：2024-05 DWPI 匯出" /></label>
          <label className="field"><span>檔案</span>
            <input type="file" disabled={!source.trim() || !!busy} accept=".xlsx,.csv,.tsv,text/csv,text/tab-separated-values,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void run('匯入中', async () => { const n = await importPatentFile(project.id, f, source); toast('已加入 ' + n + ' 件，放在「待審」欄'); onClose(); }); }} />
          </label>
        </div>
      ) : (
        <div className="stack">
          <label className="field"><span>技術主題</span><input type="text" value={topic} onChange={(e) => setTopic(e.target.value)} /></label>
          <label className="field"><span>英文布林檢索式（或 EPO CQL）</span><textarea rows={3} value={query} onChange={(e) => setQuery(e.target.value)} placeholder={'("anaerobic digestion" OR biogas) AND ("activated carbon" OR biochar)'} /></label>
          <div className="row">
            <button className="btn" disabled={!!busy || !topic.trim()} onClick={() => void run('AI 產生檢索式', async () => setQuery(await suggestQuery(project, provider, topic)))}>🧭 AI 產生檢索式</button>
            <label className="row small">最多<input type="number" min={1} max={2000} value={limit} onChange={(e) => setLimit(Number(e.target.value))} style={{ width: 90 }} />件</label>
            <span className="spacer" style={{ flex: 1 }} />
            <button className="btn primary" disabled={!!busy || !query.trim()} onClick={() => void run('EPO 檢索中', async () => { const r = await searchEpo(project, topic, query, limit); toast('加入 ' + r.added + ' 件（EPO 命中 ' + (r.total ?? '未知') + ' 件）'); onClose(); })}>搜尋並加入</button>
          </div>
          <p className="small muted">需要你自己的 EPO OPS 金鑰（設定 → 文獻資料庫）。AI 產生的檢索式請先看過再搜尋。</p>
        </div>
      )}
      {busy && <p className="small" role="status">{busy}…</p>}
    </Dialog>
  );
}
