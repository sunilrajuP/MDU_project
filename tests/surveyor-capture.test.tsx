import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { Provider } from 'react-redux';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { store } from '@/store';
import { getDb } from '@/data/db/getDb';
import { mediaRepo } from '@/data/repos/mediaRepo';
import { EvidenceCapture } from '@/features/survey/capture/EvidenceCapture';
import { CaptureFlow } from '@/features/survey/capture/CaptureFlow';
import { CameraStep } from '@/features/survey/capture/CameraStep';
import { PhotoEditorPage } from '@/features/survey/capture/PhotoEditorPage';
import { PATHS } from '@/app/paths';
import { MarkupEditor } from '@/features/survey/capture/MarkupEditor';
import {
  commitHistory,
  dragLength,
  drawObject,
  emptyHistory,
  FALLBACK_PALETTE,
  redoHistory,
  undoHistory,
} from '@/features/survey/capture/markup';
import { handleMockRequest } from '@/mocks/surveyor/handlers';
import { resetMockDb } from '@/mocks/surveyor/db';
import type { MarkupBlockType, MarkupObject, MediaAttachment, MediaContext } from '@/types/surveyor';

vi.mock('@/features/survey/capture/imageUtils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/features/survey/capture/imageUtils')>();
  return {
    ...actual,
    loadImage: vi.fn(async () => ({
      element: document.createElement('img'),
      width: 1200,
      height: 800,
      dispose: vi.fn(),
    })),
    renderMarkedBlob: vi.fn(async () => new Blob(['marked'], { type: 'image/jpeg' })),
  };
});

const context: MediaContext = { sectionKey: 'external', itemCode: 'ext.letterbox', tag: 'External · ext.letterbox' };

const arrow = (id: string): MarkupObject => ({
  id,
  kind: 'arrow',
  points: [[0.1, 0.1], [0.5, 0.5]],
  style: { color: 'red', widthPx: 4, lineStyle: 'solid' },
});

describe('markup history', () => {
  it('commits, undoes and redoes, clearing redo on a new commit', () => {
    let history = emptyHistory();
    history = commitHistory(history, [arrow('a')]);
    history = commitHistory(history, [arrow('a'), arrow('b')]);
    expect(history.present).toHaveLength(2);

    history = undoHistory(history);
    expect(history.present.map((o) => o.id)).toEqual(['a']);
    history = redoHistory(history);
    expect(history.present).toHaveLength(2);

    history = undoHistory(history);
    history = commitHistory(history, [arrow('c')]);
    expect(history.future).toHaveLength(0);
    expect(undoHistory(emptyHistory())).toEqual(emptyHistory());
  });

  it('measures drags in normalised space', () => {
    expect(dragLength([0, 0], [0.3, 0.4])).toBeCloseTo(0.5);
  });
});

