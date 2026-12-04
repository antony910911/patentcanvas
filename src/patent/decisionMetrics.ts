import type {Paper} from '../domain/types';
import {familyKey,publicationKey,labels,dimensions,dimensionNames,type Dimension,type PatentWorkspaceState,type Axis,matrix} from './model';
export type CountUnit='family'|'document';
export const uniqueCount=(ps:Paper[],unit:CountUnit)=>new Set(ps.map(unit==='family'?familyKey:publicationKey)).size;
export function groups(ps:Paper[],s:PatentWorkspaceState,axis:Axis,unit:CountUnit='family',confirmed=true){
 const g=new Map<string,Paper[]>();
 for(const p of ps)for(const k of labels(p,s,axis,confirmed)){const a=g.get(k)??[];a.push(p);g.set(k,a);}
 return [...g].map(([name,papers])=>({name,papers,n:uniqueCount(papers,unit)})).sort((a,b)=>b.n-a.n||a.name.localeCompare(b.name));
}
/** 每個家族只按樣本中可見最早優先權年計一次；未知日期不代填。 */
export function lifeCycle(ps:Paper[],unit:CountUnit='family'){
 const families=new Map<string,Paper[]>();
 for(const p of ps){const k=unit==='family'?familyKey(p):publicationKey(p);families.set(k,[...(families.get(k)??[]),p]);}
 const yearly=new Map<number,{keys:Set<string>;applicants:Set<string>;papers:Paper[]}>();
 let unknown=0;
 for(const [key,docs] of families){
  const years=docs.map(p=>p.patent?.priorityDate?.slice(0,4)??'').filter(y=>/^\d{4}$/.test(y)&&Number(y)>=1800&&Number(y)<=new Date().getFullYear()).map(Number);
  if(!years.length){unknown++;continue;}
  const y=Math.min(...years);const r=yearly.get(y)??{keys:new Set<string>(),applicants:new Set<string>(),papers:[]};
  r.keys.add(key);r.papers.push(...docs);for(const p of docs)for(const a of p.patent?.applicants??[])if(a.trim())r.applicants.add(a);yearly.set(y,r);
 }
 const rows=[...yearly].sort((a,b)=>a[0]-b[0]).map(([year,r])=>({year,n:r.keys.size,applicants:r.applicants.size,papers:r.papers}));
 return {rows,unknown,total:families.size};
}
export function taxonomyCoverage(ps:Paper[],s:PatentWorkspaceState,dim:Dimension,confirmed=true){
 const classified=ps.filter(p=>labels(p,s,dim,confirmed).length>0);
 return {classified,unclassified:ps.filter(p=>!classified.includes(p))};
}
export function metricsFor(ps:Paper[],s:PatentWorkspaceState,unit:CountUnit,confirmed:boolean){
 const cycle=lifeCycle(ps,unit);
 const m=matrix(ps,s,'technology','effect',unit,confirmed);
 const cells=m.rows.flatMap(r=>m.cols.map(c=>({technology:r,effect:c,n:m.count(r,c)})));
 const breakdown=(axis:Axis)=>groups(ps,s,axis,unit,confirmed).slice(0,20).map(({name,n})=>({name,n}));
 return [
 {id:'scope',label:'樣本範圍',data:{documents:ps.length,units:uniqueCount(ps,unit),unit,unknownFamily:ps.filter(p=>!p.patent?.familyId).length,confirmed}},
 {id:'coverage',label:'分類覆蓋率',data:dimensions.map(d=>({dimension:dimensionNames[d],classified:taxonomyCoverage(ps,s,d,confirmed).classified.length,total:ps.length}))},
 {id:'applicants',label:'申請人排行（非已查證權利人）',data:breakdown('applicant')},
 {id:'owners',label:'來源標示權利人（未經官方查核）',data:breakdown('owner')},
 {id:'taxonomy',label:'目前分類字典',data:s.taxonomy.nodes.map(n=>({id:n.id,name:n.name,dimension:n.dimension,parentId:n.parentId}))},
 {id:'countries',label:'公開國別／專利局',data:breakdown('country')},
 {id:'trend',label:'優先權年與申請人數',data:{unknown:cycle.unknown,rows:cycle.rows.map(({year,n,applicants})=>({year,n,applicants}))}},
 {id:'technology',label:'技術分布',data:breakdown('technology')},
 {id:'effect',label:'功效分布',data:breakdown('effect')},
 {id:'application',label:'應用分布',data:breakdown('application')},
 {id:'density',label:'技術×功效樣本密度（前後各20格）',data:{totalCells:cells.length,coveredDocuments:ps.filter(p=>labels(p,s,'technology',confirmed).length&&labels(p,s,'effect',confirmed).length).length,high:[...cells].sort((a,b)=>b.n-a.n).slice(0,20),low:[...cells].sort((a,b)=>a.n-b.n).slice(0,20)}},
 {id:'competitorTechnology',label:'申請人×技術分布（前20申請人與技術）',data:breakdown('applicant').filter(a=>a.name!=='未知').map(a=>({name:a.name,technologies:groups(ps.filter(p=>labels(p,s,'applicant').includes(a.name)),s,'technology',unit,confirmed).slice(0,10).map(t=>({name:t.name,n:t.n}))}))},
 {id:'legal',label:'人工查核法律狀態',data:breakdown('legal')},
 {id:'landscape',label:'地景分群（非法律分析）',data:s.landscape?{at:s.landscape.at,method:s.landscape.method,poolVersion:s.landscape.poolVersion,scope:s.landscape.scope,groups:[...new Set(s.landscape.points.map(p=>p.cluster))].map(cluster=>({cluster,n:s.landscape!.points.filter(p=>p.cluster===cluster).length,representatives:s.landscape!.points.filter(p=>p.cluster===cluster).slice(0,5).map(p=>({publication:p.publication,title:p.title}))}))}:null}
 ];
}
export type Metric=ReturnType<typeof metricsFor>[number];
