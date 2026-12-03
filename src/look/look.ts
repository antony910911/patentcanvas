// 外觀設定（字型、字級、白板背景、便利貼預設顏色）：存在這台裝置
import { useSyncExternalStore } from 'react';

export interface FontDef {
  id: string;
  label: string;
  stack: string;
  /** 需要從 Google Fonts 載入的字型（離線時會改用備援字型） */
  google?: string;
  note?: string;
}

const CJK_FALLBACK = "'PingFang TC', 'Noto Sans TC', 'Microsoft JhengHei', 'Heiti TC', sans-serif";

export const FONTS: FontDef[] = [
  { id: 'system', label: '系統字型（蘋方／Segoe）', stack: `-apple-system, BlinkMacSystemFont, 'Segoe UI', ${CJK_FALLBACK}` },
  {
    id: 'jhenghei',
    label: '微軟正黑體',
    stack: `'Microsoft JhengHei', '微軟正黑體', 'Segoe UI', ${CJK_FALLBACK}`,
    note: 'Windows 內建；iPad／Mac 沒有這套字，會自動改用蘋方',
  },
  { id: 'noto', label: '思源黑體', stack: `'Noto Sans TC', ${CJK_FALLBACK}`, google: 'Noto+Sans+TC:wght@400;500;700', note: '需要網路下載一次' },
  { id: 'serif', label: '思源宋體（書卷感）', stack: `'Noto Serif TC', Georgia, 'Songti TC', serif`, google: 'Noto+Serif+TC:wght@400;600', note: '需要網路下載一次' },
  { id: 'huninn', label: '粉圓體（圓潤可愛）', stack: `'Huninn', ${CJK_FALLBACK}`, google: 'Huninn', note: '需要網路下載一次' },
  { id: 'wenkai', label: '霞鶩文楷（手寫感）', stack: `'LXGW WenKai TC', ${CJK_FALLBACK}`, google: 'LXGW+WenKai+TC:wght@400;700', note: '需要網路下載一次' },
];

export interface Swatch {
  id: string;
  label: string;
  color: string;
}

/** 白板背景（預設象牙白紙面；深色仍可選） */
export const BOARD_COLORS: Swatch[] = [
  { id: 'ivory', label: '象牙白', color: '#faf9f5' },
  { id: 'oat', label: '燕麥', color: '#f0eee6' },
  { id: 'sand', label: '沙色', color: '#e8e2d4' },
  { id: 'sage', label: '淺鼠尾草', color: '#e4e8df' },
  { id: 'mist', label: '淺灰', color: '#e9e9e6' },
  { id: 'clay', label: '深陶土', color: '#2b2522' },
  { id: 'ink', label: '暖墨', color: '#1f1e1d' },
  { id: 'navy', label: '深藍', color: '#1c2430' },
];

export const BOARD_PATTERNS = [
  { id: 'dots', label: '圓點' },
  { id: 'grid', label: '方格' },
  { id: 'lines', label: '橫線' },
  { id: 'none', label: '無' },
] as const;
export type BoardPattern = (typeof BOARD_PATTERNS)[number]['id'];

/** 便利貼顏色：大地色系，深色白字、淺色自動換深字 */
export const NOTE_COLORS: Swatch[] = [
  { id: 'clay', label: '陶土', color: '#c96442' },
  { id: 'slate', label: '石板藍', color: '#4f6d8f' },
  { id: 'sage', label: '鼠尾草', color: '#5e8a5a' },
  { id: 'ochre', label: '赭黃', color: '#c08a2e' },
  { id: 'rose', label: '玫瑰', color: '#a8545f' },
  { id: 'plum', label: '梅紫', color: '#7a5c86' },
  { id: 'teal', label: '青瓷', color: '#3f7a7a' },
  { id: 'olive', label: '橄欖', color: '#77753f' },
  { id: 'stone', label: '石墨', color: '#5e5d59' },
  { id: 'paper', label: '白', color: '#f0eee6' },
];

export interface Look {
  font: string;
  /** 字級倍率 */
  scale: number;
  boardColor: string;
  boardPattern: BoardPattern;
  /** 新便利貼的顏色；'rainbow' = 輪流使用調色盤 */
  noteColor: string;
  /** 便利貼微微傾斜，像真的貼在白板上 */
  tilt: boolean;
  /** 設定格式版本 */
  v?: number;
}

export const DEFAULT_LOOK: Look = {
  font: 'system',
  scale: 1,
  boardColor: '#faf9f5',
  boardPattern: 'dots',
  noteColor: 'rainbow',
  tilt: false,
};

// v3：改成 Claude 風格（象牙白白板、大地色便利貼），舊的白板與便利貼設定不沿用（字型、字級保留）
const KEY = 'rc.look';
const OLD_KEYS = ['boardColor', 'noteColor', 'tilt'];
let current: Look = load();
const listeners = new Set<() => void>();

function load(): Look {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    if (saved.v !== 3) for (const k of OLD_KEYS) delete saved[k];
    return { ...DEFAULT_LOOK, ...saved, v: 3 };
  } catch {
    return DEFAULT_LOOK;
  }
}

export const getLook = () => current;

export function setLook(patch: Partial<Look>) {
  current = { ...current, ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(current));
  } catch {
    /* ignore */
  }
  applyLook();
  listeners.forEach((l) => l());
}

export function useLook(): Look {
  return useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => current,
  );
}

/** 相對亮度（WCAG），用來決定深色背景上的文字顏色 */
export function luminance(hex: string): number {
  const m = hex.replace('#', '').match(/^([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
  if (!m) return 1;
  const [r, g, b] = m.slice(1).map((h) => {
    const c = parseInt(h, 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export const isDark = (hex: string) => luminance(hex) < 0.18;

/** 依 id 決定新便利貼顏色（彩虹模式輪流） */
let rainbow = 0;
export function nextNoteColor(): string {
  const c = current.noteColor;
  if (c !== 'rainbow') return c;
  // 白色不放進輪流
  return NOTE_COLORS[rainbow++ % (NOTE_COLORS.length - 1)].color;
}

const loadedFonts = new Set<string>();
function ensureGoogleFont(font: FontDef) {
  if (!font.google || loadedFonts.has(font.id) || typeof document === 'undefined') return;
  loadedFonts.add(font.id);
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = `https://fonts.googleapis.com/css2?family=${font.google}&display=swap`;
  document.head.appendChild(link);
}

export function applyLook() {
  if (typeof document === 'undefined') return;
  const font = FONTS.find((f) => f.id === current.font) ?? FONTS[0];
  ensureGoogleFont(font);
  const root = document.documentElement.style;
  root.setProperty('--font', font.stack);
  root.setProperty('--fs', String(current.scale));
  root.setProperty('--board', current.boardColor);
  const dark = isDark(current.boardColor);
  root.setProperty('--board-ink', dark ? 'rgba(255,255,255,.14)' : 'rgba(31,30,29,.14)');
  root.setProperty('--board-hint', dark ? 'rgba(255,255,255,.72)' : '#5e5d59');
  document.documentElement.dataset.board = dark ? 'dark' : 'light';
}
