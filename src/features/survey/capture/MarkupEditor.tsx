import { useEffect, useLayoutEffect, useReducer, useRef, useState, type PointerEvent } from 'react';
import {
  Check,
  GripVertical,
  Circle,
  Minus,
  MoveUpRight,
  Palette as PaletteIcon,
  Redo2,
  Ruler,
  Square,
  Triangle,
  Trash2,
  Type,
  Undo2,
  X,
  type LucideIcon,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Callout } from '@/components/ui/Callout';
import { Input } from '@/components/ui/Input';
import type { MarkupBlockType, MarkupColor, MarkupObject, MarkupObjectColor } from '@/types/surveyor';
import { fitSize, readPalette, type LoadedImage } from './imageUtils';
import {
  COLOR_LABEL,
  MARKUP_COLORS,
  MIN_DRAG,
  MARKUP_BLOCKS,
  TEXT_MAX_FRACTION,
  clamp01,
  commitHistory,
  dragLength,
  drawObject,
  drawObjects,
  emptyHistory,
  newObjectId,
  redoHistory,
  undoHistory,
  type DrawTool,
  type MarkupHistory,
  type Palette,
} from './markup';
import styles from './MarkupEditor.module.scss';

type Tool = DrawTool | 'dimension' | 'text';
type HistoryAction =
  | { type: 'commit'; objects: MarkupObject[] }
  | { type: 'undo' }
  | { type: 'redo' };

function historyReducer(state: MarkupHistory, action: HistoryAction): MarkupHistory {
  switch (action.type) {
    case 'commit':
      return commitHistory(state, action.objects);
    case 'undo':
      return undoHistory(state);
    case 'redo':
      return redoHistory(state);
  }
}

const TOOLS: { tool: Tool; label: string; icon: LucideIcon }[] = [
  { tool: 'line', label: 'Line', icon: Minus },
  { tool: 'arrow', label: 'Arrow', icon: MoveUpRight },
  { tool: 'rect', label: 'Box', icon: Square },
  { tool: 'shape', label: 'Circle', icon: Circle },
  { tool: 'triangle', label: 'Triangle', icon: Triangle },
];

function BlockSymbol({ type, color }: Readonly<{ type: MarkupBlockType; color: MarkupObjectColor }>) {
  const code = MARKUP_BLOCKS.find((block) => block.type === type)?.code ?? 'BFD';

  return (
    <svg className={styles.blockSymbol} data-color={color} data-block={type} viewBox="0 0 48 48" aria-hidden="true">
      <text
        x="24"
        y="9"
        textAnchor="middle"
        fill="currentColor"
        fontSize={type === 'bfd' ? '11' : '7'}
        fontWeight="700"
      >
        {code}
      </text>
      {type === 'bfd' && (
        <>
          <rect x="8" y="12" width="32" height="31" fill="var(--markup-white)" stroke="currentColor" strokeWidth="2.8" />
          <path d="M8 27 C20 27 33 33 33 43" fill="none" stroke="currentColor" strokeWidth="2.8" />
        </>
      )}
      {type === 'sdt' && (
        <>
          <rect x="13" y="13" width="22" height="29" fill="var(--markup-white)" stroke="currentColor" strokeWidth="1.7" />
          <path d="M15 15 33 40 M33 15 15 40" fill="none" stroke="currentColor" strokeWidth="1.7" />
        </>
      )}
      {type === 'icd' && (
        <>
          <rect x="17" y="20" width="14" height="19" fill="currentColor" stroke="currentColor" />
          <path d="M21.5 21v17 M26.5 21v17" fill="none" stroke="var(--markup-white)" strokeWidth="1.3" />
        </>
      )}
      {type === 'ntd' && (
        <>
          <rect x="17" y="22" width="14" height="11" fill="var(--markup-white)" stroke="currentColor" strokeWidth="1.7" />
          <rect x="22" y="26" width="4" height="3" fill="currentColor" />
        </>
      )}
      {type === 'riser' && (
        <>
          <rect x="8" y="13" width="32" height="30" fill="var(--markup-white)" stroke="currentColor" strokeWidth="1.7" />
          <path d="m8 22 9-9 M8 32 27 13 M13 43 40 16 M23 43 40 26 M33 43 40 36" fill="none" stroke="currentColor" strokeWidth="2" />
        </>
      )}
      {type === 'conduit' && (
        <path d="M8 28h31m-7-7 7 7-7 7" fill="none" stroke="currentColor" strokeWidth="2" />
      )}
      {type === 'fire-seal' && (
        <>
          <circle cx="24" cy="29" r="8" fill="var(--markup-white)" stroke="currentColor" strokeWidth="2" />
          <circle cx="24" cy="29" r="2.2" fill="currentColor" />
        </>
      )}
      {type === 'north' && (
        <>
          <path d="m24 12-12 30 12-7 12 7z" fill="currentColor" />
          <path d="m24 20-3 13 3-2 3 2z" fill="var(--markup-white)" />
        </>
      )}
    </svg>
  );
}

