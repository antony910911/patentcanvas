// @vitest-environment happy-dom
import {describe,it,expect} from 'vitest';
import {xlsx} from '../src/patent/office';
import {readXlsxAsCsv} from '../src/patent/xlsxImport';
import {claimHint} from '../src/patent/claims';
describe('XLSX and claim hints',()=>{
 it('reads editable worksheet without evaluating formulas',async()=>{const b=xlsx([{name:'專利',rows:[['Publication','Title','Publication date'],['EP123A1','=1+1',45658]]}]);const result=await readXlsxAsCsv(b.buffer,'專利');expect(result.csv).toContain('"EP123A1","=1+1","2025-01-01"');});
 it('shows claim-reference hints only',()=>{expect(claimHint('2. The device of claim 1, comprising a filter.',2)).toMatchObject({number:'2',depends:[1]});expect(claimHint('1. An apparatus.',1).depends).toEqual([]);});
});