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

export const MARKUP_COLORS: MarkupColor[] = ['red', 'yellow', 'green', 'blue', 'white', 'purple'];
export const MARKUP_PALETTE_COLORS: (MarkupObjectColor | 'bfd')[] = [...MARKUP_COLORS, 'cyan', 'orange', 'navy', 'bfd'];

export const COLOR_LABEL: Record<MarkupColor, string> = {
  red: 'Red',
  yellow: 'Yellow',
  green: 'Green',
  blue: 'Blue',
  white: 'White',
  purple: 'Purple',
};

/** Fallback hex values; the editor overrides them from CSS custom properties (design tokens). */
export const FALLBACK_PALETTE: Palette = {
  red: '#ff767f',
  yellow: '#efc16b',
  green: '#57d69a',
  blue: '#7ab8ff',
  white: '#ffffff',
  purple: '#8a7fff',
  cyan: '#00bfd0',
  orange: '#ff6a1a',
  navy: '#172d4a',
  bfd: '#1769f5',
};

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
  type: MarkupBlockType,
  cx: number,
  cy: number,
  scale: number,
  color: string,
  white: string,
  code: string,
  dimensions?: readonly [number, number],
) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(scale, scale);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineCap = 'square';
  ctx.lineJoin = 'miter';
  ctx.setLineDash([]);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';

  if (dimensions) {
    // All equipment dimensions use the same visual scale; photos are not physically calibrated.
    const width = dimensions[0] * 80 / 450;
    const height = dimensions[1] * 80 / 450;
    const left = -width / 2;
    const top = -height / 2;
    const bottom = height / 2;

    ctx.font = '700 24px Inter, system-ui, sans-serif';
    ctx.strokeStyle = white;
    ctx.lineWidth = 4;
    ctx.lineJoin = 'round';
    ctx.strokeText(code, 0, top - 5);
    ctx.strokeStyle = color;
    ctx.lineJoin = 'miter';
    ctx.fillText(code, 0, top - 5);

    ctx.lineWidth = type === 'bfd' ? 5 : 3;
    ctx.fillStyle = type === 'icd' ? color : white;
    ctx.fillRect(left, top, width, height);
    ctx.strokeRect(left, top, width, height);
    ctx.beginPath();
    switch (type) {
      case 'bfd':
        ctx.moveTo(left, top + height * 0.5);
        ctx.bezierCurveTo(left + width * 0.4, top + height * 0.5, left + width * 0.78, top + height * 0.7, left + width * 0.78, bottom);
        ctx.stroke();
        break;
      case 'sdt':
        ctx.moveTo(left, top);
        ctx.lineTo(-left, bottom);
        ctx.moveTo(-left, top);
        ctx.lineTo(left, bottom);
        ctx.stroke();
        break;
      case 'icd':
        ctx.strokeStyle = white;
        ctx.moveTo(left + width / 3, top);
        ctx.lineTo(left + width / 3, bottom);
        ctx.moveTo(left + width * 2 / 3, top);
        ctx.lineTo(left + width * 2 / 3, bottom);
        ctx.stroke();
        break;
      case 'ntd':
        ctx.fillStyle = color;
        ctx.fillRect(-width * 0.14, -height * 0.14, width * 0.28, height * 0.28);
        break;
      case 'riser':
        ctx.save();
        ctx.rect(left, top, width, height);
        ctx.clip();
        ctx.beginPath();
        for (let offset = -height; offset <= width; offset += 14) {
          ctx.moveTo(left + offset, bottom);
          ctx.lineTo(left + offset + height, top);
        }
        ctx.stroke();
        ctx.restore();
        break;
    }
    ctx.restore();
    return;
  }

  ctx.translate(-24, -24);
  ctx.lineWidth = 1.6;
  ctx.font = '700 9px Inter, system-ui, sans-serif';
  ctx.fillText(code, 24, 9);
  switch (type) {
    case 'conduit':
      ctx.beginPath();
      ctx.moveTo(8, 28);
      ctx.lineTo(39, 28);
      ctx.moveTo(32, 21);
      ctx.lineTo(39, 28);
      ctx.lineTo(32, 35);
      ctx.stroke();
      break;
    case 'fire-seal':
      ctx.fillStyle = white;
      ctx.beginPath();
      ctx.arc(24, 29, 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(24, 29, 2.2, 0, Math.PI * 2);
      ctx.fill();
      break;
    case 'north':
      ctx.beginPath();
      ctx.moveTo(24, 12);
      ctx.lineTo(12, 42);
      ctx.lineTo(24, 35);
      ctx.lineTo(36, 42);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = white;
      ctx.beginPath();
      ctx.moveTo(24, 20);
      ctx.lineTo(21, 33);
      ctx.lineTo(24, 31);
      ctx.lineTo(27, 33);
      ctx.closePath();
      ctx.fill();
      break;
  }
  ctx.restore();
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
    const code = block?.dimensions ? block.code : object.text ?? block?.code ?? 'BFD';
    drawBlockSymbol(ctx, object.blockType ?? 'bfd', x1, y1, scale, blockColor, palette.white, code, block?.dimensions);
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
