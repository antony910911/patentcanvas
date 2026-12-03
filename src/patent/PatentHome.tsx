// 專利模式的入口：一個專案一條流程，用分頁串起來。
// 準備（主題 → AI 萃取檢索式 → 自己到 DI 檢索 → 匯入 Excel）
// → 分類（白板拖便利貼為主，清單與分類字典給需要逐筆看的時候）
// → 分析（魚骨、矩陣、競爭者、地景：統計圖表不適合白板，用分頁呈現）
// → 產出（布局策略、報告）。所有分頁讀寫同一份資料。
import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useState } from 'react';
import { poolChunks } from '../db/repo';
import type { Project } from '../domain/types';
import PatentCanvas from './PatentCanvas';
import PatentWorkspace from './Workspace';
import { ImportStep, TopicStep } from './Steps';
import Overview from './Overview';
import { reviewFor, emptyWorkspace } from './model';
import './home.css';

export type HomeTab = 'overview' | 'topic' | 'import' | 'board' | '專利池' | '分類字典' | '魚骨圖' | '矩陣分析' | '競爭者與趨勢' | '專利地景' | '布局策略' | '報告輸出';

const GROUPS: { name: string; tabs: { id: HomeTab; label: string }[] }[] = [
  { name: '', tabs: [{ id: 'overview', label: '總覽' }] },
  { name: '準備', tabs: [{ id: 'topic', label: '① 主題與檢索式' }, { id: 'import', label: '② 匯入 Excel' }] },
  { name: '分類', tabs: [{ id: 'board', label: '③ 白板分類' }, { id: '專利池', label: '專利清單' }, { id: '分類字典', label: '分類字典' }] },
  { name: '分析', tabs: [{ id: '魚骨圖', label: '魚骨圖' }, { id: '矩陣分析', label: '矩陣' }, { id: '競爭者與趨勢', label: '競爭者與趨勢' }, { id: '專利地景', label: '地景' }] },
  { name: '產出', tabs: [{ id: '布局策略', label: '布局策略' }, { id: '報告輸出', label: '報告' }] },
];
const ALL = GROUPS.flatMap((g) => g.tabs.map((t) => t.id));

export default function PatentHome({ project, onSettings, onResearch }: { project: Project; onSettings: () => void; onResearch: () => void }) {
  const data = useLiveQuery(() => poolChunks(project.id, project.currentPoolVersion), [project.id, project.currentPoolVersion]);
  const papers = (data?.papers ?? []).filter((p) => !!p.patent);
  const [tab, setTab] = useState<HomeTab | null>(null);
  // 第一次進來：還沒開始就從主題開始，否則先看總覽（進度、下一步、資料樣貌）
  useEffect(() => { if (data && tab === null) setTab(papers.length || project.patentWorkspace?.queryPlan ? 'overview' : 'topic'); }, [data, tab, papers.length, project.patentWorkspace?.queryPlan]);
  const go = (t?: string) => setTab(ALL.includes(t as HomeTab) ? (t as HomeTab) : 'board');
  const s = project.patentWorkspace ?? emptyWorkspace();
  const included = papers.filter((p) => reviewFor(s, p.id).relevance === 'included').length;
  const badge: Partial<Record<HomeTab, string>> = {
    topic: s.queryPlan ? '✓' : '',
    import: papers.length ? String(papers.length) : '',
    board: papers.length ? included + '/' + papers.length : '',
  };
  const cur = tab ?? 'topic';

  return (
    <div className="pc-home">
      <header className="ph-bar">
        <div className="ph-title">
          <small>專利布局</small>
          <strong title={project.topic || project.name}>{project.name}</strong>
        </div>
        <nav className="ph-tabs" aria-label="專利分析步驟">
          {GROUPS.map((g) => (
            <div key={g.name} className="ph-group">
              {g.name && <span className="ph-group-name">{g.name}</span>}
              {g.tabs.map((t) => (
                <button key={t.id} className={'ph-tab' + (cur === t.id ? ' on' : '')} aria-current={cur === t.id ? 'page' : undefined} onClick={() => setTab(t.id)}>
                  {t.label}{badge[t.id] && <span className="ph-badge">{badge[t.id]}</span>}
                </button>
              ))}
            </div>
          ))}
        </nav>
        <div className="ph-actions">
          <button className="btn small ghost" onClick={onResearch} title="回到文獻研究的 RC 白板">RC 研究</button>
          <button className="btn small" onClick={onSettings}>⚙️ AI 設定</button>
        </div>
      </header>
      <div className="ph-body">
        {!data ? null
          : cur === 'overview' ? <div className="ph-page"><Overview project={project} papers={papers} onNavigate={go} /></div>
          : cur === 'topic' ? <div className="ph-page"><TopicStep project={project} onNext={() => setTab('import')} /></div>
          : cur === 'import' ? <div className="ph-page"><ImportStep project={project} count={papers.length} onDone={() => setTab('board')} onBack={() => setTab('topic')} /></div>
          : cur === 'board' ? <PatentCanvas project={project} onNavigate={go} />
          : <PatentWorkspace project={project} onSettings={onSettings} onResearch={onResearch} embedded tab={cur} onNavigate={go} />}
      </div>
    </div>
  );
}
