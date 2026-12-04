import type {Paper,Chunk} from '../domain/types';
import {locateQuote} from '../evidence/normalize';
import {publicationKey,type PatentReview} from './model';
export type ScreenStage=PatentReview['stage'];
export interface ScreenSuggestion{stage:ScreenStage;decision:'included'|'excluded'|'uncertain';reason:string;suggestedTitle:string;evidence:{sourceId:string;quote:string}[];at:string;model:string;accepted?:boolean}
export function screenSources(p:Paper,chunks:Chunk[],stage:ScreenStage){
 const src=[{sourceId:'title:'+p.id,text:p.title}];
 if(stage!=='title')src.push(...chunks.filter(c=>c.paperId===p.id&&c.section==='abstract').slice(0,3).map(c=>({sourceId:c.id,text:c.text.slice(0,2500)})));
 if(stage==='claims')src.push(...chunks.filter(c=>c.paperId===p.id&&(c.section==='claims'||c.section==='other')).slice(0,15).map(c=>({sourceId:c.id,text:c.text.slice(0,2500)})));
 return {paperId:p.id,publication:publicationKey(p),stage,sources:src};
}
type Input=ReturnType<typeof screenSources>;
const obj=(x:unknown):Record<string,unknown>=>x&&typeof x==='object'&&!Array.isArray(x)?x as Record<string,unknown>:{};
export function validateScreen(raw:unknown,inputs:Input[]):{paperId:string;suggestion:Omit<ScreenSuggestion,'at'|'model'>}[]{
 const items=obj(raw).items;if(!Array.isArray(items))throw Error('初審結果格式錯誤');const out:ReturnType<typeof validateScreen>=[];
 for(const item of items){const o=obj(item);const input=inputs.find(x=>x.paperId===o.paperId);if(!input||out.some(x=>x.paperId===input.paperId))continue;
 const reason=typeof o.reason==='string'?o.reason.trim().slice(0,1000):'';if(!reason)continue;
 const evidence:ScreenSuggestion['evidence']=[];
 for(const x of Array.isArray(o.evidence)?o.evidence:[]){const e=obj(x),src=input.sources.find(s=>s.sourceId===e.sourceId);const q=src&&typeof e.quote==='string'?locateQuote(src.text,e.quote):null;if(src&&q)evidence.push({sourceId:src.sourceId,quote:src.text.slice(q.start,q.end)});}
 const decision=(o.decision==='included'||o.decision==='excluded')&&evidence.length?o.decision:'uncertain';
 out.push({paperId:input.paperId,suggestion:{stage:input.stage,decision,reason,suggestedTitle:typeof o.suggestedTitle==='string'?o.suggestedTitle.slice(0,500):'',evidence:evidence.slice(0,4)}});
 }
 if(!out.length)throw Error('沒有可用初審建議');return out;
}

// ---- 依欄位判讀（可多輪） ----
// 使用者自己挑 AI 要讀哪些欄位；每種欄位組合是一輪，結果分開保存。
// 多輪合併時採「寧可多留」：任何一輪認為相關就建議納入，避免只看單一欄位而漏掉。
export type ScreenField = 'title' | 'dwpiTitle' | 'abstract' | 'dwpiAbstract' | 'claims' | 'classes' | 'pdfText';
export const SCREEN_FIELDS: { id: ScreenField; label: string; hint: string }[] = [
  { id: 'title', label: '原始標題', hint: '最快，但標題常常寫得很模糊' },
  { id: 'dwpiTitle', label: 'DWPI／整理標題', hint: 'DWPI 改寫過的標題，通常比原標題清楚' },
  { id: 'abstract', label: '原始摘要', hint: '申請人自己寫的摘要' },
  { id: 'dwpiAbstract', label: 'DWPI 摘要', hint: 'Novelty／Use／Advantage，最適合判斷技術重點' },
  { id: 'claims', label: '請求項', hint: '保護範圍；Excel 要匯出 Claims 欄' },
  { id: 'pdfText', label: 'PDF 全文文字', hint: '需先擷取 PDF；按頁保留原文，掃描圖不會自動辨識' },
  { id: 'classes', label: 'IPC／CPC', hint: '分類號，補抓用詞不同但技術相同的專利' },
];
export const passKey = (fields: ScreenField[]) => [...fields].sort().join('+');
export const passLabel = (key: string) => key.split('+').map((k) => SCREEN_FIELDS.find((f) => f.id === k)?.label ?? ({ title: '標題', abstract: '標題＋摘要', claims: '請求項' } as Record<string, string>)[k] ?? k).join('＋');

