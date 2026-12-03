import {describe,it,expect} from 'vitest';
import {validateScreen} from '../src/patent/screen';
import {mergeTaxa,splitTaxon} from '../src/patent/taxonomy';
import {validateTaxonomy} from '../src/patent/model';
describe('screening and taxonomy',()=>{
 it('never treats missing quote as an exclusion',()=>{const r=validateScreen({items:[{paperId:'a',decision:'excluded',reason:'not relevant',evidence:[{sourceId:'t',quote:'fabricated'}]}]},[{paperId:'a',publication:'EP1',stage:'title',sources:[{sourceId:'t',text:'Anaerobic digestion process'}]}]);expect(r[0].suggestion.decision).toBe('uncertain');});
 it('merges or splits taxonomy without cycles',()=>{const ns=validateTaxonomy({nodes:[{id:'a',dimension:'technology',name:'A',parentId:null},{id:'b',dimension:'technology',name:'B',parentId:null},{id:'c',dimension:'technology',name:'C',parentId:'a'}]});expect(mergeTaxa(ns,'a','b').find(x=>x.id==='c')?.parentId).toBe('b');expect(()=>mergeTaxa(ns,'a','c')).toThrow();expect(splitTaxon(ns,'a',[{id:'x',name:'X'},{id:'y',name:'Y'}])).toHaveLength(5);});
});