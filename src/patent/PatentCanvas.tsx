// 專利白板：把專利布局流程（PDF 第五、六、八節）變成在白板上拖卡片。
// 篩選：把卡片拖進 A／B／C／D 欄；分類：拖進魚骨分支，分支邊審邊長；關鍵：拖進「★ 關鍵專利」。
// 所有動作寫回同一份資料，表格、魚骨圖、矩陣與報告同步更新。
import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useMemo, useState } from 'react';
import { Background, BackgroundVariant, Controls, ReactFlow, applyNodeChanges, type Node, type NodeChange, type NodeProps } from '@xyflow/react';
import { poolChunks } from '../db/repo';
import type { Paper, Project } from '../domain/types';
import { getActiveProvider } from '../ai/registry';
import { espacenetUrl } from '../sources/epo';
import { Dialog, useToast } from '../components/ui';
import { useLook } from '../look/look';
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

type Mode = 'screen' | 'classify' | 'key';
interface Lane { id: string; title: string; hint: string; color: string; drop?: boolean }

const LANE_W = 288, GAP = 22, HEAD = 70, CARD_H = 100, CARD_GAP = 10, MAX_CARDS = 60;

const SCREEN_LANES: Lane[] = [
  { id: 'pending', title: '待審', hint: '新加入的專利；不確定就留著，不要急著排除', color: '#85837c' },
  { id: 'A', title: 'A　核心相關', hint: '與自身核心技術直接相關，優先深入分析', color: '#c96442' },
  { id: 'B', title: 'B　相關技術', hint: '相關或替代技術，納入分類', color: '#4f6d8f' },
  { id: 'C', title: 'C　待確認', hint: '周邊技術或資訊不足，下一輪再看', color: '#c08a2e' },
  { id: 'D', title: 'D　排除', hint: '明顯無關；保留紀錄，方便抽查誤刪', color: '#a9a69c' },
];
const KEY_LANES: Lane[] = [
  { id: 'A', title: 'A　核心相關', hint: '候選：與核心技術重疊、請求項值得細看', color: '#c96442' },
  { id: 'B', title: 'B　相關技術', hint: '替代技術、競爭者布局', color: '#4f6d8f' },
  { id: 'star', title: '★　關鍵專利', hint: '要細讀請求項、比對自身技術與思考迴避設計的專利', color: '#1f1e1d' },
];
const BRANCH_COLORS = ['#c96442', '#4f6d8f', '#5e8a5a', '#c08a2e', '#7a5c86', '#3f7a7a', '#a8545f', '#77753f'];
const MODE_INFO: Record<Mode, { label: string; tip: string }> = {
  screen: { label: '① 篩選', tip: '把卡片拖到 A／B／C／D 欄。AI 初審只給建議，按卡片上的 ✓ 才會採用。' },
  classify: { label: '② 分類魚骨', tip: '把已納入（A、B）的卡片拖到分支上。遇到新技術就在最右邊新增分支，魚骨邊審邊長。' },
  key: { label: '③ 關鍵專利', tip: '把要細讀請求項的專利拖進「★ 關鍵專利」，對照上方的自身技術輪廓。' },
};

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

interface CardData extends Record<string, unknown> { paper: Paper; review: PatentReview; color: string; aiTag?: string; extraTags: string[]; mode: Mode; onAccept: () => void; onStar: () => void }
interface LaneData extends Record<string, unknown> { lane: Lane; count: number; hidden: number; height: number; adding?: { dim: Dimension; onAdd: (name: string) => void } }

function PatentCard({ data, selected }: NodeProps<Node<CardData>>) {
  const { paper, review, color, aiTag, extraTags, mode, onAccept, onStar } = data;
  const sug = suggestionOf(review);
  const showSug = mode === 'screen' && sug && !sug.accepted;
  const title = review.normalizedTitle || paper.title;
  return (
    <div className={'pcard' + (selected ? ' selected' : '') + (aiTag ? ' ai' : '')} style={{ '--g': color } as React.CSSProperties}>
      <div className="pcard-meta">
        <span>{publicationKey(paper)}</span>
        <span className="pcard-who">{paper.patent?.applicants[0] ?? '申請人未知'}{paper.patent?.pubDate ? ' · ' + paper.patent.pubDate.slice(0, 4) : ''}</span>
        <button className={'pcard-star nodrag' + (review.starred ? ' on' : '')} onClick={(e) => { e.stopPropagation(); onStar(); }} title={review.starred ? '取消關鍵專利' : '標為關鍵專利'}>{review.starred ? '★' : '☆'}</button>
      </div>
      <div className="pcard-title">{title}</div>
      {review.normalizedTitle && review.normalizedTitle !== paper.title && <div className="pcard-orig">原始標題：{paper.title}</div>}
      <div className="pcard-foot">
        {showSug && (
          <button className="pcard-sug nodrag" onClick={(e) => { e.stopPropagation(); onAccept(); }} title={sug.reason}>
            AI：{sug.decision === 'included' ? '建議納入' : sug.decision === 'excluded' ? '建議排除' : '不確定'} ✓
          </button>
        )}
        {aiTag && <span className="pcard-chip dashed" title="AI 建議的分類，拖動或在右側確認後才算數">AI：{aiTag}</span>}
        {extraTags.map((t) => <span key={t} className="pcard-chip">{t}</span>)}
        {!paper.abstract && <span className="pcard-chip muted">僅標題</span>}
      </div>
    </div>
  );
}

