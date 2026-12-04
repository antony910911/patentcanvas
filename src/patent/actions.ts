// 專利白板的資料操作：拖曳、AI 初審、分類字典與批次分類。全部寫回同一份 patentWorkspace，
// 所以表格、魚骨圖、矩陣與報告會同步更新（PDF 第七節：同一份資料、五種檢視）。
import { db } from '../db/db';
import { addToPool, poolChunks, removeFromPool, upsertSourceResults, updateProject } from '../db/repo';
import type { AIProvider } from '../ai/types';
import type { Chunk, Paper, Project, SearchFilters } from '../domain/types';
import { uid } from '../domain/types';
import { runAI } from '../services/ai';
import { runSearch } from '../services/searchService';
import { validateKeywords } from '../ai/validate';
import { epoSource } from '../sources/epo';
import {
  emptyWorkspace, gradeRelevance, publicationKey, reviewFor, reviseTaxonomy, validateTags, validateTaxonomy,
  type Dimension, type Grade, type PatentReview, type PatentWorkspaceState, type ProfileItem, type Taxon,
} from './model';
import { combinedSuggestion, fieldSources, passKey, SCREEN_FIELDS, validateScreen, type ScreenField, type ScreenSuggestion } from './screen';
import { parsePatentCsv, parsePatentRows, type ImportedPatent } from './importCsv';
import { readXlsxRows } from './xlsxImport';
import { validateQueryPlan, type QueryPlan } from './query';

export async function saveWorkspace(projectId: string, fn: (v: PatentWorkspaceState) => PatentWorkspaceState) {
  await db.transaction('rw', db.projects, async () => {
    const latest = await db.projects.get(projectId);
    if (!latest) throw Error('專案不存在');
    await db.projects.update(projectId, { patentWorkspace: fn(latest.patentWorkspace ?? emptyWorkspace()), updatedAt: Date.now() });
  });
}

const patch = (v: PatentWorkspaceState, id: string, p: Partial<PatentReview>): PatentWorkspaceState =>
  ({ ...v, reviews: { ...v.reviews, [id]: { ...reviewFor(v, id), ...p } } });

/** 拖到 A/B/C/D 欄：同時更新等級與相關性；拖回「待審」清除等級 */
export const setGrade = (projectId: string, ids: string[], grade: Grade | 'pending') =>
  saveWorkspace(projectId, (v) => ids.reduce((acc, id) => patch(acc, id, grade === 'pending'
    ? { grade: undefined, relevance: 'pending' }
    : { grade, relevance: gradeRelevance[grade] }), v));

export const setStar = (projectId: string, id: string, starred: boolean) => saveWorkspace(projectId, (v) => patch(v, id, { starred }));
export const setNote = (projectId: string, id: string, note: string) => saveWorkspace(projectId, (v) => patch(v, id, { note }));
export const setProfile = (projectId: string, profile: ProfileItem[]) => saveWorkspace(projectId, (v) => ({ ...v, profile }));

/** AI 建議 → 白板等級：建議納入先放 B（由人決定是否升為 A），建議排除放 D，不確定放 C */
export const suggestionGrade = (x: ScreenSuggestion): Grade => (x.decision === 'included' ? 'B' : x.decision === 'excluded' ? 'D' : 'C');

/** 採用 AI 初審建議（可多筆）；同時採用整理標題（若原本沒有） */
export const acceptSuggestions = (projectId: string, ids: string[]) => saveWorkspace(projectId, (v) => {
  let out = v;
  for (const id of ids) {
    const r = reviewFor(out, id);
    const x = combinedSuggestion(r.screening);
    if (!x || x.accepted) continue;
    const grade = suggestionGrade(x);
    out = patch(out, id, {
      grade, relevance: gradeRelevance[grade], stage: x.stage,
      normalizedTitle: r.normalizedTitle || x.suggestedTitle || undefined,
      screening: Object.fromEntries(Object.entries(r.screening ?? {}).map(([k, y]) => [k, { ...y, accepted: true }])),
    });
  }
  return out;
});

/** 新增分類分支：只增加節點，不讓既有標籤失效（不升版本）；由使用者親手建立，所以視為已核准 */
export function addBranch(projectId: string, dimension: Dimension, name: string, parentId: string | null) {
  return saveWorkspace(projectId, (v) => {
    const n = name.trim();
    if (!n) return v;
    if (v.taxonomy.nodes.some((x) => x.dimension === dimension && x.name === n)) throw Error('這個分支已經存在');
    const nodes = validateTaxonomy({ nodes: [...v.taxonomy.nodes, { id: uid(), dimension, name: n, parentId }] });
    return { ...v, taxonomy: { ...v.taxonomy, nodes, approved: true, at: Date.now() } };
  });
}