// 同一公開號可能重匯多次。保留歷史 chunk 供既有引文使用，判讀使用最新匯入版本。
export function latestImported(chunks: Chunk[], marker: string): Chunk | undefined {
  return chunks.filter(c=>c.xmlParagraphId===marker).sort((a,b)=>b.ordinal-a.ordinal)[0];
}

export function fieldSources(p: Paper, chunks: Chunk[], fields: ScreenField[], normalizedTitle?: string) {
  const mine = chunks.filter((c) => c.paperId === p.id);
  const src: { sourceId: string; text: string }[] = [];
  const has = (f: ScreenField) => fields.includes(f);
  if (has('title') && p.title) src.push({ sourceId: 'title:' + p.id, text: p.title });
  if (has('dwpiTitle') && normalizedTitle) src.push({ sourceId: 'dwpititle:' + p.id, text: normalizedTitle });
  const original = latestImported(mine,'imported-abstract');
  const dwpi = latestImported(mine,'imported-dwpi');
  const claims = latestImported(mine,'imported-claims');
  if (has('abstract')) src.push(...(original?[original]:mine.filter(c=>c.section==='abstract'&&c.xmlParagraphId!=='imported-dwpi').slice(0,3)).map(c=>({sourceId:c.id,text:c.text})));
  if (has('dwpiAbstract') && dwpi) src.push({sourceId:dwpi.id,text:dwpi.text});
  // Excel Claims 一格可能有數萬字，不能只取前 2500 字；以單件批次送 AI。
  if (has('claims')) src.push(...(claims?[claims]:mine.filter(c=>c.section==='claims').slice(0,15)).map(c=>({sourceId:c.id,text:c.text})));
  if (has('classes') && (p.patent?.ipc?.length || p.patent?.cpc?.length)) src.push({ sourceId: 'classes:' + p.id, text: ['IPC: ' + (p.patent?.ipc ?? []).join(', '), 'CPC: ' + (p.patent?.cpc ?? []).join(', ')].join('\n') });
  if(has('pdfText')){
    const pages=new Map<number,Chunk>();
    for(const c of mine.filter(c=>c.xmlParagraphId?.startsWith('patent-pdf-page-')).sort((a,b)=>a.ordinal-b.ordinal))if(c.page!==null)pages.set(c.page,c);
    src.push(...[...pages.values()].sort((a,b)=>(a.page??0)-(b.page??0)).map(c=>({sourceId:c.id,text:c.text})));
  }
  const stage: ScreenStage = has('claims') || has('pdfText') ? 'claims' : has('abstract') || has('dwpiAbstract') ? 'abstract' : 'title';
  return { paperId: p.id, publication: publicationKey(p), stage, sources: src };
}

/** 有幾件專利具備這個欄位（給使用者挑欄位時參考） */
export function fieldCoverage(papers: Paper[], chunks: Chunk[], titles: Record<string, string | undefined>) {
  const out = {} as Record<ScreenField, number>;
  for (const f of SCREEN_FIELDS) out[f.id] = papers.filter((p) => fieldSources(p, chunks, [f.id], titles[p.id]).sources.length > 0).length;
  return out;
}

export type ScreenMap = Record<string, ScreenSuggestion & { key?: string; fields?: string[] }>;
const rank = { included: 2, uncertain: 1, excluded: 0 } as const;
/** 合併各輪判讀：取最「相關」的那一輪（寧可多留，不要漏掉） */
export function combinedSuggestion(screening: ScreenMap | undefined): (ScreenSuggestion & { rounds: number; accepted?: boolean }) | null {
  const all = Object.values(screening ?? {}).filter((x): x is ScreenSuggestion => !!x);
  if (!all.length) return null;
  const best = [...all].sort((a, b) => rank[b.decision] - rank[a.decision] || b.at.localeCompare(a.at))[0];
  return { ...best, rounds: all.length, accepted: all.every((x) => x.accepted) };
}
