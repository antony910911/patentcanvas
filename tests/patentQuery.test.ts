// @vitest-environment happy-dom
import { describe, it, expect } from 'vitest';
import { validateQueryPlan, derwentQuery, genericQuery, epoCql, parseTerms } from '../src/patent/query';
import { parsePatentCsv } from '../src/patent/importCsv';
import { worksheetRows } from '../src/patent/xlsxImport';

const plan = { groups: [{ concept: '厭氧消化', terms: ['anaerobic digest*', 'biogas'] }, { concept: '導電碳', terms: ['activated carbon'] }], ipc: ['C02F11/04'], cpc: [] as string[] };

describe('檢索式', () => {
  it('AI 結果只保留概念、同義詞與合法分類號，去掉語法字元', () => {
    const v = validateQueryPlan({ groups: [{ concept: 'A', terms: ['"biogas"', 'CTB=(x)', 'biogas'] }, { concept: '', terms: ['y'] }], ipc: ['c02f 11/04', 'not-a-code'], cpc: ['Y02E50/30'], notes: 'n' });
    expect(v.groups).toEqual([{ concept: 'A', terms: ['biogas', 'CTB x'] }]);
    expect(v.ipc).toEqual(['C02F11/04']);
    expect(v.cpc).toEqual(['Y02E50/30']);
    expect(() => validateQueryPlan({ groups: [] })).toThrow();
  });
  it('組出 Derwent Innovation 語法：片語用 ADJ、概念內 OR、概念間 AND', () => {
    expect(derwentQuery(plan)).toBe('CTB=(((anaerobic ADJ digest*) OR biogas) AND (activated ADJ carbon))');
    expect(derwentQuery(plan, 'TAB', true)).toBe('TAB=(((anaerobic ADJ digest*) OR biogas) AND (activated ADJ carbon)) AND (IC=(C02F11/04))');
    expect(derwentQuery({ ...plan, groups: [] })).toBe('');
  });
  it('通用與 EPO 寫法', () => {
    expect(genericQuery(plan)).toBe('("anaerobic digest*" OR biogas) AND "activated carbon"');
    expect(epoCql(plan)).toBe('(ta="anaerobic digest*" OR ta=biogas) AND (ta="activated carbon")');
    expect(parseTerms('a, b\nb；c ')).toEqual(['a', 'b', 'c']);
  });
});

describe('Derwent Innovation 匯出檔', () => {
  it('認得 DI 欄位名稱與 PDF Copy 連結', () => {
    const csv = 'Publication Number,Title - Original,Title - DWPI,Abstract - DWPI,Assignee - Standardized,Priority Date - Earliest,PDF Copy\n'
      + 'EP1234567A1,Original title,DWPI title,Some abstract,ACME,2020-01-02,https://example.com/a.pdf\nUS7654321B2,Other,,,,,PDF';
    const rows = parsePatentCsv(csv, 'DI');
    expect(rows[0].result.paper.title).toBe('Original title');
    expect(rows[0].reviewedTitle).toBe('DWPI title');
    expect(rows[0].result.paper.patent?.applicants).toEqual(['ACME']);
    expect(rows[0].result.paper.patent?.pdfUrl).toBe('https://example.com/a.pdf');
    expect(rows[1].result.paper.patent?.pdfUrl).toBeUndefined();
  });
  it('XLSX 儲存格只顯示「PDF」時改讀超連結網址', () => {
    const R = 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
    const files = new Map<string, string>([
      ['xl/workbook.xml', `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ${R}><sheets><sheet name="DI" sheetId="1" r:id="rId1"/></sheets></workbook>`],
      ['xl/_rels/workbook.xml.rels', '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'],
      ['xl/worksheets/sheet1.xml', `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ${R}><sheetData>`
        + '<row r="1"><c r="A1" t="inlineStr"><is><t>Publication Number</t></is></c><c r="B1" t="inlineStr"><is><t>PDF Copy</t></is></c></row>'
        + '<row r="2"><c r="A2" t="inlineStr"><is><t>EP1234567A1</t></is></c><c r="B2" t="inlineStr"><is><t>PDF</t></is></c></row>'
        + '<row r="3"><c r="A3" t="inlineStr"><is><t>EP7654321A1</t></is></c><c r="B3" t="str"><f>HYPERLINK("https://example.com/b.pdf","PDF")</f><v>PDF</v></c></row>'
        + `</sheetData><hyperlinks><hyperlink ref="B2" r:id="rId9"/></hyperlinks></worksheet>`],
      ['xl/worksheets/_rels/sheet1.xml.rels', '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId9" Type="hyperlink" Target="https://example.com/a.pdf" TargetMode="External"/></Relationships>'],
    ]);
    const { rows } = worksheetRows(files);
    expect(rows[1][1]).toBe('https://example.com/a.pdf');
    expect(rows[2][1]).toBe('https://example.com/b.pdf');
  });
});

import { buildEpoQuery } from '../src/sources/epo';
describe('EPO 檢索', () => {
  const f = { yearFrom: null, yearTo: null, studyTypes: [], include: '', exclude: '' };
  it('通用布林式轉成 CQL，不會重複加 ta=', () => {
    const q = buildEpoQuery(genericQuery(plan), f);
    expect(q).toBe('(ta="anaerobic digest*" or ta=biogas) and ta="activated carbon"');
    expect(q).not.toContain('ta=ta');
  });
  it('已經是 CQL 就原樣送出', () => {
    expect(buildEpoQuery(epoCql(plan), f)).toBe(epoCql(plan));
    expect(buildEpoQuery('ic=C02F11/04 and ta=biogas', { ...f, yearFrom: 2020 })).toBe('(ic=C02F11/04 and ta=biogas) and pd within "2020 ' + new Date().getFullYear() + '"');
  });
});