export const approveTaxonomy = (projectId: string) => saveWorkspace(projectId, (v) => ({ ...v, taxonomy: { ...v.taxonomy, approved: true } }));

/** 拖到某個分類分支：移除同維度原本那一格的標籤，加上人工確認的新標籤；拖到「未分類」則清掉該維度 */
export function moveTag(projectId: string, id: string, dimension: Dimension, from: string | null, to: string | null) {
  return saveWorkspace(projectId, (v) => {
    const r = reviewFor(v, id);
    const dimIds = new Set(v.taxonomy.nodes.filter((n) => n.dimension === dimension).map((n) => n.id));
    let tags = r.classificationVersion === v.taxonomy.version ? r.tags : [];
    tags = to === null ? tags.filter((t) => !dimIds.has(t.taxonId)) : tags.filter((t) => t.taxonId !== from && t.taxonId !== to);
    if (to) {
      const old = r.tags.find((t) => t.taxonId === to);
      tags = [...tags, old ? { ...old, confirmed: true } : { taxonId: to, chunkId: null, quote: '', confirmed: true, source: 'manual' as const }];
    }
    return { ...v, taxonomy: { ...v.taxonomy, approved: true }, reviews: { ...v.reviews, [id]: { ...r, classificationVersion: v.taxonomy.version, tags } } };
  });
}

/** 切換單一標籤：未有→人工確認；AI 建議→確認；已確認→移除 */
export function toggleTag(projectId: string, id: string, taxonId: string) {
  return saveWorkspace(projectId, (v) => {
    const r = reviewFor(v, id);
    const tags = r.classificationVersion === v.taxonomy.version ? r.tags : [];
    const old = tags.find((t) => t.taxonId === taxonId);
    const next = old
      ? (old.confirmed ? tags.filter((t) => t.taxonId !== taxonId) : tags.map((t) => (t.taxonId === taxonId ? { ...t, confirmed: true } : t)))
      : [...tags, { taxonId, chunkId: null, quote: '', confirmed: true, source: 'manual' as const }];
    return { ...v, taxonomy: { ...v.taxonomy, approved: true }, reviews: { ...v.reviews, [id]: { ...r, classificationVersion: v.taxonomy.version, tags: next } } };
  });
}

const needRealAI = (provider: AIProvider) => {
  if (provider.isMock) throw Error('MOCK 模式不產生專利分析。請到「設定」選擇 Gemini、Ollama 或轉交 ChatGPT／Claude。');
};

const profileText = (s: PatentWorkspaceState) => (s.profile ?? []).filter((x) => x.value.trim()).map((x) => x.label + '：' + x.value.trim()).join('；');

export type ScreenScope = 'pending' | 'recheck';
/**
 * AI 判讀：使用者挑欄位（可以多輪、每輪不同欄位）。AI 依技術語意判斷，不是比對關鍵字。
 * pending＝還沒分等級的；recheck＝連同 C、D 再看一次，抓之前漏掉的。每次最多 50 件，五件一批；只建立建議，不自動移動卡片。
 */
export async function screenBatch(project: Project, provider: AIProvider, papers: Paper[], chunks: Chunk[], onProgress: (t: string) => void, fields: ScreenField[] = ['title', 'dwpiTitle', 'abstract', 'dwpiAbstract'], scope: ScreenScope = 'pending') {
  needRealAI(provider);
  if (!fields.length) throw Error('至少選一個欄位給 AI 判讀');
  const s = project.patentWorkspace ?? emptyWorkspace();
  const key = passKey(fields);
  const inScope = (r: PatentReview) => (scope === 'pending' ? !r.grade && r.relevance === 'pending' : !r.starred && (!r.grade || r.grade === 'C' || r.grade === 'D'));
  const candidates = papers.filter((p) => { const r = reviewFor(s, p.id); return inScope(r) && !r.screening?.[key]; });
  const inputs = candidates.map((p) => fieldSources(p, chunks, fields, reviewFor(s, p.id).normalizedTitle)).filter((x) => x.sources.length).slice(0, 50);
  if (!inputs.length) throw Error(candidates.length ? '這些專利都沒有你選的欄位內容，換個欄位試試' : '範圍內的專利都已經用這組欄位判讀過了');
  const scopeText = [project.aim ?? '', profileText(s) && '自身技術輪廓：' + profileText(s)].filter(Boolean).join('\n');
  const fieldNames = fields.map((f) => SCREEN_FIELDS.find((x) => x.id === f)?.label ?? f);
  let model = '';
  const batchSize = fields.includes('claims') || fields.includes('pdfText') ? 1 : 5;
  for (let i = 0; i < inputs.length; i += batchSize) {
    const batch = inputs.slice(i, i + batchSize);
    onProgress('AI 判讀（' + fieldNames.join('＋') + '）' + (i + 1) + '–' + Math.min(i + batchSize, inputs.length) + ' / ' + inputs.length);
    const result = await runAI(provider, project.id, { task: 'patent_screen', input: { topic: project.topic || project.name, scope: scopeText, fields: fieldNames, documents: batch }, validate: (v) => validateScreen(v, batch) });
    model = result.model;
    await saveWorkspace(project.id, (v) => {
      let out = v;
      for (const item of result.data) {
        const old = reviewFor(out, item.paperId);
        out = patch(out, item.paperId, { screening: { ...old.screening, [key]: { ...item.suggestion, key, fields, at: new Date().toISOString(), model: result.model } } });
      }
      return out;
    });
  }
  await saveWorkspace(project.id, (v) => ({ ...v, screenPasses: [...(v.screenPasses ?? []), { key, fields, at: new Date().toISOString(), model, count: inputs.length, scope }] }));
  return inputs.length;
}

