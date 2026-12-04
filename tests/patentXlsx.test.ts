// @vitest-environment happy-dom
import {describe,it,expect} from 'vitest';
import {xlsx} from '../src/patent/office';
import {readXlsxAsCsv,worksheetRows} from '../src/patent/xlsxImport';
import {claimHint} from '../src/patent/claims';
describe('XLSX and claim hints',()=>{
 it('reads editable worksheet without evaluating formulas',async()=>{const b=xlsx([{name:'專利',rows:[['Publication','Title','Publication date'],['EP123A1','=1+1',45658]]}]);const result=await readXlsxAsCsv(b.buffer,'專利');expect(result.csv).toContain('"EP123A1","=1+1","2025-01-01"');});
 it('shows claim-reference hints only',()=>{expect(claimHint('2. The device of claim 1, comprising a filter.',2)).toMatchObject({number:'2',depends:[1]});expect(claimHint('1. An apparatus.',1).depends).toEqual([]);});
});
it('reads DI PDF Copy drawing hyperlink anchored to a blank cell, retaining trailing long Abstract and Claims',()=>{
 const R='xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
 const c=(ref:string,v:string)=>'<c r="'+ref+'" t="inlineStr"><is><t>'+v+'</t></is></c>';
 const file=new Map<string,string>([
 ['xl/workbook.xml','<workbook '+R+'><sheets><sheet name="Sheet1" r:id="s"/></sheets></workbook>'],
 ['xl/_rels/workbook.xml.rels','<Relationships><Relationship Id="s" Target="worksheets/sheet1.xml"/></Relationships>'],
 ['xl/worksheets/sheet1.xml','<worksheet '+R+'><sheetData><row r="1">'+c('A1','Patent Export')+'</row><row r="2">'+c('A2','Publication Number')+c('B2','Title')+c('AK2','PDF Copy')+c('AM2','Abstract')+c('AN2','Claims')+'</row><row r="3">'+c('A3','EP123A1')+c('B3','Patent')+c('AM3','Abstract text')+c('AN3','Long claim '.repeat(2500))+'</row></sheetData><drawing r:id="d"/></worksheet>'],
 ['xl/worksheets/_rels/sheet1.xml.rels','<Relationships><Relationship Id="d" Target="../drawings/drawing1.xml"/></Relationships>'],
 ['xl/drawings/drawing1.xml','<xdr:wsDr xmlns:xdr="urn:xdr" xmlns:a="urn:a" '+R+'><xdr:twoCellAnchor><xdr:from><xdr:col>36</xdr:col><xdr:row>2</xdr:row></xdr:from><xdr:pic><a:hlinkClick r:id="p"/></xdr:pic></xdr:twoCellAnchor></xdr:wsDr>'],
 ['xl/drawings/_rels/drawing1.xml.rels','<Relationships><Relationship Id="p" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" TargetMode="External" Target="https://example.com/pdf"/></Relationships>']
 ]);
 const {rows}=worksheetRows(file);
 expect(rows[1][36]).toBe('https://example.com/pdf');
 expect(rows[1][38]).toBe('Abstract text');
 expect(rows[1][39]).toBe('Long claim '.repeat(2500));
});