describe('MarkupEditor tools', () => {
  it('draws dimensioned equipment blocks to the same proportional scale', () => {
    function renderedSize(blockType: MarkupBlockType, canvasWidth: number): [number, number] {
      let scaleX = 1;
      let scaleY = 1;
      let size: [number, number] = [0, 0];
      const ctx = new Proxy({} as CanvasRenderingContext2D, {
        get(target, key) {
          if (key === 'scale') return (x: number, y: number) => { scaleX *= x; scaleY *= y; };
          if (key === 'strokeRect') return (_x: number, _y: number, width: number, height: number) => {
            size = [width * scaleX, height * scaleY];
          };
          return Reflect.get(target, key) ?? vi.fn();
        },
      });
      drawObject(ctx, {
        id: blockType,
        kind: 'block',
        blockType,
        points: [[0.5, 0.5]],
        style: { color: 'blue', widthPx: 4, lineStyle: 'solid' },
      }, canvasWidth, canvasWidth, FALLBACK_PALETTE);
      return size;
    }

    const bfd = renderedSize('bfd', 800);
    for (const [type, width, height] of [
      ['bfd', 450, 600],
      ['riser', 600, 450],
      ['sdt', 300, 300],
      ['icd', 200, 150],
      ['ntd', 180, 120],
    ] as const) {
      const size = renderedSize(type, 800);
      expect(size[0] / bfd[0]).toBeCloseTo(width / 450);
      expect(size[1] / bfd[0]).toBeCloseTo(height / 450);
      const doubled = renderedSize(type, 1600);
      expect(doubled[0]).toBeCloseTo(size[0] * 2);
      expect(doubled[1]).toBeCloseTo(size[1] * 2);
    }
  });

  it('exports a readable BFD from a small photo without upscaling unmarked photos', async () => {
    const canvasContext = new Proxy({} as CanvasRenderingContext2D, {
      get(target, key) {
        if (key === 'measureText') return () => ({ width: 20 });
        return Reflect.get(target, key) ?? vi.fn();
      },
    });
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(canvasContext);
    const dimensions: number[][] = [];
    const toBlob = vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (callback) {
      dimensions.push([this.width, this.height]);
      callback(new Blob(['marked'], { type: 'image/jpeg' }));
    });
    try {
      const { renderMarkedBlob } = await vi.importActual<typeof import('@/features/survey/capture/imageUtils')>(
        '@/features/survey/capture/imageUtils',
      );
      const { FALLBACK_PALETTE } = await import('@/features/survey/capture/markup');
      const image = { element: document.createElement('img'), width: 200, height: 100, dispose: vi.fn() };
      const bfd: MarkupObject = {
        id: 'bfd',
        kind: 'block',
        blockType: 'bfd',
        points: [[0.5, 0.5]],
        style: { color: 'blue', widthPx: 4, lineStyle: 'solid' },
        text: 'BFD',
      };
      await renderMarkedBlob(image, [bfd], FALLBACK_PALETTE, { stamp: 'Test' });
      await renderMarkedBlob(image, [], FALLBACK_PALETTE, { stamp: 'Test' });
      expect(dimensions).toEqual([[800, 400], [200, 100]]);
      expect(image.width).toBe(200);
      expect(image.height).toBe(100);
    } finally {
      getContext.mockRestore();
      toBlob.mockRestore();
    }
  });

  it('renders the preview at device resolution even when the photo is small', () => {
    const bounds = vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect')
      .mockReturnValue(new DOMRect(0, 0, 400, 400));
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    vi.stubGlobal('devicePixelRatio', 2);
    try {
      render(
        <MarkupEditor
          image={{ element: document.createElement('img'), width: 100, height: 100, dispose: vi.fn() }}
          stamp="Test photo"
          saving={false}
          onSave={vi.fn()}
          onCancel={vi.fn()}
        />,
      );
      const canvas = screen.getByRole('img', { name: /Photo markup canvas/ }) as HTMLCanvasElement;
      expect(canvas.width).toBe(800);
      expect(canvas.height).toBe(800);

      bounds.mockReturnValue(new DOMRect(0, 0, 500, 500));
      fireEvent(window, new Event('resize'));
      expect(canvas.width).toBe(1000);
      expect(canvas.height).toBe(1000);
    } finally {
      bounds.mockRestore();
      getContext.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it('draws the chosen shape with the chosen size and colour', () => {
    const onSave = vi.fn();
    render(
      <MarkupEditor
        image={{ element: document.createElement('img'), width: 100, height: 100, dispose: vi.fn() }}
        stamp="Test photo"
        saving={false}
        onSave={onSave}
        onCancel={vi.fn()}
      />,
    );
    const toolbar = within(screen.getByRole('toolbar', { name: 'Markup tools' }));
    expect(screen.getByText('Red · 4 px')).toBeTruthy();
    fireEvent.click(toolbar.getByRole('button', { name: 'Box' }));
    fireEvent.click(toolbar.getByRole('button', { name: '6 px' }));
    fireEvent.click(toolbar.getByRole('radio', { name: 'Blue' }));
    expect(toolbar.getByRole('button', { name: 'Box' }).getAttribute('aria-pressed')).toBe('true');
    expect(toolbar.getByRole('button', { name: '6 px' }).getAttribute('aria-pressed')).toBe('true');
    expect(toolbar.getByRole('radio', { name: 'Blue' }).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByText('Blue · 6 px')).toBeTruthy();

    const canvas = screen.getByRole('img', { name: /Photo markup canvas/ });
    Object.assign(canvas, { setPointerCapture: vi.fn() });
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 100, 100));
    fireEvent.pointerDown(canvas, { clientX: 10, clientY: 10, pointerId: 1 });
    fireEvent.pointerUp(canvas, { clientX: 60, clientY: 50, pointerId: 1 });
    fireEvent.click(screen.getByRole('button', { name: 'Save markup & Use Photo' }));

    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({
      objects: [expect.objectContaining({
        kind: 'rect',
        points: [[0.1, 0.1], [0.6, 0.5]],
        style: { color: 'blue', widthPx: 6, lineStyle: 'solid' },
      })],
    }));
  });

  it('shows the Figma toolbar groups and places a selected equipment block on the photo', () => {
    const onSave = vi.fn();
    render(
      <MarkupEditor
        image={{ element: document.createElement('img'), width: 100, height: 100, dispose: vi.fn() }}
        stamp="Test photo"
        saving={false}
        onSave={onSave}
        onCancel={vi.fn()}
      />,
    );

    const mainToolbar = within(screen.getByRole('toolbar', { name: 'Markup tools' }));
    const groupButtons = (name: string) => within(mainToolbar.getByRole('group', { name })).getAllByRole('button')
      .map((button) => button.getAttribute('aria-label') ?? button.textContent);
    expect(groupButtons('Tools')).toEqual(['Draw', 'Dimension', 'Text', 'Blocks']);
    expect(groupButtons('Shapes')).toEqual(['Line', 'Arrow', 'Box', 'Circle', 'Triangle']);
    expect(groupButtons('Size')).toEqual(['2 px', '4 px', '6 px']);
    expect(groupButtons('History')).toEqual(['Undo', 'Redo', 'Delete selected markup']);
    expect(within(mainToolbar.getByRole('radiogroup', { name: 'Colors' })).getAllByRole('radio')
      .map((swatch) => swatch.getAttribute('aria-label')))
      .toEqual(['Black', 'White', 'Red', 'Orange', 'Yellow', 'Green', 'Cyan', 'Blue', 'Purple', 'Pink']);

    fireEvent.click(screen.getByRole('button', { name: 'Blocks' }));
    const blockLabels = [
      'BFD 450X600',
      'SDT 300X300',
      'ICD 200X150',
      'NTD 180X120',
      'Riser 600X450',
      'Conduit run',
      'Fire seal',
      'N',
    ];
    for (const label of blockLabels) {
      expect(screen.getByRole('button', { name: label })).toBeTruthy();
    }
    fireEvent.click(screen.getByRole('button', { name: 'BFD 450X600' }));
    const canvas = screen.getByRole('img', { name: /Photo markup canvas/ });
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 20, 100, 100));
    fireEvent.pointerDown(canvas, {
      clientX: 40,
      clientY: 60,
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save markup & Use Photo' }));

    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({
      objects: [expect.objectContaining({
        kind: 'block',
        blockType: 'bfd',
        text: 'BFD',
        points: [[0.3, 0.4]],
      })],
    }));
  });
});

