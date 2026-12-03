import type { PatentInfo } from '../domain/types';
import { epoCreds,EPO_NO_KEY_MSG,opsCall,parseExchangeDoc,epoDocToResult,patentNumber } from '../sources/epo';
import type { SourceResult } from '../sources/types';
import { db } from '../db/db';
import { uid } from '../domain/types';
import { sha256Hex } from '../sources/text';
type J=Record<string,unknown>;
const obj=(v:unknown):J=>v&&typeof v==='object'&&!Array.isArray(v)?v as J:{};
const list=(v:unknown):unknown[]=>v==null?[]:Array.isArray(v)?v:[v];
const local=(k:string)=>k.split(':').pop()??k;
const get=(v:unknown,k:string)=>Object.entries(obj(v)).find(([key])=>local(key)===k)?.[1];
function all(v:unknown,key:string):J[]{if(Array.isArray(v))return v.flatMap(x=>all(x,key));if(!v||typeof v!=='object')return [];return Object.entries(v).flatMap(([k,x])=>local(k)===key?list(x).map(obj):all(x,key));}
const txt=(v:unknown):string=>typeof v==='string'||typeof v==='number'?String(v):Array.isArray(v)?v.map(txt).filter(Boolean).join(' '):Object.entries(obj(v)).filter(([k])=>!k.startsWith('@')).map(([,x])=>txt(x)).filter(Boolean).join(' ');
const attr=(v:unknown,k:string)=>txt(obj(v)['@'+k]);
const date=(v:string)=>/^\d{8}$/.test(v)?v.slice(0,4)+'-'+v.slice(4,6)+'-'+v.slice(6):v;
export interface PatentReference { country:string; number:string; kind:string; date:string; category?:string }
export interface LegalEvent { country:string; code:string; date:string; description:string; raw:unknown }
export interface FamilySnapshot { checkedAt:string; type:'INPADOC extended'; members:PatentReference[]; total:number|null }
export function parseReference(v:unknown):PatentReference|null{
 const ids=all(v,'document-id'); const d=ids.find(x=>attr(x,'document-id-type')==='docdb')??ids.find(x=>txt(get(x,'country'))&&txt(get(x,'doc-number')));
 if(!d)return null;const country=txt(get(d,'country')),number=txt(get(d,'doc-number')),kind=txt(get(d,'kind'));return country&&number?{country,number,kind,date:date(txt(get(d,'date')))}:null;
}
const refKey=(p:PatentReference)=>p.country+p.number+p.kind;
export function parseFamily(raw:unknown):{snapshot:FamilySnapshot;docs:SourceResult[]}{
 const family=all(raw,'patent-family')[0];if(!family)throw Error('EPO 家族回傳格式未辨識');
 const members=all(family,'family-member');const docs=all(family,'exchange-document').flatMap(d=>{const p=parseExchangeDoc(d);return p?[p]:[];});
 const refs=members.flatMap(m=>all(m,'publication-reference').flatMap(r=>{const p=parseReference(r);return p?[p]:[];}));
 for(const d of docs)refs.push({country:d.patent.country,number:d.patent.number,kind:d.patent.kind,date:d.patent.pubDate??''});
 const unique=[...new Map(refs.map(r=>[refKey(r),r])).values()];
 const byDoc=new Map(docs.map(d=>[patentNumber(d.patent),d]));
 const results=unique.map((r,i)=>epoDocToResult(byDoc.get(refKey(r))??{patent:{country:r.country,number:r.number,kind:r.kind,pubDate:r.date||null,familyId:null,applicants:[],inventors:[]},title:'',abstract:''},i));
 const total=Number(attr(family,'total-result-count'))||null;
 return {snapshot:{checkedAt:new Date().toISOString(),type:'INPADOC extended',members:unique,total},docs:results};
}
export function parseLegal(raw:unknown):LegalEvent[]{
 return all(raw,'legal').flatMap(e=>{
 const code=attr(e,'code')||attr(e,'legal-event-code')||txt(get(e,'event-code'))||txt(get(e,'legal-event-code'));
 const country=attr(e,'country')||txt(get(e,'country'));const dt=attr(e,'date')||txt(get(e,'date'))||txt(get(e,'event-date'))||txt(get(e,'legal-event-date'));
 const description=txt(get(e,'legal-event-description'))||txt(get(e,'event-description'))||txt(get(e,'description'))||attr(e,'desc')||txt(e);
 return code||description?[{country,code,date:date(dt),description,raw:e}]:[];
 });
}
export function parseCitations(raw:unknown):PatentReference[]{
 return [...new Map(all(raw,'citation').flatMap(c=>all(c,'patcit').flatMap(p=>{const r=parseReference(p);return r?[{...r,category:txt(get(c,'category'))||attr(c,'category')}]:[];})).map(r=>[refKey(r),r])).values()];
}
export function parseDescription(raw:unknown):string[]{
 const ds=all(raw,'description');const d=ds.find(x=>attr(x,'lang').toLowerCase()==='en')??ds[0];if(!d)return [];
 const ps=all(d,'p').map(txt).map(t=>t.trim()).filter(Boolean);if(ps.length)return ps;const t=txt(d).trim();return t?[t]:[];
}
function creds(){const c=epoCreds();if(!c)throw Error(EPO_NO_KEY_MSG);return c;}
function ref(p:PatentInfo){if(!p.kind)throw Error('需要含種類碼的完整公開號才能查詢 EPO');return p.country+'.'+p.number+'.'+p.kind;}
export async function getFamily(p:PatentInfo){const raw=await opsCall<unknown>('family/publication/docdb/'+ref(p)+'/biblio',{},creds());if(!raw)throw Error('EPO 查無家族資料');return parseFamily(raw);}
export async function getLegal(p:PatentInfo){const raw=await opsCall<unknown>('legal/publication/docdb/'+ref(p),{},creds());return {checkedAt:new Date().toISOString(),events:parseLegal(raw),source:'EPO OPS / INPADOC legal events'};}
export async function getCitations(p:PatentInfo){const raw=await opsCall<unknown>('published-data/publication/docdb/'+ref(p)+'/biblio',{},creds());return parseCitations(raw);}
export async function getCitationDocument(p:PatentReference){const raw=await opsCall<unknown>('published-data/publication/docdb/'+ref({...p,familyId:null,pubDate:null,applicants:[],inventors:[]})+'/biblio',{},creds());const d=all(raw,'exchange-document').map(parseExchangeDoc).find(x=>x&&patentNumber(x.patent)===refKey(p));if(!d)throw Error('EPO 未取得此引證文件書目');return epoDocToResult(d,0);}
export async function addDescription(paperId:string,p:PatentInfo){
 const raw=await opsCall<unknown>('published-data/publication/docdb/'+ref(p)+'/description',{},creds());const paras=parseDescription(raw);
 const existing=await db.chunks.where('paperId').equals(paperId).toArray();
 const seen=new Set(existing.map(c=>c.textHash));const rows=[];
 for(const [i,text] of paras.entries()){const hash=await sha256Hex(text);if(seen.has(hash))continue;seen.add(hash);rows.push({id:uid(),paperId,section:'other' as const,ordinal:existing.length+rows.length,text,page:null,xmlParagraphId:'description-'+(i+1),textHash:hash});}
 await db.chunks.bulkAdd(rows);return {available:paras.length,added:rows.length};
}
