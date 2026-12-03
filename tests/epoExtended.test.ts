import {describe,it,expect} from 'vitest';
import {parseFamily,parseLegal,parseDescription,parseCitations} from '../src/patent/epoExtended';
import {parseBody} from '../worker/patents';
const ref={ 'document-id':{'@document-id-type':'docdb',country:{$:'EP'},'doc-number':{$:'123'},kind:{$:'A1'},date:{$:'20250101'}}};
describe('extended OPS data',()=>{
 it('preserves family member reference without inventing simple family ID',()=>{const r=parseFamily({'ops:world-patent-data':{'ops:patent-family':{'@total-result-count':'1','ops:family-member':{'publication-reference':ref}}}});expect(r.snapshot.members[0].number).toBe('123');expect(r.docs[0].paper.patent?.familyId).toBeNull();});
 it('extracts legal event without inferring rights',()=>{expect(parseLegal({'ops:legal':{'@code':'X','@country':'EP','@date':'20250101','@desc':'Example'}})[0]).toMatchObject({country:'EP',code:'X',date:'2025-01-01'});});
 it('extracts patent citations and description paragraphs',()=>{expect(parseCitations({citation:{patcit:ref}})[0].number).toBe('123');expect(parseDescription({'ftxt:description':{'@lang':'en',p:[{$:'first'},{$:'second'}]}})).toEqual(['first','second']);});
 it('allowlists only specific OPS paths',()=>{const b={key:'k',secret:'s',params:{}};expect(parseBody({...b,path:'family/publication/docdb/EP.123.A1/biblio'}).path).toContain('family');expect(parseBody({...b,path:'legal/publication/docdb/EP.123.A1'}).path).toContain('legal');expect(()=>parseBody({...b,path:'family/publication/docdb/../bad'})).toThrow();});
});