describe('surveyor mock API', () => {
  beforeEach(resetMockDb);

  it('replays a section save with the same clientRequestId instead of applying it twice', async () => {
    const req = {
      method: 'PUT' as const,
      path: '/jobs/MDU-000004/runbook/sections/whs',
      body: { key: 'whs', clientRequestId: 'req-1', baseRev: 0, data: { answers: [] } },
    };
    const first = await handleMockRequest(req);
    const second = await handleMockRequest(req);
    expect(first).toEqual(second);
    expect('data' in first && (first.data as { rev: number }).rev).toBe(1);
  });

  it('returns 404 for unknown jobs and routes', async () => {
    expect(await handleMockRequest({ method: 'GET', path: '/jobs/NOPE' })).toMatchObject({ error: { status: 404 } });
    expect(await handleMockRequest({ method: 'GET', path: '/nothing' })).toMatchObject({ error: { status: 404 } });
  });
});

describe('CaptureFlow', () => {
  beforeEach(() => {
    URL.createObjectURL = vi.fn(() => 'blob:mock');
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  });

  describe('CameraStep', () => {
    afterEach(() => {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    });

    it('connects the live stream to the preview and stops it when leaving', async () => {
      const stop = vi.fn();
      const stream = { getTracks: () => [{ stop }] };
      const getUserMedia = vi.fn().mockResolvedValue(stream);
      vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
      vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();

      const { unmount } = render(<CameraStep kind="photo" onCaptured={vi.fn()} />);
      const video = await screen.findByLabelText('Camera preview') as HTMLVideoElement;
      await waitFor(() => expect(video.srcObject).toBe(stream));
      expect(screen.queryByRole('button', { name: 'Take photo' })).toBeNull();
      fireEvent.loadedData(video);
      expect(screen.getByRole('button', { name: 'Take photo' })).toBeTruthy();

      unmount();
      expect(stop).toHaveBeenCalledOnce();
    });

    it('offers the device picker when camera access is denied', async () => {
      vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn().mockRejectedValue(new Error('Permission denied')) } });
      render(<CameraStep kind="photo" onCaptured={vi.fn()} />);
      expect(await screen.findByText(/Camera access is unavailable/)).toBeTruthy();
      expect(screen.getByLabelText('Choose photo file')).toBeTruthy();
    });

    it('releases the stream and offers the device picker if playback fails', async () => {
      const stop = vi.fn();
      vi.stubGlobal('navigator', {
        mediaDevices: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop }] }) },
      });
      vi.spyOn(HTMLMediaElement.prototype, 'play').mockRejectedValue(new Error('Playback failed'));
      render(<CameraStep kind="photo" onCaptured={vi.fn()} />);
      expect(await screen.findByText(/Camera access is unavailable/)).toBeTruthy();
      expect(screen.getByLabelText('Choose photo file')).toBeTruthy();
      expect(stop).toHaveBeenCalledOnce();
    });

    it('stops a stream granted after the camera is closed', async () => {
      const stop = vi.fn();
      let grantCamera: (stream: { getTracks: () => { stop: typeof stop }[] }) => void = () => {};
      const request = new Promise<{ getTracks: () => { stop: typeof stop }[] }>((resolve) => { grantCamera = resolve; });
      vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn().mockReturnValue(request) } });
      const { unmount } = render(<CameraStep kind="photo" onCaptured={vi.fn()} />);
      unmount();
      grantCamera({ getTracks: () => [{ stop }] });
      await waitFor(() => expect(stop).toHaveBeenCalledOnce());
    });
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    await getDb().media.clear();
  });

  /** The survey page stand-in at /flow, plus the photo editor page that Use Photo opens. */
  function renderWithEditor(flow: ReactNode) {
    render(
      <Provider store={store}>
        <MemoryRouter initialEntries={['/flow']}>
          <Routes>
            <Route path="/flow" element={<>{flow}<p>Survey page</p></>} />
            <Route path={PATHS.SURVEYOR_PHOTO_EDITOR_ROUTE} element={<PhotoEditorPage />} />
          </Routes>
        </MemoryRouter>
      </Provider>,
    );
  }

  function renderFlow(onComplete: (a: MediaAttachment) => void, onClose = vi.fn()) {
    renderWithEditor(
      <CaptureFlow
        jobRef="MDU-000001"
        context={context}
        itemLabel="Letterbox bank photographed"
        kind="photo"
        onComplete={onComplete}
        onClose={onClose}
      />,
    );
  }

  /** Waits for the editor page and its photo to load. */
  const editorHeading = async () => {
    await screen.findByRole('heading', { level: 1, name: 'Photo Markup Editor' });
    return screen.findByRole('img', { name: /Photo markup canvas/ });
  };
  const backOnSurveyPage = () => waitFor(() => {
    expect(screen.queryByRole('heading', { level: 1, name: 'Photo Markup Editor' })).toBeNull();
    expect(screen.getByText('Survey page')).toBeTruthy();
  });

  it('limits floor-plan uploads to five images', () => {
    const attachments: MediaAttachment[] = Array.from({ length: 5 }, (_, index) => ({
      id: `plan-${index}`,
      kind: 'photo',
      capturedAt: '2026-01-01T00:00:00Z',
      hasMarkup: false,
    }));
    const renderPlan = (value: MediaAttachment[]) => (
      <EvidenceCapture
        jobRef="MDU-000001"
        context={{ sectionKey: 'floorPlans', itemCode: 'floorPlan', floorCode: 'B1' }}
        itemLabel="Basement 1 floor plan"
        value={value}
        onChange={vi.fn()}
        allowVideo={false}
        variant="plan"
      />
    );
    const { rerender } = render(renderPlan(attachments.slice(0, 4)));
    expect(screen.getByRole('button', { name: '+ Add plan / photo' }).matches(':disabled')).toBe(false);

    rerender(renderPlan(attachments));
    expect(screen.getByRole('button', { name: '+ Add plan / photo' }).matches(':disabled')).toBe(true);
    expect(screen.getByText('Maximum of 5 floor-plan images reached.')).toBeTruthy();
  });

  async function chooseFile() {
    const file = new File(['raw-pixels'], 'photo.jpg', { type: 'image/jpeg' });
    fireEvent.change(screen.getByLabelText('Choose photo file'), { target: { files: [file] } });
    await screen.findByRole('button', { name: 'Save & Use Photo' });
    return file;
  }

  it('runs capture -> preview -> the markup editor page and keeps the original untouched when markup is saved', async () => {
    const onComplete = vi.fn();
    renderFlow(onComplete);

    expect(screen.getByRole('dialog', { name: 'Photo Capture' })).toBeTruthy();
    await chooseFile();

    fireEvent.click(screen.getByRole('button', { name: 'Save & Use Photo' }));
    await editorHeading();
    expect(screen.getByText('MDU-000001 · Letterbox bank photographed')).toBeTruthy();
    expect(screen.getByText('Draft markup')).toBeTruthy();
    expect(screen.queryByText('Survey page')).toBeNull();

    const [stored] = await getDb().media.toArray();
    expect(stored.syncStatus === 'pending' || stored.syncStatus === 'synced').toBe(true);
    // fake-indexeddb cannot round-trip jsdom Blobs, so immutability is asserted at the write level:
    // the markup save may only touch markedBlob / markup / syncStatus, never originalBlob.
    const updateSpy = vi.spyOn(getDb().media, 'update');

    fireEvent.click(screen.getByRole('button', { name: 'Blocks' }));
    fireEvent.click(screen.getByRole('button', { name: 'BFD 450X600' }));
    const canvas = screen.getByRole('img', { name: /Photo markup canvas/ });
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 100, 100));
    fireEvent.pointerDown(canvas, { clientX: 40, clientY: 60 });
    fireEvent.click(screen.getByRole('button', { name: 'Save markup & Use Photo' }));

    await backOnSurveyPage();
    expect(onComplete).toHaveBeenCalledTimes(1);
    const after = await mediaRepo.get(stored.id);
    const markupWrites = updateSpy.mock.calls.filter(([, changes]) => 'markedBlob' in (changes as object));
    expect(markupWrites).toHaveLength(1);
    expect(Object.keys(markupWrites[0][1] as object).sort()).toEqual(['markedBlob', 'markup', 'syncStatus']);
    expect(after?.originalBlob).toEqual(stored.originalBlob);
    expect(after?.markedBlob).toBeDefined();
    expect(after?.markup?.objects).toEqual([expect.objectContaining({ kind: 'block', blockType: 'bfd' })]);
    expect(onComplete.mock.calls[0][0]).toMatchObject({ id: stored.id, kind: 'photo' });
  });

  it('attaches the original with no markup when markup is cancelled', async () => {
    const onComplete = vi.fn();
    renderFlow(onComplete);
    await chooseFile();
    fireEvent.click(screen.getByRole('button', { name: 'Save & Use Photo' }));
    await editorHeading();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel markup', hidden: false }));
    await backOnSurveyPage();
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(onComplete.mock.calls[0][0]).toMatchObject({ hasMarkup: false });
    expect(await getDb().media.count()).toBe(1);
  });

  it('keeps a local-only unit photo on the device without uploading it', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const onComplete = vi.fn();
    renderWithEditor(
      <CaptureFlow jobRef="MDU-000001" context={{ ...context, floorCode: 'L5', unitId: 'unit-1' }}
        itemLabel="Unit question" kind="photo" localOnly onComplete={onComplete} onClose={vi.fn()} />,
    );
    await chooseFile();
    fireEvent.click(screen.getByRole('button', { name: 'Save & Use Photo' }));
    await editorHeading();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel markup' }));
    await backOnSurveyPage();
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(await getDb().media.count()).toBe(1);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('retake returns to capture without persisting anything', async () => {
    renderFlow(vi.fn());
    await chooseFile();
    fireEvent.click(screen.getByRole('button', { name: 'Retake' }));
    expect(await screen.findByRole('dialog', { name: 'Photo Capture' })).toBeTruthy();
    expect(await getDb().media.count()).toBe(0);
  });

  it('closes on Escape from the capture step', () => {
    const onClose = vi.fn();
    renderFlow(vi.fn(), onClose);
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();
  });
});
