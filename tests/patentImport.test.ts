import { describe,it,expect } from 'vitest';
import { parsePatentCsv } from '../src/patent/importCsv';
describe('patent CSV import',()=>{
 it('preserves original and DWPI title, multiline abstract and document identity',()=>{
 const rows=parsePatentCsv('Publication,Title,DWPI Title,Abstract,Family ID\nEP1234567A1,Original,Reviewed,"Line 1\nLine 2",F1\nUS1234567B2,Other,,,F1','DWPI');
 expect(rows).toHaveLength(2);expect(rows[0].reviewedTitle).toBe('Reviewed');expect(rows[0].result.paper.title).toBe('Original');expect(rows[0].result.paper.patent?.kind).toBe('A1');expect(rows[0].result.paper.patent?.familyId).toBe(rows[1].result.paper.patent?.familyId);expect(rows[0].result.chunks[0].text).toContain('\n');
 });
 it('rejects invalid publication number and missing source',()=>{expect(()=>parsePatentCsv('Publication,Title\nwrong,X','A')).toThrow();expect(()=>parsePatentCsv('Publication,Title\nEP123A1,X','')).toThrow();});
});
