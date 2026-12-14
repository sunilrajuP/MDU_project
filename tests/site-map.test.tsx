import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { SiteMap } from '@/features/survey/overview/SiteMap';

const map = vi.hoisted(() => ({
  setView: vi.fn(),
  zoomIn: vi.fn(),
  zoomOut: vi.fn(),
  invalidateSize: vi.fn(),
}));

vi.mock('react-leaflet', () => ({
  MapContainer: ({ children, ref }: { children: ReactNode; ref: { current: typeof map } }) => {
    ref.current = map;
    return <div data-testid="map">{children}</div>;
  },
  Marker: ({ draggable }: { draggable?: boolean }) => <div data-testid="marker" data-draggable={!!draggable} />,
  TileLayer: () => null,
  useMap: () => map,
}));

describe('site map', () => {
  it('uses a compact, interactive map for the read-only preview', () => {
    render(<SiteMap jobRef="JOB-1" variant="preview" basemap="terrain" onBasemapChange={vi.fn()}
      location={{ latitude: -37.8, longitude: 144.9 }} />);

    expect(screen.getByTestId('marker').getAttribute('data-draggable')).toBe('false');
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }));
    expect(map.zoomIn).toHaveBeenCalledOnce();
    expect(map.zoomOut).toHaveBeenCalledOnce();
    expect(screen.queryByTitle('Map of the site for JOB-1')).toBeNull();
  });

  it('keeps the marker draggable on the location confirmation map', () => {
    render(<SiteMap jobRef="JOB-1" variant="full" basemap="terrain" onBasemapChange={vi.fn()}
      location={{ latitude: -37.8, longitude: 144.9 }} onLocationChange={vi.fn()} />);

    expect(screen.getByTestId('marker').getAttribute('data-draggable')).toBe('true');
  });

  it('reports a fullscreen request failure', async () => {
    Object.defineProperty(document, 'fullscreenEnabled', { configurable: true, value: true });
    try {
      render(<SiteMap jobRef="JOB-1" variant="preview" basemap="terrain" onBasemapChange={vi.fn()}
        location={{ latitude: -37.8, longitude: 144.9 }} />);
      const container = screen.getByRole('group', { name: 'Map controls' }).parentElement;
      Object.defineProperty(container, 'requestFullscreen', { value: vi.fn().mockRejectedValue(new Error('Denied')) });

      fireEvent.click(screen.getByRole('button', { name: 'Enter fullscreen' }));
      expect((await screen.findByRole('alert')).textContent).toContain('Fullscreen is unavailable');
    } finally {
      Reflect.deleteProperty(document, 'fullscreenEnabled');
    }
  });
});
