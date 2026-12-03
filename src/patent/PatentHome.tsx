// 專利模式的入口：預設是白板（拖卡片完成篩選、分類、關鍵專利），需要大量資料時切到表格與分析
import { useState } from 'react';
import type { Project } from '../domain/types';
import PatentCanvas from './PatentCanvas';
import PatentWorkspace from './Workspace';

export default function PatentHome({ project, onSettings, onResearch }: { project: Project; onSettings: () => void; onResearch: () => void }) {
  const [view, setView] = useState<'canvas' | 'table'>('canvas');
  const [tab, setTab] = useState<string | undefined>();
  return view === 'canvas'
    ? <PatentCanvas project={project} onTable={(t) => { setTab(t); setView('table'); }} onSettings={onSettings} />
    : <PatentWorkspace project={project} onSettings={onSettings} onResearch={onResearch} onCanvas={() => setView('canvas')} initialTab={tab} />;
}
