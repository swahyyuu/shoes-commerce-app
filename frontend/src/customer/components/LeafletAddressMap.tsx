import { useEffect, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { INDONESIA_COORDINATE_BOUNDS } from "../data/catalogHelpers";

interface LeafletAddressMapProps {
  latitude: number;
  longitude: number;
  onChange: (lat: number, lng: number) => void;
  label?: string;
}

const DEFAULT_TILE_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const NUDGE_STEP = 0.002;

const CRIMSON_PIN_ICON = L.divIcon({
  className: "aus-map-pin",
  html: `<svg width="32" height="40" viewBox="0 0 32 40" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <path d="M16 0C7.163 0 0 7.163 0 16c0 11.4 16 24 16 24s16-12.6 16-24C32 7.163 24.837 0 16 0Z" fill="#F62440"/>
    <circle cx="16" cy="15" r="6" fill="#FFFDF9"/>
  </svg>`,
  iconSize: [32, 40],
  iconAnchor: [16, 40],
});

function clampIndonesia(lat: number, lng: number): [number, number] {
  const clampedLat = Math.max(
    INDONESIA_COORDINATE_BOUNDS.minLat,
    Math.min(INDONESIA_COORDINATE_BOUNDS.maxLat, Number(lat.toFixed(4)))
  );
  const clampedLng = Math.max(
    INDONESIA_COORDINATE_BOUNDS.minLng,
    Math.min(INDONESIA_COORDINATE_BOUNDS.maxLng, Number(lng.toFixed(4)))
  );
  return [clampedLat, clampedLng];
}

export function LeafletAddressMap({
  latitude,
  longitude,
  onChange,
  label = "Delivery pinpoint",
}: LeafletAddressMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markerRef = useRef<L.Marker | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const [tileUnavailable, setTileUnavailable] = useState(false);

  const nudge = (dLat: number, dLng: number) => {
    const [cLat, cLng] = clampIndonesia(latitude + dLat, longitude + dLng);
    onChangeRef.current(cLat, cLng);
  };

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const bounds = L.latLngBounds(
      [INDONESIA_COORDINATE_BOUNDS.minLat, INDONESIA_COORDINATE_BOUNDS.minLng],
      [INDONESIA_COORDINATE_BOUNDS.maxLat, INDONESIA_COORDINATE_BOUNDS.maxLng]
    );

    const [initLat, initLng] = clampIndonesia(latitude, longitude);
    const map = L.map(containerRef.current, {
      center: [initLat, initLng],
      zoom: 13,
      minZoom: 4,
      maxZoom: 18,
      maxBounds: bounds,
      maxBoundsViscosity: 0.9,
      scrollWheelZoom: false,
    });

    const tileUrl = import.meta.env.VITE_MAP_TILE_URL || DEFAULT_TILE_URL;
    const tileLayer = L.tileLayer(tileUrl, {
      attribution: "&copy; OpenStreetMap contributors",
      maxZoom: 19,
    });
    tileLayer.on("tileerror", () => {
      setTileUnavailable(true);
    });
    tileLayer.on("tileload", () => {
      setTileUnavailable(false);
    });
    tileLayer.addTo(map);

    const marker = L.marker([initLat, initLng], {
      draggable: true,
      icon: CRIMSON_PIN_ICON,
      title: "Drag to adjust delivery pinpoint",
      alt: "Delivery pinpoint marker",
    }).addTo(map);
    marker.getElement()?.setAttribute("aria-label", "Delivery pinpoint marker");

    marker.on("dragend", () => {
      const pos = marker.getLatLng();
      const [cLat, cLng] = clampIndonesia(pos.lat, pos.lng);
      marker.setLatLng([cLat, cLng]);
      onChangeRef.current(cLat, cLng);
    });

    map.on("click", (e: L.LeafletMouseEvent) => {
      const [cLat, cLng] = clampIndonesia(e.latlng.lat, e.latlng.lng);
      marker.setLatLng([cLat, cLng]);
      onChangeRef.current(cLat, cLng);
    });

    mapRef.current = map;
    markerRef.current = marker;

    // Ensure proper tile sizing when mounted inside stepped wizard or Suspense boundary.
    const resizeTimer = window.setTimeout(() => map.invalidateSize(), 120);

    return () => {
      window.clearTimeout(resizeTimer);
      map.remove();
      mapRef.current = null;
      markerRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!markerRef.current || !mapRef.current) return;
    const [cLat, cLng] = clampIndonesia(latitude, longitude);
    markerRef.current.setLatLng([cLat, cLng]);
    mapRef.current.setView([cLat, cLng], mapRef.current.getZoom(), {
      animate: false,
    });
  }, [latitude, longitude]);

  return (
    <div className="space-y-2.5">
      <div
        ref={containerRef}
        role="application"
        aria-label={label}
        data-testid="leaflet-address-map"
        className="w-full h-[260px] md:h-[320px] rounded-[var(--radius-lg)] border border-[var(--border-strong)] overflow-hidden bg-[var(--bg-surface)] z-0"
        style={
          tileUnavailable
            ? {
                backgroundImage:
                  "linear-gradient(to right, var(--border-subtle) 1px, transparent 1px), linear-gradient(to bottom, var(--border-subtle) 1px, transparent 1px)",
                backgroundSize: "32px 32px",
              }
            : undefined
        }
      />
      <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-[var(--text-secondary)]">
        <span>
          Click map, drag the pin, or use fine-adjust buttons (Indonesia only).
          {tileUnavailable && " Offline grid shown — pin coordinates still save accurately."}
        </span>
        <span
          data-testid="leaflet-coords-readout"
          className="font-mono-num px-2.5 py-0.5 rounded-full bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-primary)]"
        >
          {latitude.toFixed(4)}, {longitude.toFixed(4)}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Fine-adjust pinpoint coordinates">
        <button
          type="button"
          onClick={() => nudge(NUDGE_STEP, 0)}
          className="h-8 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-surface)] hover:bg-[var(--bg-muted)] text-[11.5px] font-medium cursor-pointer"
        >
          Move North
        </button>
        <button
          type="button"
          onClick={() => nudge(-NUDGE_STEP, 0)}
          className="h-8 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-surface)] hover:bg-[var(--bg-muted)] text-[11.5px] font-medium cursor-pointer"
        >
          Move South
        </button>
        <button
          type="button"
          onClick={() => nudge(0, -NUDGE_STEP)}
          className="h-8 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-surface)] hover:bg-[var(--bg-muted)] text-[11.5px] font-medium cursor-pointer"
        >
          Move West
        </button>
        <button
          type="button"
          onClick={() => nudge(0, NUDGE_STEP)}
          className="h-8 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-surface)] hover:bg-[var(--bg-muted)] text-[11.5px] font-medium cursor-pointer"
        >
          Move East
        </button>
      </div>
    </div>
  );
}
