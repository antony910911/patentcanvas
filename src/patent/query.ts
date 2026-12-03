// 檢索式：AI 只負責把技術主題拆成「概念 × 同義詞」與分類號，實際語法由程式組合，
// 避免 AI 寫出資料庫不接受的語法（PDF：AI 負責理解，程式負責產出）。
export interface ConceptGroup { concept: string; terms: string[] }
export interface QueryPlan { topic: string; groups: ConceptGroup[]; ipc: string[]; cpc: string[]; notes: string; at: string; model: string }

const obj = (x: unknown): Record<string, unknown> => (x && typeof x === 'object' && !Array.isArray(x) ? (x as Record<string, unknown>) : {});
const clean = (s: string) => s.replace(/[()"=]/g, ' ').replace(/\s+/g, ' ').trim();
const strs = (v: unknown, max: number) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').map(clean).filter(Boolean).slice(0, max) : []);
const classCode = (s: string) => s.toUpperCase().replace(/\s+/g, '');

export function validateQueryPlan(v: unknown): Omit<QueryPlan, 'topic' | 'at' | 'model'> {
  const o = obj(v);
  if (!Array.isArray(o.groups)) throw Error('檢索式格式錯誤：缺少 groups');
  const groups = o.groups.map(obj).map((g) => ({ concept: typeof g.concept === 'string' ? g.concept.trim().slice(0, 60) : '', terms: [...new Set(strs(g.terms, 15))] }))
    .filter((g) => g.concept && g.terms.length).slice(0, 6);
  if (!groups.length) throw Error('AI 沒有產生可用的概念與同義詞');
  const codes = (x: unknown) => [...new Set(strs(x, 12).map(classCode).filter((c) => /^[A-HY]\d{2}[A-Z](\d{1,4}\/\d{1,6})?$/.test(c)))];
  return { groups, ipc: codes(o.ipc), cpc: codes(o.cpc), notes: typeof o.notes === 'string' ? o.notes.trim().slice(0, 600) : '' };
}

/** 文字列（每行或逗號分隔）↔ 同義詞陣列，給使用者手動修改用 */
export const parseTerms = (text: string) => [...new Set(text.split(/[\n,，;；]+/).map(clean).filter(Boolean))].slice(0, 20);

// Derwent Innovation：多字片語用 ADJ 連接（需依序相鄰），* 為截字
const diTerm = (t: string) => (t.includes(' ') ? '(' + t.split(' ').join(' ADJ ') + ')' : t);
const quoted = (t: string) => (t.includes(' ') ? '"' + t + '"' : t);
const group = (terms: string[], f: (t: string) => string) => (terms.length > 1 ? '(' + terms.map(f).join(' OR ') + ')' : f(terms[0]));
const active = (p: Pick<QueryPlan, 'groups'>) => p.groups.filter((g) => g.terms.length);

export type DiField = 'CTB' | 'TAB' | 'ALLD';
export const DI_FIELDS: { id: DiField; label: string }[] = [
  { id: 'CTB', label: 'CTB 標題＋摘要＋請求項（含 DWPI）' },
  { id: 'TAB', label: 'TAB 標題＋摘要（含 DWPI）' },
  { id: 'ALLD', label: 'ALLD 全文（含 DWPI）' },
];

export function derwentQuery(p: Pick<QueryPlan, 'groups' | 'ipc' | 'cpc'>, field: DiField = 'CTB', withClasses = false): string {
  const gs = active(p);
  if (!gs.length) return '';
  const kw = field + '=(' + gs.map((g) => group(g.terms, diTerm)).join(' AND ') + ')';
  const cls = [p.ipc.length ? 'IC=(' + p.ipc.join(' OR ') + ')' : '', p.cpc.length ? 'CPC=(' + p.cpc.join(' OR ') + ')' : ''].filter(Boolean);
  return withClasses && cls.length ? kw + ' AND (' + cls.join(' OR ') + ')' : kw;
}

/** 通用布林式（Google Patents、Espacenet 智慧檢索等） */
export const genericQuery = (p: Pick<QueryPlan, 'groups'>) => active(p).map((g) => group(g.terms, quoted)).join(' AND ');

/** EPO OPS CQL（ta = 標題或摘要），給沒有 DI 時直接在這裡檢索 */
export const epoCql = (p: Pick<QueryPlan, 'groups'>) => active(p).map((g) => '(' + g.terms.map((t) => 'ta=' + quoted(t)).join(' OR ') + ')').join(' AND ');