/** 把專利移出這個專案（不影響其他專案）；連同審閱紀錄一起刪除 */
export async function removePapers(projectId: string, ids: string[]) {
  for (const id of ids) await removeFromPool(projectId, id);
  await saveWorkspace(projectId, (v) => { const reviews = { ...v.reviews }; for (const id of ids) delete reviews[id]; return { ...v, reviews }; });
  return ids.length;
}

/** AI 建議分類字典：從已納入（或全部）專利抽 30 件，產生新版本草案，需人工核准 */
export async function proposeTaxonomy(project: Project, provider: AIProvider, papers: Paper[], chunks: Chunk[]) {
  needRealAI(provider);
  const s = project.patentWorkspace ?? emptyWorkspace();
  const included = papers.filter((p) => reviewFor(s, p.id).relevance === 'included');
  const sample = (included.length ? included : papers).slice(0, 30);
  if (!sample.length) throw Error('請先加入專利');
  const result = await runAI(provider, project.id, {
    task: 'patent_taxonomy',
    input: { topic: project.topic || project.name, profile: profileText(s), patents: sample.map((p) => ({ publication: publicationKey(p), title: reviewFor(s, p.id).normalizedTitle || p.title, abstract: p.abstract.slice(0, 1500), ipc: p.patent?.ipc ?? [], claims: chunks.filter((c) => c.paperId === p.id && c.section === 'claims').slice(0, 2).map((c) => c.text.slice(0, 1200)) })) },
    validate: validateTaxonomy,
  });
  await saveWorkspace(project.id, (v) => reviseTaxonomy(v, result.data));
}

/** AI 批次分類：只處理已納入、尚未分類的專利；標籤需原文引用，仍待人工確認 */
export async function classifyBatch(project: Project, provider: AIProvider, papers: Paper[], onProgress: (t: string) => void, retryDimension?: Dimension) {
  needRealAI(provider);
  const s = project.patentWorkspace ?? emptyWorkspace();
  if (!s.taxonomy.nodes.length) throw Error('先建立分類分支，或請 AI 建議分類字典');
  const taxonomy = { ...s.taxonomy, approved: true, nodes:retryDimension? s.taxonomy.nodes.filter(n=>n.dimension===retryDimension):s.taxonomy.nodes };
  const targets = papers.filter((p) => { const r = reviewFor(s, p.id); return r.relevance === 'included' && (r.classificationVersion !== taxonomy.version || (retryDimension!==undefined && !r.tags.some(t=>taxonomy.nodes.some(n=>n.id===t.taxonId&&n.dimension===retryDimension)))); }).slice(0, 20);
  if (!targets.length) throw Error('已納入的專利都分類過了');
  let done = 0;
  for (const p of targets) {
    onProgress('AI 分類 ' + (done + 1) + ' / ' + targets.length);
    const cs = await db.chunks.where('paperId').equals(p.id).toArray();
    const chosen = cs.filter((c) => c.section === 'claims' || c.section === 'abstract' || c.section === 'other').slice(0, 35).map((c) => ({ ...c, text: c.text.slice(0, 4000) }));
    if (!chosen.length) { done++; continue; }
    const result = await runAI(provider, project.id, {
      task: 'patent_classify',
      input: { topic: project.topic || project.name, publication: publicationKey(p), title: p.title, taxonomy: taxonomy.nodes, passages: chosen.map((c) => ({ chunkId: c.id, section: c.section, text: c.text })) },
      validate: (v) => validateTags(v, taxonomy, chosen),
    });
    await saveWorkspace(project.id, (v) => {
      if (v.taxonomy.version !== taxonomy.version) throw Error('分類字典已變更，停止批次分類');
      const old = reviewFor(v, p.id);
      const keep = old.classificationVersion === taxonomy.version ? old.tags.filter((t) => t.source === 'manual' || t.confirmed || (retryDimension!==undefined&&!taxonomy.nodes.some(n=>n.id===t.taxonId))) : [];
      return { ...v, taxonomy: { ...v.taxonomy, approved: true }, reviews: { ...v.reviews, [p.id]: { ...old, classificationVersion: taxonomy.version, tags: [...keep, ...result.data.filter((t) => !keep.some((k) => k.taxonId === t.taxonId))] } } };
    });
    done++;
  }
  return done;
}

