// Pure markup engine: vector objects (normalised 0–1 coordinates) -> canvas drawing. No React, no DOM state,
// so it is unit-testable and the same code renders the live preview and the exported marked-up copy.

import type {
  LineStyle,
  MarkupBlockType,
  MarkupColor,
  MarkupKind,
  MarkupObject,
  MarkupObjectColor,
} from '@/types/surveyor';

/** Editor swatches, in the Figma order (two rows of five). */
export const MARKUP_COLORS: MarkupColor[] = ['black', 'white', 'red', 'orange', 'yellow', 'green', 'cyan', 'blue', 'purple', 'pink'];
export const MARKUP_PALETTE_COLORS: (MarkupObjectColor | 'bfd')[] = [...MARKUP_COLORS, 'navy', 'bfd'];

export const COLOR_LABEL: Record<MarkupColor, string> = {
  black: 'Black',
  white: 'White',
  red: 'Red',
  orange: 'Orange',
  yellow: 'Yellow',
  green: 'Green',
  cyan: 'Cyan',
  blue: 'Blue',
  purple: 'Purple',
  pink: 'Pink',
};

/**
 * Fallback hex values; the editor overrides them from its CSS custom properties. Markup is burned into evidence
 * photos, so these colours are the same in the light and dark themes.
 */
export const FALLBACK_PALETTE: Palette = {
  black: '#050709',
  white: '#ffffff',
  red: '#ff6678',
  orange: '#ff922d',
  yellow: '#ffd349',
  green: '#22c56b',
  cyan: '#36bee7',
  blue: '#4386e9',
  purple: '#8d60f3',
  pink: '#e84996',
  navy: '#172d4a',
  bfd: '#1769f5',
};

/** Stroke widths offered by the editor's Size group (authored at the 800px base width). */
export const STROKE_SIZES = [2, 4, 6] as const;
export type StrokeSize = (typeof STROKE_SIZES)[number];

export type Palette = Record<MarkupObjectColor | 'bfd', string>;

/** Strokes are authored against this canvas width and scaled for other sizes. */
const BASE_WIDTH = 800;

const DASH: Record<LineStyle, number[]> = {
  solid: [],
  dashed: [10, 6],
  dotted: [2, 6],
  dashDot: [12, 5, 2, 5],
  phantom: [18, 4, 3, 4, 3, 4],
};

export type DrawTool = Extract<MarkupKind, 'line' | 'arrow' | 'rect' | 'shape' | 'triangle'>;
export const DRAW_TOOLS: DrawTool[] = ['line', 'arrow', 'rect', 'shape', 'triangle'];

export const MARKUP_BLOCKS: {
  type: MarkupBlockType;
  label: string;
  code: string;
  color: MarkupObjectColor;
  dimensions?: readonly [number, number];
}[] = [
  { type: 'bfd', label: 'BFD 450X600', code: 'BFD', color: 'blue', dimensions: [450, 600] },
  { type: 'sdt', label: 'SDT 300X300', code: 'SDT', color: 'purple', dimensions: [300, 300] },
  { type: 'icd', label: 'ICD 200X150', code: 'ICD', color: 'cyan', dimensions: [200, 150] },
  { type: 'ntd', label: 'NTD 180X120', code: 'NTD', color: 'green', dimensions: [180, 120] },
  { type: 'riser', label: 'Riser 600X450', code: 'RISER', color: 'orange', dimensions: [600, 450] },
  { type: 'conduit', label: 'Conduit run', code: 'CND', color: 'orange' },
  { type: 'fire-seal', label: 'Fire seal', code: 'FS', color: 'red' },
  { type: 'north', label: 'N', code: 'N', color: 'navy' },
];

/** Drags shorter than this (normalised) are treated as taps and ignored. */
export const MIN_DRAG = 0.01;

export function newObjectId(): string {
  return crypto.randomUUID();
}

export function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

export function dragLength(a: [number, number], b: [number, number]): number {
  return Math.hypot(b[0] - a[0], b[1] - a[1]);
}

function strokeLine(ctx: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number) {
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
}

/** Wraps on explicit newlines and spaces; a single word wider than the box is broken by character. */
function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const out: string[] = [];
  for (const paragraph of text.split('\n')) {
    let line = '';
    for (const word of paragraph.split(' ')) {
      const candidate = line ? `${line} ${word}` : word;
      if (ctx.measureText(candidate).width <= maxWidth) {
        line = candidate;
        continue;
      }
      if (line) out.push(line);
      line = '';
      for (const char of word) {
        if (line && ctx.measureText(line + char).width > maxWidth) {
          out.push(line);
          line = '';
        }
        line += char;
      }
    }
    out.push(line);
  }
  return out;
}

/** Fraction of the image width a text label may occupy before wrapping (shared with the on-screen editor). */
export const TEXT_MAX_FRACTION = 0.5;

