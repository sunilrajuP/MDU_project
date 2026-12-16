import { useEffect, useRef, useState } from 'react';
import { ArrowUp, MapPin, Maximize, Minimize, Minus, Plus } from 'lucide-react';
import type { StyleSpecification } from 'maplibre-gl';
import Map, { Marker, type MapRef } from 'react-map-gl/maplibre';
import 'maplibre-gl/dist/maplibre-gl.css';
import styles from './SiteMap.module.scss';

export type Basemap = 'terrain' | 'satellite';

// Free tile sources, no API key: OpenStreetMap for the street map, Esri World Imagery for satellite.
const TILES: Record<Basemap, StyleSpecification> = {
  terrain: {
    version: 8,
    sources: {
      terrain: {
        type: 'raster',
        tiles: ['a', 'b', 'c'].map((subdomain) => `https://${subdomain}.tile.opentopomap.org/{z}/{x}/{y}.png`),
        tileSize: 256,
        attribution:
          '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>, SRTM, &copy; <a href="https://www.opentopomap.org/copyright">OpenTopoMap</a> (CC-BY-SA)',
        maxzoom: 17,
      },
    },
    layers: [{ id: 'terrain', type: 'raster', source: 'terrain' }],
  },
  satellite: {
    version: 8,
    sources: {
      satellite: {
        type: 'raster',
        tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
        tileSize: 256,
        attribution: 'Tiles &copy; Esri',
        maxzoom: 19,
      },
    },
    layers: [{ id: 'satellite', type: 'raster', source: 'satellite' }],
  },
};

interface SiteMapProps {
  jobRef: string;
  variant: 'preview' | 'full';
  basemap: Basemap;
  onBasemapChange: (basemap: Basemap) => void;
  /** Job coordinates from the backend; when given, a live map centred on them replaces the illustration. */
  location?: { latitude: number; longitude: number };
  /** When given, the pin on the live map is draggable and this receives the new position. */
  onLocationChange?: (location: { latitude: number; longitude: number }) => void;
}

// Illustration coordinates (the Figma map frame, 716 wide). The pin sits on Bourke Street.
const VIEW_FULL = '0 0 716 884';
const VIEW_PREVIEW = '0 240 716 560';
const PIN = { x: 343, y: 471 };

const BLOCK_COLUMNS = [22, 100, 200, 273, 345];
const BLOCK_ROWS = [301, 425, 549, 673];

const STREET_LABELS: { text: string; x: number; y: number; strong?: boolean }[] = [
  { text: 'Exhibition St', x: 134, y: 172 },
  { text: 'Lonsdale Street', x: 10, y: 270 },
  { text: 'Little Bourke Street', x: 10, y: 394 },
  { text: 'Bourke Street', x: 10, y: 518, strong: true },
  { text: 'Little Collins Street', x: 10, y: 642 },
  { text: 'Collins Street', x: 10, y: 766 },
  { text: 'Princess Theatre', x: 346, y: 349 },
  { text: 'Spring St', x: 407, y: 570 },
];

/** Live map with an optional draggable marker. */
function LiveMap({ jobRef, basemap, location, onChange, mapRef }: Readonly<{
  jobRef: string;
  basemap: Basemap;
  location: { latitude: number; longitude: number };
  onChange?: (location: { latitude: number; longitude: number }) => void;
  mapRef: React.RefObject<MapRef | null>;
}>) {
  const [pendingPosition, setPendingPosition] = useState<{
    baseLatitude: number;
    baseLongitude: number;
    latitude: number;
    longitude: number;
  }>();
  const position: [longitude: number, latitude: number] =
    pendingPosition?.baseLatitude === location.latitude && pendingPosition.baseLongitude === location.longitude
      ? [pendingPosition.longitude, pendingPosition.latitude]
      : [location.longitude, location.latitude];

  // Follow the saved location (e.g. after a refetch) without fighting the marker while it is being dragged.
  useEffect(() => {
    const nextPosition: [longitude: number, latitude: number] = [location.longitude, location.latitude];
    mapRef.current?.flyTo({ center: nextPosition });
  }, [location.latitude, location.longitude, mapRef]);

  function updateLocation(longitude: number, latitude: number) {
    setPendingPosition({
      baseLatitude: location.latitude,
      baseLongitude: location.longitude,
      latitude,
      longitude,
    });
    onChange?.({ latitude, longitude });
  }

  return (
    <section className={styles.mapSurface} aria-label={`Map of the site for ${jobRef}`}>
      <Map
        ref={mapRef}
        initialViewState={{ longitude: position[0], latitude: position[1], zoom: 17 }}
        mapStyle={TILES[basemap]}
        dragRotate={false}
        scrollZoom
        onClick={onChange ? (event) => updateLocation(event.lngLat.lng, event.lngLat.lat) : undefined}
        style={{ width: '100%', height: '100%' }}
      >
        <Marker
          longitude={position[0]}
          latitude={position[1]}
          anchor="bottom"
          draggable={Boolean(onChange)}
          onDragEnd={(event) => updateLocation(event.lngLat.lng, event.lngLat.lat)}
        >
          <span
            className={styles.marker}
            role="img"
            aria-label={onChange ? 'Drag to move the site location' : 'Site location'}
          >
            <MapPin size={36} aria-hidden="true" />
          </span>
        </Marker>
      </Map>
    </section>
  );
}

