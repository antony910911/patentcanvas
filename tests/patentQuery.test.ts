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

describe('實際 Derwent Innovation 匯出格式', () => {
  const H = ['Publication Number', 'Title', 'Title - DWPI', 'Priority Date', 'Application Date', 'Publication Date', 'Dead/Alive', 'IPC - Current', 'IPC - Current - DWPI', 'Assignee/Applicant', 'Optimized Assignee', 'Ultimate Parent', 'PDF Copy', 'Item Number'];
  const pad = (v: string) => '\r\n' + v + '\r\n';
  it('跳過第一列說明、去掉儲存格前後換行、認得 TW 新型、IPC 與申請人格式', () => {
    const q = (v: string) => '"' + pad(v).replaceAll('"', '""') + '"';
    const csv = [
      [q('Patent Export, 2026-12-04'), '', q('Search results for: CTB=(x)')].join(','),
      H.map(q).join(','),
      ['ZZ1234567B', 'Waste system | 系統', 'Waste processing system comprises sensor', '2024-03-20', '2024-03-20', '2024-06-04', 'Alive', 'C12M0001107 | C02F001104', 'C02F001104', 'Example Academy,CN', 'EXAMPLE ACAD', 'EXAMPLE ACAD', '', '1'].map(q).join(','),
      ['TWM123456U', 'Control system', 'Control system for digester', '2018-01-02', '2018-01-02', '2018-08-01', 'Dead', 'G05B001902', '', 'Someone Lin,TW', '', '', '', '2'].map(q).join(','),
    ].join('\r\n');
    const rows = parsePatentCsv(csv, 'DI');
    expect(rows).toHaveLength(2);
    const a = rows[0].result.paper.patent!;
    expect(a).toMatchObject({ country: 'ZZ', number: '1234567', kind: 'B', pubDate: '2024-06-04', priorityDate: '2024-03-20', applicants: ['EXAMPLE ACAD'], ipc: ['C12M1/107', 'C02F11/04'] });
    expect(rows[0].reviewedTitle).toBe('Waste processing system comprises sensor');
    expect(rows[1].result.paper.patent).toMatchObject({ country: 'TW', number: 'M123456', kind: 'U', applicants: ['Someone Lin'] });
  });
  it('XLSX：說明列在上、公開號儲存格的超連結存成 DI 連結', () => {
    const R = 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
    const c = (ref: string, v: string) => `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${pad(v)}</t></is></c>`;
    const files = new Map<string, string>([
      ['xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ${R}><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>`],
      ['xl/_rels/workbook.xml.rels', '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'],
      ['xl/worksheets/sheet1.xml', `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ${R}><sheetData>`
        + `<row r="1">${c('A1', 'Patent Export, 2026-12-04')}${c('C1', 'Search results for: x')}</row>`
        + `<row r="2">${c('A2', 'Publication Number')}${c('B2', 'Title')}${c('C2', 'PDF Copy')}</row>`
        + `<row r="3">${c('A3', 'ZZ1234567B')}${c('B3', 'Waste system')}${c('C3', '')}</row>`
        + `</sheetData><hyperlinks><hyperlink ref="A3" r:id="rIdLA3"/></hyperlinks></worksheet>`],
      ['xl/worksheets/_rels/sheet1.xml.rels', '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdLA3" Type="hyperlink" Target="https://example.com/di?data=abc" TargetMode="External"/></Relationships>'],
    ]);
    const { rows } = worksheetRows(files);
    expect(rows[0].map((x) => x.trim())).toEqual(['Publication Number', 'Title', 'PDF Copy', 'Publication Number Link']);
    const csv = rows.map((r) => Array.from(r, (v) => '"' + (v ?? '').replaceAll('"', '""') + '"').join(',')).join('\n');
    const p = parsePatentCsv(csv, 'DI')[0].result.paper.patent!;
    expect(p.sourceUrl).toBe('https://example.com/di?data=abc');
    expect(p.pdfUrl).toBeUndefined();
  });
});