function drawLabel(
  ctx: CanvasRenderingContext2D,
  text: string,
  cx: number,
  cy: number,
  color: string,
  scale: number,
  anchor: 'center' | 'start',
  maxWidth?: number,
) {
  const fontSize = 15 * scale;
  ctx.save();
  ctx.setLineDash([]);
  ctx.font = `700 ${fontSize}px Inter, system-ui, sans-serif`;
  ctx.textBaseline = 'middle';
  const padX = 10 * scale;
  const padY = 7 * scale;
  const lines = maxWidth ? wrapText(ctx, text, maxWidth - padX * 2) : [text];
  const lineHeight = fontSize * 1.25;
  const width = Math.max(...lines.map((line) => ctx.measureText(line).width)) + padX * 2;
  const height = lineHeight * lines.length - (lineHeight - fontSize) + padY * 2;
  const x = anchor === 'center' ? cx - width / 2 : cx;
  const y = cy - height / 2;
  ctx.fillStyle = 'rgba(26, 26, 36, 0.82)';
  ctx.strokeStyle = color;
  ctx.lineWidth = 2 * scale;
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, 6 * scale);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = color;
  const firstLineY = cy - height / 2 + padY + fontSize / 2;
  lines.forEach((line, index) => ctx.fillText(line, x + padX, firstLineY + index * lineHeight));
  ctx.restore();
}

function drawBlockSymbol(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  scale: number,
  color: string,
  code: string,
) {
  drawLabel(ctx, code, cx, cy, color, scale, 'center');
}

export function drawObject(
  ctx: CanvasRenderingContext2D,
  object: MarkupObject,
  width: number,
  height: number,
  palette: Palette,
): void {
  const scale = width / BASE_WIDTH;
  const color = palette[object.style.color];
  const pts = object.points.map(([x, y]) => [x * width, y * height] as const);
  if (pts.length === 0) return;
  const [x1, y1] = pts[0];

  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = object.style.widthPx * scale;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.setLineDash(DASH[object.style.lineStyle].map((segment) => segment * scale));

  if (object.kind === 'text' || object.kind === 'callout') {
    drawLabel(ctx, object.text ?? '', x1, y1, color, scale, 'start', Math.max(60 * scale, Math.min(width * TEXT_MAX_FRACTION, width - x1)));
    ctx.restore();
    return;
  }

  if (object.kind === 'block') {
    const block = MARKUP_BLOCKS.find((entry) => entry.type === object.blockType);
    const blockColor = object.blockType === 'bfd' ? palette.bfd : color;
    const code = object.text ?? block?.code ?? 'BFD';
    drawBlockSymbol(ctx, x1, y1, scale, blockColor, code);
    ctx.restore();
    return;
  }

  if (pts.length < 2) {
    ctx.restore();
    return;
  }
  const [x2, y2] = pts[1];

  switch (object.kind) {
    case 'line':
      strokeLine(ctx, x1, y1, x2, y2);
      break;
    case 'arrow': {
      strokeLine(ctx, x1, y1, x2, y2);
      const angle = Math.atan2(y2 - y1, x2 - x1);
      const head = 16 * scale;
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(x2, y2);
      ctx.lineTo(x2 - head * Math.cos(angle - Math.PI / 6), y2 - head * Math.sin(angle - Math.PI / 6));
      ctx.moveTo(x2, y2);
      ctx.lineTo(x2 - head * Math.cos(angle + Math.PI / 6), y2 - head * Math.sin(angle + Math.PI / 6));
      ctx.stroke();
      break;
    }
    case 'rect':
      ctx.strokeRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));
      break;
    case 'shape':
      ctx.beginPath();
      ctx.ellipse((x1 + x2) / 2, (y1 + y2) / 2, Math.abs(x2 - x1) / 2, Math.abs(y2 - y1) / 2, 0, 0, Math.PI * 2);
      ctx.stroke();
      break;
    case 'triangle':
      ctx.beginPath();
      ctx.moveTo((x1 + x2) / 2, Math.min(y1, y2));
      ctx.lineTo(Math.max(x1, x2), Math.max(y1, y2));
      ctx.lineTo(Math.min(x1, x2), Math.max(y1, y2));
      ctx.closePath();
      ctx.stroke();
      break;
    case 'dimension': {
      strokeLine(ctx, x1, y1, x2, y2);
      const angle = Math.atan2(y2 - y1, x2 - x1) + Math.PI / 2;
      const tick = 10 * scale;
      ctx.setLineDash([]);
      for (const [x, y] of [[x1, y1], [x2, y2]]) {
        strokeLine(ctx, x - tick * Math.cos(angle), y - tick * Math.sin(angle), x + tick * Math.cos(angle), y + tick * Math.sin(angle));
      }
      if (object.text) {
        drawLabel(ctx, object.text, (x1 + x2) / 2, (y1 + y2) / 2 + 28 * scale, color, scale, 'center');
      }
      break;
    }
    default:
      break;
  }
  ctx.restore();
}

export function drawObjects(
  ctx: CanvasRenderingContext2D,
  objects: MarkupObject[],
  width: number,
  height: number,
  palette: Palette,
): void {
  for (const object of objects) drawObject(ctx, object, width, height, palette);
}

// --- undo / redo --------------------------------------------------------------------------------

export interface MarkupHistory {
  past: MarkupObject[][];
  present: MarkupObject[];
  future: MarkupObject[][];
}

export const emptyHistory = (initial: MarkupObject[] = []): MarkupHistory => ({
  past: [],
  present: initial,
  future: [],
});

export function commitHistory(history: MarkupHistory, next: MarkupObject[]): MarkupHistory {
  return { past: [...history.past, history.present], present: next, future: [] };
}

export function undoHistory(history: MarkupHistory): MarkupHistory {
  if (history.past.length === 0) return history;
  const previous = history.past[history.past.length - 1];
  return { past: history.past.slice(0, -1), present: previous, future: [history.present, ...history.future] };
}

export function redoHistory(history: MarkupHistory): MarkupHistory {
  if (history.future.length === 0) return history;
  const [next, ...rest] = history.future;
  return { past: [...history.past, history.present], present: next, future: rest };
}