function LaneNode({ data }: NodeProps<Node<LaneData>>) {
  const { lane, count, hidden, height, adding } = data;
  const [name, setName] = useState('');
  return (
    <div className={'plane' + (adding ? ' plane-add' : '')} style={{ height, '--g': lane.color } as React.CSSProperties}>
      <div className="plane-head">
        <div className="plane-title"><i />{lane.title}{!adding && <span className="plane-count">{count}</span>}</div>
        <div className="plane-hint">{lane.hint}</div>
      </div>
      {adding && (
        <form className="plane-form nodrag" onSubmit={(e) => { e.preventDefault(); if (name.trim()) { adding.onAdd(name); setName(''); } }}>
          <input type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder={'例如：' + (adding.dim === 'technology' ? '導電碳材料' : adding.dim === 'effect' ? '產氣增量' : '高氮污泥')} />
          <button className="btn small primary" disabled={!name.trim()}>新增</button>
        </form>
      )}
      {hidden > 0 && <div className="plane-more" style={{ top: height - 34 }}>還有 {hidden} 件，請到「表格與分析」查看</div>}
    </div>
  );
}

const nodeTypes = { pcard: PatentCard, plane: LaneNode };

export default function PatentCanvas({ project, onTable, onSettings }: { project: Project; onTable: (tab?: string) => void; onSettings: () => void }) {
  const toast = useToast();
  const look = useLook();
  const provider = getActiveProvider();
  const s: PatentWorkspaceState = useMemo(() => project.patentWorkspace ?? emptyWorkspace(), [project.patentWorkspace]);
  const data = useLiveQuery(() => poolChunks(project.id, project.currentPoolVersion), [project.id, project.currentPoolVersion]);
  const papers = useMemo(() => (data?.papers ?? []).filter((p) => !!p.patent), [data]);
  const allChunks = data?.chunks ?? [];
  const [mode, setMode] = useState<Mode>('screen');
  const [dim, setDim] = useState<Dimension>('technology');
  const [selected, setSelected] = useState<string | null>(null);
  const [busy, setBusy] = useState('');
  const [adding, setAdding] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);

  const run = async (label: string, fn: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(label);
    try { await fn(); } catch (e) { toast((e as Error).message, true); } finally { setBusy(''); }
  };

  const tagsOf = (r: PatentReview) => (r.classificationVersion === s.taxonomy.version ? r.tags : []);
  const branches = flatten(s.taxonomy.nodes, dim);

  // ---------- 欄位與卡片位置 ----------
  const lanes: Lane[] = mode === 'screen' ? SCREEN_LANES : mode === 'key' ? KEY_LANES : [
    { id: '__none', title: '未分類', hint: '已納入（A、B）但這個維度還沒分到分支', color: '#85837c' },
    ...branches.map((b, i) => ({ id: b.node.id, title: b.label, hint: dimensionNames[dim] + '分支', color: BRANCH_COLORS[i % BRANCH_COLORS.length] })),
  ];
  const visible = useMemo(() => (mode === 'screen' ? papers : papers.filter((p) => reviewFor(s, p.id).relevance === 'included')), [papers, s, mode]);
  const placement = (p: Paper): { lane: string; aiTag?: string; extra: string[] } => {
    const r = reviewFor(s, p.id);
    if (mode === 'screen') return { lane: laneOf(r), extra: [] };
    if (mode === 'key') return { lane: r.starred ? 'star' : laneOf(r), extra: [] };
    const mine = branches.filter((b) => tagsOf(r).some((t) => t.taxonId === b.node.id));
    const confirmed = mine.filter((b) => tagsOf(r).some((t) => t.taxonId === b.node.id && t.confirmed));
    const first = confirmed[0] ?? mine[0];
    if (!first) return { lane: '__none', extra: [] };
    const isAi = !confirmed.length;
    return { lane: first.node.id, aiTag: isAi ? first.label : undefined, extra: mine.filter((b) => b !== first).map((b) => b.label).slice(0, 3) };
  };

  const layout = useMemo(() => {
    const by = new Map<string, Paper[]>(lanes.map((l) => [l.id, []]));
    const info = new Map<string, ReturnType<typeof placement>>();
    for (const p of visible) { const x = placement(p); info.set(p.id, x); by.get(x.lane)?.push(p); }
    const tallest = Math.max(3, ...[...by.values()].map((l) => Math.min(l.length, MAX_CARDS)));
    const height = HEAD + tallest * (CARD_H + CARD_GAP) + 40;
    const nodes: Node[] = [];
    const laneList = mode === 'classify' ? [...lanes, { id: '__add', title: '＋ 新增分支', hint: '審閱時看到新的技術方向，就在這裡長出新分支', color: '#c96442' }] : lanes;
    laneList.forEach((lane, i) => {
      const list = by.get(lane.id) ?? [];
      nodes.push({
        id: 'lane:' + lane.id, type: 'plane', position: { x: i * (LANE_W + GAP), y: 0 }, draggable: false, selectable: false, zIndex: 0,
        style: { width: LANE_W },
        data: { lane, count: list.length, hidden: Math.max(0, list.length - MAX_CARDS), height, adding: lane.id === '__add' ? { dim, onAdd: (name: string) => void run('新增分支', () => addBranch(project.id, dim, name, null)) } : undefined } satisfies LaneData,
      });
      list.slice(0, MAX_CARDS).forEach((p, j) => {
        const r = reviewFor(s, p.id), x = info.get(p.id)!;
        nodes.push({
          id: p.id, type: 'pcard', position: { x: i * (LANE_W + GAP) + 12, y: HEAD + j * (CARD_H + CARD_GAP) }, zIndex: 1, selected: selected === p.id,
          style: { width: LANE_W - 24, height: CARD_H },
          data: {
            paper: p, review: r, mode, aiTag: x.aiTag, extraTags: x.extra,
            color: (SCREEN_LANES.find((l) => l.id === laneOf(r)) ?? SCREEN_LANES[0]).color,
            onAccept: () => void run('採用 AI 建議', () => acceptSuggestions(project.id, [p.id])),
            onStar: () => void run('關鍵專利', () => setStar(project.id, p.id, !r.starred)),
          } satisfies CardData,
        });
      });
    });
    return nodes;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, s, mode, dim, selected, lanes.length]);

  const [nodes, setNodes] = useState<Node[]>(layout);
  useEffect(() => setNodes(layout), [layout]);
  const onNodesChange = (changes: NodeChange[]) => setNodes((ns) => applyNodeChanges(changes, ns));

  const onDragStop = (_: unknown, node: Node) => {
    if (node.type !== 'pcard') return;
    const idx = Math.floor((node.position.x + (LANE_W - 24) / 2) / (LANE_W + GAP));
    const target = lanes[Math.max(0, Math.min(lanes.length - 1, idx))];
    const from = placement(papers.find((p) => p.id === node.id)!).lane;
    if (!target || target.id === from || idx >= lanes.length) { setNodes(layout); return; }
    const id = node.id;
    if (mode === 'screen') void run('移動', () => setGrade(project.id, [id], target.id as Grade | 'pending'));
    else if (mode === 'key') void run('移動', async () => {
      if (target.id === 'star') await setStar(project.id, id, true);
      else { await setStar(project.id, id, false); await setGrade(project.id, [id], target.id as Grade); }
    });
    else void run('分類', () => moveTag(project.id, id, dim, from === '__none' ? null : from, target.id === '__none' ? null : target.id));
  };

  const pendingSug = papers.filter((p) => { const r = reviewFor(s, p.id); const x = suggestionOf(r); return x && !x.accepted && laneOf(r) === 'pending'; });
  const counts = { total: papers.length, included: papers.filter((p) => reviewFor(s, p.id).relevance === 'included').length, key: papers.filter((p) => reviewFor(s, p.id).starred).length };
  const sel = papers.find((p) => p.id === selected) ?? null;
  const pattern = look.boardPattern === 'none' ? null : look.boardPattern === 'dots' ? BackgroundVariant.Dots : BackgroundVariant.Lines;

  return (
    <div className="pc-canvas">
      <div className="pc-canvas-bar">
        <div className="pc-modes" role="tablist" aria-label="專利白板階段">
          {(Object.keys(MODE_INFO) as Mode[]).map((m) => (
            <button key={m} role="tab" aria-selected={mode === m} className={mode === m ? 'on' : ''} onClick={() => setMode(m)}>{MODE_INFO[m].label}</button>
          ))}
        </div>
        {mode === 'classify' && (
          <div className="pc-dims">
            {dimensions.map((d) => <button key={d} className={'chip' + (dim === d ? ' on' : '')} onClick={() => setDim(d)}>{dimensionNames[d]}</button>)}
          </div>
        )}
        <ProfileCard project={project} state={s} open={profileOpen} onToggle={() => setProfileOpen((v) => !v)} />
        <span className="pc-funnel" title="專利收斂漏斗">
          專利池 <b>{counts.total}</b> → 納入 <b>{counts.included}</b> → 關鍵 <b>{counts.key}</b>
        </span>
        <span className="spacer" />
        {busy && <span className="badge warn" role="status">{busy}…</span>}
        <button className="btn small" onClick={() => onTable()} title="表格、魚骨圖、矩陣、競爭者、地景、布局策略與報告">表格與分析 ↗</button>
      </div>
      <div className="pc-canvas-tip">{MODE_INFO[mode].tip}</div>

      {mode === 'classify' && s.taxonomy.nodes.length > 0 && !s.taxonomy.approved && (
        <div className="pc-banner">
          AI 提議了分類字典 v{s.taxonomy.version}（{s.taxonomy.nodes.length} 個分支）。看過覺得可以，再請 AI 批次分類。
          <button className="btn small primary" onClick={() => void run('核准分類字典', () => approveTaxonomy(project.id))}>核准這版分類</button>
        </div>
      )}

      <div className="pc-canvas-body">
        <ReactFlow
          nodes={nodes} edges={[]} nodeTypes={nodeTypes} onNodesChange={onNodesChange} onNodeDragStop={onDragStop}
          onNodeClick={(_, n) => n.type === 'pcard' && setSelected(n.id)} onPaneClick={() => setSelected(null)}
          defaultViewport={{ x: 16, y: 14, zoom: 1 }} minZoom={0.2} maxZoom={1.6} nodesConnectable={false}
          proOptions={{ hideAttribution: true }} panOnScroll
        >
          {pattern && <Background variant={pattern} gap={24} size={pattern === BackgroundVariant.Dots ? 1.6 : 1} color="var(--board-ink)" />}
          <Controls showInteractive={false} position="bottom-right" />
        </ReactFlow>

        {papers.length === 0 && data && (
          <div className="empty-state">
            <div className="empty-card">
              <h2>先把專利放上白板</h2>
              <p className="muted">從 EPO 檢索，或匯入你手上的 Excel／CSV（DWPI 匯出檔也可以）。沒有資料也可以先用虛構的示範專利試試看怎麼拖。</p>
              <div className="row">
                <button className="btn primary" onClick={() => setAdding(true)}>加入專利</button>
                <button className="btn" onClick={() => void run('載入示範專利', async () => { const n = await importPatentText(project.id, sampleCsv(), SAMPLE_SOURCE); toast('已加入 ' + n + ' 件虛構示範專利'); })}>載入示範專利</button>
              </div>
            </div>
          </div>
        )}

        <div className="board-dock">
          <button className="btn primary" onClick={() => setAdding(true)}>＋ 加入專利</button>
          <span className="sep" />
          {mode === 'screen' && <>
            <button className="btn" disabled={!!busy} onClick={() => void run('AI 初審', async () => { const n = await screenBatch(project, provider, papers, allChunks, setBusy); toast('已為 ' + n + ' 件專利建立初審建議；卡片上按 ✓ 採用'); })}>🧭 AI 初審</button>
            <button className="btn" disabled={!!busy || !pendingSug.length} onClick={() => void run('採用 AI 建議', () => acceptSuggestions(project.id, pendingSug.map((p) => p.id)))}>✓ 全部採用 AI 建議（{pendingSug.length}）</button>
          </>}
          {mode === 'classify' && <>
            <button className="btn" disabled={!!busy} onClick={() => void run('AI 建議分類字典', async () => { await proposeTaxonomy(project, provider, papers, allChunks); toast('分類字典草案已建立，請檢查後核准'); })}>🧭 AI 建議分類字典</button>
            <button className="btn" disabled={!!busy || !s.taxonomy.nodes.length} onClick={() => void run('AI 批次分類', async () => { const n = await classifyBatch(project, provider, papers, setBusy); toast('已分類 ' + n + ' 件；虛線標籤是 AI 建議，拖動或確認後才算數'); })}>🏷 AI 批次分類</button>
          </>}
          {mode === 'key' && <button className="btn" onClick={() => onTable('布局策略')}>📑 請求項比對與布局策略</button>}
          <span className="sep" />
          <button className="btn ghost" onClick={onSettings}>⚙️ AI／EPO</button>
        </div>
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
        <button className={'pc-grade-btn star' + (r.starred ? ' on' : '')} onClick={() => void run('關鍵專利', () => setStar(project.id, paper.id, !r.starred))}>★<small>關鍵</small></button>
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