const STROKE_PX = 4;
/** Width taken by the grip and the ✓/✗ buttons next to the text field. */
const TEXT_CONTROLS_PX = 110;
/** Longest edge of the on-screen canvas backing store. */
const PREVIEW_EDGE = 1600;
const MAX_PREVIEW_EDGE = 3200;

/** Editable, draggable text box shown on the image until the user confirms it. */
interface TextDraft {
  point: [number, number];
  text: string;
  color: MarkupColor;
}

interface CanvasBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface PendingLabel {
  kind: 'dimension';
  object: MarkupObject;
}

export interface MarkupResult {
  objects: MarkupObject[];
  note: string;
  palette: Palette;
}

interface MarkupEditorProps {
  image: LoadedImage;
  initialObjects?: MarkupObject[];
  initialNote?: string;
  stamp: string;
  saving: boolean;
  error?: string;
  onSave: (result: MarkupResult) => void;
  onCancel: () => void;
}

export function MarkupEditor({
  image,
  initialObjects = [],
  initialNote = '',
  stamp,
  saving,
  error,
  onSave,
  onCancel,
}: Readonly<MarkupEditorProps>) {
  const rootRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [history, dispatch] = useReducer(historyReducer, initialObjects, emptyHistory);
  const [tool, setTool] = useState<Tool>('arrow');
  const [color, setColor] = useState<MarkupColor>('red');
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [drag, setDrag] = useState<{ start: [number, number]; end: [number, number] } | null>(null);
  const [pending, setPending] = useState<PendingLabel | null>(null);
  const [labelText, setLabelText] = useState('');
  const [textDraft, setTextDraft] = useState<TextDraft | null>(null);
  const [canvasBox, setCanvasBox] = useState<CanvasBox | null>(null);
  const [previewSize, setPreviewSize] = useState<{ width: number; height: number } | null>(null);
  const [activePanel, setActivePanel] = useState<'draw' | 'blocks' | null>('draw');
  const [selectedBlock, setSelectedBlock] = useState<MarkupBlockType | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const textInputRef = useRef<HTMLTextAreaElement>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const note = initialNote; // the free-text markup note was removed from the editor; any existing value is preserved

  const canvasSize = fitSize(image.width, image.height, PREVIEW_EDGE);
  const objects = history.present;

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const measure = () => {
      const rect = canvas.getBoundingClientRect();
      const width = Math.max(canvasSize.width, Math.ceil(rect.width * window.devicePixelRatio));
      const next = fitSize(width, Math.round(width * canvasSize.height / canvasSize.width), MAX_PREVIEW_EDGE);
      setPreviewSize((current) => current?.width === next.width && current.height === next.height ? current : next);
    };
    measure();
    window.addEventListener('resize', measure);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(canvas);
    return () => {
      window.removeEventListener('resize', measure);
      observer?.disconnect();
    };
  }, [canvasSize.width, canvasSize.height]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.width = previewSize?.width ?? canvasSize.width;
    canvas.height = previewSize?.height ?? canvasSize.height;
    const ctx = canvas?.getContext('2d');
    if (!ctx) return;
    const palette = readPalette(rootRef.current);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image.element, 0, 0, canvas.width, canvas.height);
    drawObjects(ctx, objects, canvas.width, canvas.height, palette);
    if (pending) drawObject(ctx, pending.object, canvas.width, canvas.height, palette);
    if (drag && tool !== 'text') {
      drawObject(
        ctx,
        { id: 'draft', kind: tool, points: [drag.start, drag.end], style: { color, widthPx: STROKE_PX, lineStyle: 'solid' } },
        canvas.width,
        canvas.height,
        palette,
      );
    }
  }, [image, canvasSize.width, canvasSize.height, previewSize, objects, drag, pending, tool, color]);

  // The canvas can be letterboxed inside its wrapper, so the text layer tracks the canvas's real rectangle.
  useLayoutEffect(() => {
    if (!textDraft) return undefined;
    const measure = () => {
      const canvas = canvasRef.current;
      const wrap = wrapRef.current;
      if (!canvas || !wrap) return;
      const c = canvas.getBoundingClientRect();
      const w = wrap.getBoundingClientRect();
      setCanvasBox({ left: c.left - w.left, top: c.top - w.top, width: c.width, height: c.height });
    };
    measure();
    window.addEventListener('resize', measure);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    if (canvasRef.current) observer?.observe(canvasRef.current);
    return () => {
      window.removeEventListener('resize', measure);
      observer?.disconnect();
    };
  }, [textDraft !== null]); // eslint-disable-line react-hooks/exhaustive-deps

  // Leaving the Text tool keeps whatever was typed instead of silently dropping it.
  useEffect(() => {
    if (tool !== 'text' && textDraft) commitTextDraft();
  }, [tool]); // eslint-disable-line react-hooks/exhaustive-deps

  function textObject(draft: TextDraft): MarkupObject | null {
    const text = draft.text.trim();
    if (!text) return null;
    return {
      id: newObjectId(),
      kind: 'text',
      points: [draft.point],
      style: { color: draft.color, widthPx: STROKE_PX, lineStyle: 'solid' },
      text,
    };
  }

  function commitTextDraft() {
    if (!textDraft) return;
    const object = textObject(textDraft);
    setTextDraft(null);
    if (!object) return;
    dispatch({ type: 'commit', objects: [...objects, object] });
    setSelectedId(object.id);
  }

  function startTextDrag(event: PointerEvent<HTMLElement>) {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function moveTextDrag(event: PointerEvent<HTMLElement>) {
    if (!event.currentTarget.hasPointerCapture(event.pointerId) || !canvasRef.current) return;
    const rect = canvasRef.current.getBoundingClientRect();
    const point: [number, number] = [
      clamp01((event.clientX - rect.left) / rect.width),
      clamp01((event.clientY - rect.top) / rect.height),
    ];
    setTextDraft((current) => (current ? { ...current, point } : current));
  }

  function pointFromEvent(event: PointerEvent<HTMLCanvasElement>): [number, number] {
    const rect = event.currentTarget.getBoundingClientRect();
    return [clamp01((event.clientX - rect.left) / rect.width), clamp01((event.clientY - rect.top) / rect.height)];
  }

  function handlePointerDown(event: PointerEvent<HTMLCanvasElement>) {
    if (pending || saving) return;
    const point = pointFromEvent(event);
    if (activePanel === 'blocks') {
      if (!selectedBlock) return;
      const block = MARKUP_BLOCKS.find((entry) => entry.type === selectedBlock);
      if (!block) return;
      const object: MarkupObject = {
        id: newObjectId(),
        kind: 'block',
        blockType: block.type,
        points: [point],
        style: { color: block.color, widthPx: STROKE_PX, lineStyle: 'solid' },
        text: block.code,
      };
      dispatch({ type: 'commit', objects: [...objects, object] });
      setSelectedId(object.id);
      return;
    }
    if (tool === 'text') {
      // Tapping the image places the box there; tapping again while editing just moves it.
      setTextDraft((current) => ({ point, text: current?.text ?? '', color: current?.color ?? color }));
      requestAnimationFrame(() => textInputRef.current?.focus());
      return;
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    setDrag({ start: point, end: point });
  }

  function handlePointerMove(event: PointerEvent<HTMLCanvasElement>) {
    if (!drag) return;
    const end = pointFromEvent(event);
    setDrag((current) => (current ? { ...current, end } : current));
  }

  function handlePointerUp(event: PointerEvent<HTMLCanvasElement>) {
    if (!drag || tool === 'text') return;
    const end = pointFromEvent(event);
    const finished = drag;
    setDrag(null);
    if (dragLength(finished.start, end) < MIN_DRAG) return;
    const object: MarkupObject = {
      id: newObjectId(),
      kind: tool,
      points: [finished.start, end],
      style: { color, widthPx: STROKE_PX, lineStyle: 'solid' },
    };
    if (tool === 'dimension') {
      setPending({ kind: 'dimension', object });
      setLabelText('');
      return;
    }
    dispatch({ type: 'commit', objects: [...objects, object] });
    setSelectedId(object.id);
  }

  function commitPending(withLabel: boolean) {
    if (!pending) return;
    const text = labelText.trim();
    setPending(null);
    setLabelText('');
    const object = { ...pending.object, text: withLabel && text ? text : undefined };
    dispatch({ type: 'commit', objects: [...objects, object] });
    setSelectedId(object.id);
  }

  function deleteSelected() {
    if (objects.length === 0) return;
    const targetId = objects.some((entry) => entry.id === selectedId) ? selectedId : objects.at(-1)?.id;
    dispatch({ type: 'commit', objects: objects.filter((entry) => entry.id !== targetId) });
    setSelectedId(null);
  }

  return (
    <div
      ref={rootRef}
      className={styles.root}
      style={{ ['--markup-ratio' as string]: `${canvasSize.width} / ${canvasSize.height}` }}
    >
      <Callout tone="info">Original photo is always kept</Callout>

      <div ref={wrapRef} className={styles.canvasWrap}>
        <canvas
          ref={canvasRef}
          className={styles.canvas}
          role="img"
          aria-label="Photo markup canvas. Draw with the selected tool."
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={() => setDrag(null)}
        />
        <span className={styles.previewTag}>MARKUP PREVIEW · ORIGINAL PRESERVED</span>
        <span className={styles.stamp}>{stamp}</span>
        {textDraft && canvasBox && (
          <div
            className={styles.textLayer}
            style={{ left: canvasBox.left, top: canvasBox.top, width: canvasBox.width, height: canvasBox.height }}
          >
            <div
              className={styles.textBox}
              data-color={textDraft.color}
              style={{
                left: `${textDraft.point[0] * 100}%`,
                top: `${textDraft.point[1] * 100}%`,
                // Same proportion the exported canvas label uses (15px at 800px wide), kept legible on phones.
                fontSize: `max(13px, ${(15 * canvasBox.width) / 800}px)`,
              }}
            >
              <span
                className={styles.textGrip}
                role="button"
                aria-label="Drag to move text"
                onPointerDown={startTextDrag}
                onPointerMove={moveTextDrag}
              >
                <GripVertical size={16} aria-hidden="true" />
              </span>
              <div
                className={styles.textField}
                data-value={`${textDraft.text || 'Type text'} `}
                style={{
                  maxWidth: Math.max(
                    80,
                    Math.min(canvasBox.width * TEXT_MAX_FRACTION, canvasBox.width * (1 - textDraft.point[0]) - TEXT_CONTROLS_PX),
                  ),
                }}
              >
                <textarea
                  ref={textInputRef}
                  className={styles.textInput}
                  value={textDraft.text}
                  placeholder="Type text"
                  aria-label="Text label"
                  rows={1}
                  autoFocus
                  onChange={(event) => setTextDraft({ ...textDraft, text: event.target.value })}
                  onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey) {
                    event.preventDefault();
                    commitTextDraft();
                  } else if (event.key === 'Escape') {
                    setTextDraft(null);
                  }
                }}
                />
              </div>
              <button type="button" className={styles.textAction} aria-label="Place text" onClick={commitTextDraft}>
                <Check size={16} aria-hidden="true" />
              </button>
              <button type="button" className={styles.textAction} aria-label="Discard text" onClick={() => setTextDraft(null)}>
                <X size={16} aria-hidden="true" />
              </button>
            </div>
          </div>
        )}
      </div>

      <div className={styles.toolbar} role="toolbar" aria-label="Markup tools">
        <button
          type="button"
          className={[styles.tool, activePanel === 'draw' ? styles.toolActive : ''].filter(Boolean).join(' ')}
          aria-pressed={activePanel === 'draw'}
          onClick={() => {
            setActivePanel('draw');
            setSelectedBlock(null);
            setTool((current) => (TOOLS.some(({ tool: value }) => value === current) ? current : 'arrow'));
          }}
        >
          <Square size={20} aria-hidden="true" />
          <span>Draw</span>
        </button>
        <button
          type="button"
          className={[styles.tool, tool === 'dimension' ? styles.toolActive : ''].filter(Boolean).join(' ')}
          aria-pressed={tool === 'dimension'}
          onClick={() => {
            setActivePanel(null);
            setSelectedBlock(null);
            setTool('dimension');
          }}
        >
          <Ruler size={20} aria-hidden="true" />
          <span>Dimension</span>
        </button>
        <button
          type="button"
          className={[styles.tool, paletteOpen ? styles.toolActive : ''].filter(Boolean).join(' ')}
          aria-pressed={paletteOpen}
          aria-expanded={paletteOpen}
          onClick={() => {
            setActivePanel(null);
            setSelectedBlock(null);
            setPaletteOpen((open) => !open);
          }}
        >
          <PaletteIcon size={20} aria-hidden="true" />
          <span>Color</span>
        </button>
        <button
          type="button"
          className={[styles.tool, tool === 'text' ? styles.toolActive : ''].filter(Boolean).join(' ')}
          aria-pressed={tool === 'text'}
          onClick={() => {
            setActivePanel(null);
            setSelectedBlock(null);
            setTool('text');
          }}
        >
          <Type size={20} aria-hidden="true" />
          <span>Text</span>
        </button>
        <button
          type="button"
          className={[styles.tool, activePanel === 'blocks' ? styles.toolActive : ''].filter(Boolean).join(' ')}
          aria-pressed={activePanel === 'blocks'}
          onClick={() => setActivePanel('blocks')}
        >
          <Square size={20} aria-hidden="true" />
          <span>Blocks</span>
        </button>
      </div>

      {activePanel === 'draw' && (
        <div className={styles.subtools} role="toolbar" aria-label="Draw shapes">
          {TOOLS.map(({ tool: value, label, icon: Icon }) => (
            <button
              key={value}
              type="button"
              className={[styles.tool, tool === value ? styles.toolActive : ''].filter(Boolean).join(' ')}
              aria-pressed={tool === value}
              onClick={() => setTool(value)}
            >
              <Icon size={20} aria-hidden="true" />
              <span>{label}</span>
            </button>
          ))}
        </div>
      )}

      {activePanel === 'blocks' && (
        <div className={styles.blockPanel} role="group" aria-label="Equipment blocks">
          <p className={styles.panelHelp}>
            {selectedBlock ? 'Tap the photo to place the selected block.' : 'Choose a block, then tap the photo to place it.'}
          </p>
          <div className={styles.blockOptions}>
            {MARKUP_BLOCKS.map(({ type: value, label, color: blockColor }) => (
              <button
                key={value}
                type="button"
                className={[styles.blockOption, selectedBlock === value ? styles.blockOptionActive : ''].filter(Boolean).join(' ')}
                aria-pressed={selectedBlock === value}
                onClick={() => setSelectedBlock(value)}
              >
                <BlockSymbol type={value} color={blockColor} />
                {label}
              </button>
            ))}
          </div>
        </div>
      )}

      {paletteOpen && (
        <div className={styles.palette} role="radiogroup" aria-label="Markup colour">
          {MARKUP_COLORS.map((value) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={color === value}
              aria-label={COLOR_LABEL[value]}
              data-color={value}
              className={[styles.swatch, color === value ? styles.swatchActive : ''].filter(Boolean).join(' ')}
              onClick={() => {
                setColor(value);
                setPaletteOpen(false);
              }}
            />
          ))}
        </div>
      )}

      {pending && (
        <form
          className={styles.labelForm}
          onSubmit={(event) => {
            event.preventDefault();
            commitPending(true);
          }}
        >
          <Input
            label="Dimension label (optional)"
            value={labelText}
            onChange={(event) => setLabelText(event.target.value)}
            autoFocus
          />
          <Button type="submit" variant="secondary">
            Add
          </Button>
          <Button type="button" variant="ghost" onClick={() => commitPending(false)}>
            Skip label
          </Button>
        </form>
      )}

      <div className={styles.statusRow}>
        <span className={styles.status}>
          <span className={styles.statusDot} data-color={color} aria-hidden="true" />
          {COLOR_LABEL[color]} · {STROKE_PX} px
        </span>
        <div className={styles.history}>
          <button type="button" className={styles.iconButton} onClick={() => dispatch({ type: 'undo' })} disabled={history.past.length === 0} aria-label="Undo">
            <Undo2 size={20} aria-hidden="true" />
          </button>
          <button type="button" className={styles.iconButton} onClick={() => dispatch({ type: 'redo' })} disabled={history.future.length === 0} aria-label="Redo">
            <Redo2 size={20} aria-hidden="true" />
          </button>
          <button type="button" className={styles.iconButton} onClick={deleteSelected} disabled={objects.length === 0} aria-label="Delete selected markup">
            <Trash2 size={20} aria-hidden="true" />
          </button>
        </div>
      </div>

      <p className={styles.help}>
        Original and marked-up versions will remain separate evidence files. Draft has not been added to the survey.
      </p>
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}

      <footer className={styles.footer}>
        <Button type="button" disabled={saving} onClick={() => {
          // A text box still being positioned is included rather than lost.
          const draftObject = textDraft ? textObject(textDraft) : null;
          onSave({ objects: draftObject ? [...objects, draftObject] : objects, note, palette: readPalette(rootRef.current) });
        }}>
          {saving ? 'Saving…' : 'Save markup & Use Photo'}
        </Button>
        <Button type="button" variant="outline" disabled={saving} onClick={onCancel}>
          Cancel markup
        </Button>
      </footer>
    </div>
  );
}