const patentSource = { ...epoSource, search: (q: Parameters<typeof epoSource.search>[0]) => epoSource.search({ ...q, preserveDocuments: true }) };

export async function suggestQuery(project: Project, provider: AIProvider, topic: string) {
  const r = await runAI(provider, project.id, { task: 'patent_keywords', input: { topic }, validate: validateKeywords });
  return r.data.booleanQuery;
}

/** 自然語言主題 → AI 拆概念與同義詞（語法由程式組合，見 query.ts） */
export async function extractQuery(project: Project, provider: AIProvider, topic: string) {
  if (!topic.trim()) throw Error('請先用一兩句話描述技術主題');
  await updateProject(project.id, { topic: topic.trim() });
  const s = project.patentWorkspace ?? emptyWorkspace();
  const r = await runAI(provider, project.id, { task: 'patent_query', input: { topic: topic.trim(), ownTechnology: profileText(s) }, validate: validateQueryPlan });
  const plan: QueryPlan = { ...r.data, topic: topic.trim(), at: new Date().toISOString(), model: r.model };
  await saveWorkspace(project.id, (v) => ({ ...v, queryPlan: plan }));
  return plan;
}

export const saveQueryPlan = (projectId: string, plan: QueryPlan) => saveWorkspace(projectId, (v) => ({ ...v, queryPlan: plan }));

export async function searchEpo(project: Project, topic: string, query: string, limit: number) {
  if (!query.trim()) throw Error('請輸入英文布林檢索式');
  if (/\b(ADJ\d*|NEAR\d*|SAME)\b|\b(CTB|TAB|ALLD|ALL)\s*=/.test(query)) throw Error('這是 Derwent Innovation 的語法，EPO 看不懂。請改用「① 主題與檢索式」裡的「用 EPO 檢索」，或貼通用布林式。');
  await updateProject(project.id, { topic });
  const filters: SearchFilters = { yearFrom: null, yearTo: null, studyTypes: [], include: '', exclude: '' };
  const result = await runSearch(patentSource, project.id, topic, { booleanQuery: query, concepts: [], synonyms: [], mesh: [] }, filters, Math.max(1, Math.min(2000, Math.floor(limit) || 100)));
  await addToPool(project.id, result.paperIds);
  return { added: result.paperIds.length, total: result.totals.epo };
}

async function saveImportedPatents(projectId:string,records:ImportedPatent[]){
  const ids = await upsertSourceResults(records.map((x) => x.result));
  await addToPool(projectId, ids);
  await saveWorkspace(projectId, (v) => {
    const reviews = { ...v.reviews };
    records.forEach((r, i) => { if (r.reviewedTitle) { const old = reviewFor(v, ids[i]); if (!old.normalizedTitle) reviews[ids[i]] = { ...old, normalizedTitle: r.reviewedTitle }; } });
    return { ...v, reviews };
  });
  return records.length;
}

export async function importPatentText(projectId:string,text:string,source:string){
  return saveImportedPatents(projectId,parsePatentCsv(text,source));
}

export async function importPatentFile(projectId: string, file: File, source: string, onReport?:(report:ImportReport)=>void) {
  const records=file.name.toLowerCase().endsWith('.xlsx')
    ? parsePatentRows((await readXlsxRows(await file.arrayBuffer())).rows,source)
    : parsePatentCsv(await file.text(),source);
  const n=await saveImportedPatents(projectId,records);
  if(onReport){
    const latest=await db.projects.get(projectId);
    const {papers,chunks}=await poolChunks(projectId,latest!.currentPoolVersion);
    const imported=new Set(records.map(r=>publicationKey(r.result.paper as Paper)));
    const mine=papers.filter(p=>imported.has(publicationKey(p)));
    const count=(field:ScreenField)=>mine.filter(p=>fieldSources(p,chunks,[field]).sources.length>0).length;
    onReport({total:mine.length,abstract:count('abstract'),dwpiAbstract:count('dwpiAbstract'),claims:count('claims'),pdf:mine.filter(p=>p.patent?.pdfUrl).length});
  }
  return n;
}
export interface ImportReport{total:number;abstract:number;dwpiAbstract:number;claims:number;pdf:number}

export type { Taxon };
