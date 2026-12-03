import { describe,it,expect } from 'vitest';
import type { Paper, Chunk } from '../src/domain/types';
import { emptyWorkspace,emptyReview,matrix,validateTaxonomy,validateTags,reviseTaxonomy,csv } from '../src/patent/model';
const paper=(id:string,country:string,familyId:string|null):Paper=>({id,ownerId:'local',createdAt:0,updatedAt:0,source:'epo',externalIds:{pmid:null,pmcid:null,doi:null},title:'Patent '+id,authors:[],journal:'',year:2025,abstract:'Conductive carbon increases methane production.',fullTextStatus:'abstract_only',isMock:false,patent:{country,number:id,kind:'A1',familyId,applicants:[],inventors:[],pubDate:'2025-01-01'}});
const nodes=validateTaxonomy({nodes:[{id:'t',dimension:'technology',name:'碳材',parentId:null},{id:'e',dimension:'effect',name:'增產',parentId:null}]});
describe('Patent Canvas taxonomy and statistics',()=>{
 it('counts each family once but preserves documents for drilldown',()=>{
 const papers=[paper('1','EP','F1'),paper('2','US','F1'),paper('3','TW',null)];
 const s=emptyWorkspace();s.taxonomy={...s.taxonomy,nodes,approved:true};
 for(const p of papers)s.reviews[p.id]={...emptyReview(),relevance:'included',classificationVersion:1,tags:nodes.map(n=>({taxonId:n.id,chunkId:null,quote:'',confirmed:true,source:'manual'}))};
 expect(matrix(papers,s,'technology','effect','family').count('碳材','增產')).toBe(2);
 expect(matrix(papers,s,'technology','effect','document').count('碳材','增產')).toBe(3);
 expect(matrix(papers,s,'technology','effect','family').docs('碳材','增產')).toHaveLength(3);
 const revised=reviseTaxonomy(s,nodes);expect(revised.history).toHaveLength(1);expect(matrix(papers,revised,'technology','effect','family').count('碳材','增產')).toBe(0);
 });
 it('rejects cyclic taxonomy and unknown parent',()=>{
 expect(()=>validateTaxonomy({nodes:[{id:'a',dimension:'technology',name:'A',parentId:'a'}]})).toThrow();
 expect(()=>validateTaxonomy({nodes:[{id:'a',dimension:'technology',name:'A',parentId:'b'}]})).toThrow();
 });
 it('rejects invented quotes or taxonomy IDs and leaves valid quotes unconfirmed',()=>{
 const ch:Chunk={id:'c',paperId:'1',section:'abstract',ordinal:0,text:'Conductive carbon increases methane production.',page:null,xmlParagraphId:null,textHash:''};
 const s=emptyWorkspace();s.taxonomy={...s.taxonomy,nodes,approved:true};
 const tags=validateTags({tags:[{taxonId:'t',chunkId:'c',quote:'Conductive carbon'},{taxonId:'e',chunkId:'c',quote:'Unfounded claim'},{taxonId:'new',chunkId:'c',quote:'Conductive carbon'}]},s.taxonomy,[ch]);
 expect(tags).toHaveLength(1);expect(tags[0].confirmed).toBe(false);expect(tags[0].quote).toBe('Conductive carbon');
 });
 it('escapes spreadsheet formulas and embedded quotes',()=>{expect(csv([['=1+1','a"b']])).toContain('"\'=1+1","a""b"');});
});
