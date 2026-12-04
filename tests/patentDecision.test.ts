import {expect,it} from 'vitest';
import type {Paper} from '../src/domain/types';
import {lifeCycle,metricsFor,taxonomyCoverage} from '../src/patent/decisionMetrics';
import {emptyWorkspace} from '../src/patent/model';
import {validateInsights} from '../src/patent/decisionInsight';
const p=(id:string,familyId:string|null,priorityDate:string|null,applicants:string[]):Paper=>({id,ownerId:'local',createdAt:0,updatedAt:0,source:'epo',externalIds:{pmid:null,pmcid:null,doi:null},title:id,authors:[],journal:'',year:null,abstract:'',fullTextStatus:'none',isMock:false,patent:{country:'EP',number:id,kind:'A1',familyId,applicants,inventors:[],pubDate:null,priorityDate}});
it('life cycle counts each family once at earliest observed priority and tracks missing dates',()=>{
 const docs=[p('1','A','2020-01-01',['X']),p('2','A','2021-01-01',['X']),p('3','B','2020-01-01',['Y']),p('4',null,null,[])];
 const r=lifeCycle(docs);
 expect(r.total).toBe(3);expect(r.unknown).toBe(1);expect(r.rows.map(({year,n,applicants})=>({year,n,applicants}))).toEqual([{year:2020,n:2,applicants:2}]);
 expect(taxonomyCoverage(docs,emptyWorkspace(),'technology').unclassified.length).toBe(4);
});
it('requires a real metric or verified passage for AI interpretation',()=>{
 const docs=[p('1','A','2020-01-01',['X'])],metrics=metricsFor(docs,emptyWorkspace(),'family',true);
 const item={title:'a',observation:'b',meaning:'c',action:'d',limits:'e',evidence:[]};
 expect(()=>validateInsights({items:[{...item,metricIds:['fake']}]},metrics,docs,[])).toThrow();
 expect(validateInsights({items:[{...item,metricIds:['scope']}]},metrics,docs,[])).toHaveLength(1);
});
