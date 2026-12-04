import type { ScreenSuggestion } from './screen';
import type { LandscapeSnapshot } from './landscape';
import type { StrategySnapshot } from './strategy';
import type { FamilySnapshot, LegalEvent, PatentReference } from './epoExtended';
import type { Paper, Chunk } from '../domain/types';
import { locateQuote } from '../evidence/normalize';

export const dimensions = ['technology','application','effect','problem','feature'] as const;
export type Dimension = typeof dimensions[number];
export const dimensionNames: Record<Dimension,string> = {technology:'技術', application:'應用', effect:'功效', problem:'技術問題', feature:'技術特徵'};
export type Axis = Dimension | 'applicant' | 'owner' | 'country' | 'year' | 'applicationYear' | 'priorityYear' | 'legal' | 'ipc' | 'cpc';
export const axisNames: Record<Axis,string> = {...dimensionNames, applicant:'申請人',owner:'來源標示權利人（未查證）',country:'公開國別／專利局',year:'公開年',applicationYear:'申請年',priorityYear:'最早優先權年（文件資料）',legal:'法律狀態（人工查核）',ipc:'IPC',cpc:'CPC'};
export interface Taxon { id:string; dimension:Dimension; name:string; parentId:string|null }
export interface Taxonomy { version:number; approved:boolean; nodes:Taxon[]; at:number }
export interface PatentTag { taxonId:string; chunkId:string|null; quote:string; confirmed:boolean; source:'ai'|'manual' }
/** 白板篩選等級（PDF 第五節）：A 核心相關、B 相關／替代技術、C 待確認、D 明顯無關（排除但保留紀錄） */
export type Grade='A'|'B'|'C'|'D';
export interface PatentReview {
  relevance:'pending'|'included'|'excluded';
  grade?:Grade;
  stage:'title'|'abstract'|'claims';
  starred:boolean; note:string; normalizedTitle?:string;
  classificationVersion?:number; tags:PatentTag[];
  /** 每輪 AI 判讀一筆，鍵是欄位組合（舊資料為 title／abstract／claims） */
  screening?:Record<string,ScreenSuggestion&{key?:string;fields?:string[]}>;
  priorClassifications?:{version:number;tags:PatentTag[]}[];
  familySnapshot?:FamilySnapshot;
  legalEvents?:{checkedAt:string;source:string;events:LegalEvent[]};
  citations?:{checkedAt:string;refs:PatentReference[]};
  legal?:{status:string; checkedAt:string; source:string};
}
export interface PatentBoardState {positions:Record<string,{x:number;y:number}>;edges:{id:string;source:string;target:string}[];groups:Record<string,string>}
/** 自身技術輪廓（PDF 第八節）：逐項描述自己的研發方向，供篩選、分類與比對時參考 */
export interface ProfileItem { label:string; value:string }
export interface ScreenPass { key:string; fields:string[]; at:string; model:string; count:number; scope:'pending'|'recheck' }
export interface PatentWorkspaceState { insights?:Record<string,import('./decisionInsight').InsightSnapshot>; screenPasses?:ScreenPass[]; queryPlan?:import('./query').QueryPlan; profile?:ProfileItem[]; landscape?:LandscapeSnapshot; board?:PatentBoardState; strategy?:StrategySnapshot; taxonomy:Taxonomy; history:Taxonomy[]; reviews:Record<string,PatentReview> }
export const emptyTaxonomy = ():Taxonomy => ({version:1,approved:false,nodes:[],at:Date.now()});
export const emptyWorkspace = ():PatentWorkspaceState => ({taxonomy:emptyTaxonomy(),history:[],reviews:{}});
export const emptyReview = ():PatentReview => ({relevance:'pending',stage:'title',starred:false,note:'',tags:[]});
export const reviewFor = (s:PatentWorkspaceState,id:string) => s.reviews[id] ?? emptyReview();
export const publicationKey = (p:Paper) => p.patent ? p.patent.country+p.patent.number+p.patent.kind : p.id;
export const familyKey = (p:Paper) => p.patent?.familyId ? 'family:'+p.patent.familyId : 'document:'+publicationKey(p);
export function reviseTaxonomy(s:PatentWorkspaceState,nodes:Taxon[]):PatentWorkspaceState {
  const reviews=Object.fromEntries(Object.entries(s.reviews).map(([id,r])=>[id,r.classificationVersion===s.taxonomy.version?{...r,priorClassifications:[...(r.priorClassifications??[]),{version:s.taxonomy.version,tags:r.tags}]}:r]));
  return {...s,reviews,history:[...s.history,s.taxonomy],taxonomy:{version:s.taxonomy.version+1,approved:false,nodes,at:Date.now()}};
}
export function labels(p:Paper,s:PatentWorkspaceState,axis:Axis,confirmedOnly=true):string[] {
  const r=reviewFor(s,p.id);
  if(axis==='applicant') return p.patent?.applicants.length ? p.patent.applicants : ['未知'];
  if(axis==='owner') return p.patent?.reportedOwners?.length?p.patent.reportedOwners:['未知'];
  if(axis==='country') return [p.patent?.country||'未知'];
  if(axis==='year') return [p.patent?.pubDate?.slice(0,4)||'未知'];
  if(axis==='applicationYear') return [p.patent?.applicationDate?.slice(0,4)||'未知'];
  if(axis==='priorityYear') return [p.patent?.priorityDate?.slice(0,4)||'未知'];
  if(axis==='legal') return [r.legal?.status||'未查核'];
  if(axis==='ipc') return p.patent?.ipc?.length?p.patent.ipc:['未知'];
  if(axis==='cpc') return p.patent?.cpc?.length?p.patent.cpc:['未知'];
  if(r.classificationVersion!==s.taxonomy.version) return [];
  const tags=r.tags.filter(t=>!confirmedOnly||t.confirmed);
  return [...new Set(tags.flatMap(t=>{const n=s.taxonomy.nodes.find(n=>n.id===t.taxonId&&n.dimension===axis);return n?[n.name]:[]}))];
}
export function matrix(papers:Paper[],s:PatentWorkspaceState,rowAxis:Axis,colAxis:Axis,unit:'family'|'document',confirmedOnly=true) {
  const axisValues=(axis:Axis)=>dimensions.includes(axis as Dimension)
    ? [...new Set(s.taxonomy.nodes.filter(n=>n.dimension===axis).map(n=>n.name))]
    : [...new Set(papers.flatMap(p=>labels(p,s,axis,confirmedOnly)))].sort();
  const rows=axisValues(rowAxis),cols=axisValues(colAxis);
  const cells=new Map<string,Paper[]>();
  for(const p of papers) for(const r of labels(p,s,rowAxis,confirmedOnly)) for(const c of labels(p,s,colAxis,confirmedOnly)) {
    const key=JSON.stringify([r,c]); const list=cells.get(key)??[]; if(!list.some(x=>x.id===p.id))list.push(p); cells.set(key,list);
  }
  const docs=(r:string,c:string)=>cells.get(JSON.stringify([r,c]))??[];
  const count=(r:string,c:string)=>new Set(docs(r,c).map(unit==='family'?familyKey:publicationKey)).size;
  return {rows,cols,docs,count};
}
function obj(v:unknown):Record<string,unknown>{if(!v||typeof v!=='object'||Array.isArray(v))throw Error('AI 回傳格式錯誤');return v as Record<string,unknown>;}
export function validateTaxonomy(v:unknown):Taxon[]{
  const a=obj(v).nodes;if(!Array.isArray(a)||a.length>100||!a.length)throw Error('分類節點必須為 1–100 筆');
  const nodes=a.map(x=>{const o=obj(x);if(typeof o.id!=='string'||!o.id||typeof o.name!=='string'||!o.name.trim()||!dimensions.includes(o.dimension as Dimension))throw Error('無效分類節點');return {id:o.id,dimension:o.dimension as Dimension,name:o.name.trim(),parentId:typeof o.parentId==='string'?o.parentId:null};});
  if(new Set(nodes.map(n=>n.id)).size!==nodes.length)throw Error('重複分類 ID');
  if(new Set(nodes.map(n=>n.dimension+':'+n.name)).size!==nodes.length)throw Error('同維度分類名稱重複');
  for(const n of nodes){const seen=new Set([n.id]);let parent=n.parentId;while(parent){const p=nodes.find(x=>x.id===parent&&x.dimension===n.dimension);if(!p||seen.has(parent))throw Error('分類樹的父節點不存在或有循環');seen.add(parent);parent=p.parentId;}}
  return nodes;
}
export function validateTags(v:unknown,taxonomy:Taxonomy,chunks:Chunk[]):PatentTag[]{
  const a=obj(v).tags;if(!Array.isArray(a)||a.length>50)throw Error('AI 標籤格式錯誤');
  const out:PatentTag[]=[];
  for(const x of a){const o=obj(x);if(typeof o.taxonId!=='string'||!taxonomy.nodes.some(n=>n.id===o.taxonId)||typeof o.chunkId!=='string'||typeof o.quote!=='string')continue;
    const ch=chunks.find(c=>c.id===o.chunkId);const pos=ch?locateQuote(ch.text,o.quote):null;if(!ch||!pos)continue;
    if(!out.some(t=>t.taxonId===o.taxonId))out.push({taxonId:o.taxonId,chunkId:ch.id,quote:ch.text.slice(pos.start,pos.end),confirmed:false,source:'ai'});
  }
  return out;
}
export const csv = (rows:(string|number)[][])=>'\uFEFF'+rows.map(row=>row.map(v=>{let s=String(v);if(/^[\s]*[=+@-]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"';}).join(',')).join('\r\n');

export const gradeRelevance:Record<Grade,PatentReview['relevance']>={A:'included',B:'included',C:'pending',D:'excluded'};
/** 卡片所在的篩選欄；等級與相關性不一致時（例如在表格改過相關性）以相關性為準 */
export function laneOf(r:PatentReview):Grade|'pending'{
  if(r.grade&&gradeRelevance[r.grade]===r.relevance)return r.grade;
  return r.relevance==='included'?'B':r.relevance==='excluded'?'D':'pending';
}
export const defaultProfile=():ProfileItem[]=>['技術目的','核心材料','製程','應用場域／料源','操作方法','潛在機制','預期功效'].map(label=>({label,value:''}));