/**
 * Site map. Coordinates show a live map, with a draggable marker when `onLocationChange` is supplied.
 * Without coordinates, show a stylised static illustration.
 */
export function SiteMap({ jobRef, variant, basemap, onBasemapChange, location, onLocationChange }: Readonly<SiteMapProps>) {
  const isPreview = variant === 'preview';
  const pinWidth = 40 + jobRef.length * 7.6;
  const mapRef = useRef<MapRef | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [fullscreenError, setFullscreenError] = useState(false);

  useEffect(() => {
    function handleFullscreenChange() {
      setFullscreen(document.fullscreenElement === containerRef.current);
      mapRef.current?.getMap().resize();
    }
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange);
  }, []);

  async function toggleFullscreen() {
    const container = containerRef.current;
    if (!container) return;
    setFullscreenError(false);
    try {
      if (document.fullscreenElement === container) await document.exitFullscreen();
      else await container.requestFullscreen();
    } catch {
      setFullscreenError(true);
    }
  }

  return (
    <div ref={containerRef} className={[styles.map, styles[basemap], isPreview ? styles.preview : styles.full].join(' ')}>
      {location ? (
        <LiveMap jobRef={jobRef} basemap={basemap} location={location} onChange={onLocationChange} mapRef={mapRef} />
      ) : (
      <svg
        className={styles.svg}
        viewBox={isPreview ? VIEW_PREVIEW : VIEW_FULL}
        preserveAspectRatio="xMidYMid meet"
        role="img"
        aria-label={`Map of the site for ${jobRef}`}
      >
        {BLOCK_ROWS.flatMap((y) =>
          BLOCK_COLUMNS.map((x) => (
            <rect key={`${x}-${y}`} className={styles.block} x={x} y={y} width={51} height={58} rx={6} />
          )),
        )}

        <g className={styles.streets}>
          <line x1={168} y1={268} x2={434} y2={266} />
          <line x1={175} y1={380} x2={428} y2={378} />
          <line x1={181} y1={510} x2={436} y2={508} />
          <line x1={185} y1={636} x2={440} y2={634} />
          <line x1={186} y1={754} x2={446} y2={750} />
          <line x1={168} y1={268} x2={186} y2={754} />
          <line x1={315} y1={268} x2={329} y2={752} />
          <line x1={427} y1={266} x2={445} y2={750} />
        </g>

        <rect className={styles.park} x={435} y={244} width={134} height={194} rx={14} />
        <rect className={styles.park} x={446} y={608} width={134} height={194} rx={14} />
        <text className={styles.parkLabel} x={451} y={289}>
          Parliament Gardens
        </text>
        <text className={styles.parkLabel} x={452} y={670}>
          Treasury Gardens
        </text>

        {STREET_LABELS.map((label) => (
          <text
            key={label.text}
            className={label.strong ? styles.labelStrong : styles.label}
            x={label.x}
            y={label.y}
          >
            {label.text}
          </text>
        ))}

        <circle className={styles.halo} cx={PIN.x} cy={PIN.y} r={15} />
        <circle className={styles.dot} cx={PIN.x} cy={PIN.y} r={6} />
        <g transform={`translate(${PIN.x - 20} ${PIN.y - 33})`}>
          <rect className={styles.pin} width={pinWidth} height={30} rx={8} />
          <g className={styles.pinIcon} transform="translate(9 6) scale(0.75)">
            <path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z" />
            <circle cx={12} cy={10} r={3} />
          </g>
          <text className={styles.pinText} x={34} y={20}>
            {jobRef}
          </text>
        </g>

        {!isPreview && (
          <g className={styles.scale} transform="translate(10 800)">
            <rect width={54} height={22} rx={4} />
            <text x={10} y={15}>
              100 m
            </text>
          </g>
        )}
      </svg>
      )}

      <div className={styles.basemap} role="group" aria-label="Map type">
        {(['terrain', 'satellite'] as const).map((type) => (
          <button
            key={type}
            type="button"
            className={[styles.basemapButton, basemap === type ? styles.basemapActive : ''].filter(Boolean).join(' ')}
            aria-pressed={basemap === type}
            onClick={() => onBasemapChange(type)}
          >
            {type === 'terrain' ? 'Terrain' : 'Satellite'}
          </button>
        ))}
      </div>

      {location && (
        <div className={styles.controls} role="group" aria-label="Map controls">
          <button type="button" aria-label="Zoom in" onClick={() => mapRef.current?.zoomIn()}><Plus size={20} aria-hidden="true" /></button>
          <button type="button" aria-label="Zoom out" onClick={() => mapRef.current?.zoomOut()}><Minus size={20} aria-hidden="true" /></button>
          {document.fullscreenEnabled && (
            <button type="button" aria-label={fullscreen ? 'Exit fullscreen' : 'Enter fullscreen'} onClick={() => void toggleFullscreen()}>
              {fullscreen ? <Minimize size={20} aria-hidden="true" /> : <Maximize size={20} aria-hidden="true" />}
            </button>
          )}
        </div>
      )}
      {fullscreenError && <p className={styles.mapError} role="alert">Fullscreen is unavailable. Please try again.</p>}

      {!isPreview && (
        <div className={styles.compass} aria-hidden="true">
          <span>N</span>
          <ArrowUp size={16} />
        </div>
      )}
    </div>
  );
}
