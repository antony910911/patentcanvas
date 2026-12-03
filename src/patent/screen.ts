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
