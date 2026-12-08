"use client";

import React, { useEffect, useRef, useState } from "react";
import { BusFront } from "lucide-react";
import { HotspotsResult } from "@/lib/types";
import { getHousingCourtTransitUrl } from "@/lib/transit";

interface GoogleLatLngLiteral {
  lat: number;
  lng: number;
}

interface GoogleMapOptions {
  center: GoogleLatLngLiteral;
  zoom: number;
  mapTypeControl?: boolean;
  streetViewControl?: boolean;
  fullscreenControl?: boolean;
  zoomControl?: boolean;
}

interface GoogleMarkerSymbol {
  path: number;
  scale: number;
  fillColor: string;
  fillOpacity: number;
  strokeColor: string;
  strokeWeight: number;
}

interface GoogleMarkerOptions {
  position: GoogleLatLngLiteral;
  map: GoogleMapInstance;
  title?: string;
  icon?: GoogleMarkerSymbol;
}

interface GoogleMapsEventListener {
  remove: () => void;
}

interface GoogleMapInstance {
  setCenter: (center: GoogleLatLngLiteral) => void;
  panTo: (center: GoogleLatLngLiteral) => void;
}

interface GoogleMarkerInstance {
  setMap: (map: GoogleMapInstance | null) => void;
  addListener: (eventName: string, handler: () => void) => GoogleMapsEventListener;
}

interface GoogleInfoWindowInstance {
  setContent: (html: string) => void;
  open: (options: { anchor: GoogleMarkerInstance; map: GoogleMapInstance }) => void;
  close: () => void;
}

interface GoogleTransitLayerInstance {
  setMap: (map: GoogleMapInstance | null) => void;
}

interface GoogleMapsNamespace {
  Map: new (el: HTMLElement, opts: GoogleMapOptions) => GoogleMapInstance;
  Marker: new (opts: GoogleMarkerOptions) => GoogleMarkerInstance;
  InfoWindow: new () => GoogleInfoWindowInstance;
  TransitLayer: new () => GoogleTransitLayerInstance;
  SymbolPath: {
    CIRCLE: number;
  };
}

interface MapsConfigResponse {
  configured: boolean;
  apiKey: string;
}

declare global {
  interface Window {
    google?: {
      maps?: GoogleMapsNamespace;
    };
  }
}

let mapsSdkPromise: Promise<GoogleMapsNamespace> | null = null;

function loadGoogleMapsSdk(apiKey: string): Promise<GoogleMapsNamespace> {
  if (typeof window === "undefined") {
    return Promise.reject(new Error("Google Maps requires a browser environment"));
  }
  if (window.google?.maps) {
    return Promise.resolve(window.google.maps);
  }
  if (mapsSdkPromise) {
    return mapsSdkPromise;
  }

  mapsSdkPromise = new Promise<GoogleMapsNamespace>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[data-a4i-google-maps="true"]'
    );
    if (existing) {
      existing.addEventListener("load", () => {
        if (window.google?.maps) resolve(window.google.maps);
        else reject(new Error("Google Maps namespace missing after load"));
      });
      existing.addEventListener("error", () => {
        mapsSdkPromise = null;
        reject(new Error("Failed to load Google Maps JS API"));
      });
      return;
    }

    const script = document.createElement("script");
    script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(
      apiKey
    )}&v=weekly`;
    script.async = true;
    script.defer = true;
    script.setAttribute("data-a4i-google-maps", "true");
    script.onload = () => {
      if (window.google?.maps) {
        resolve(window.google.maps);
      } else {
        mapsSdkPromise = null;
        reject(new Error("Google Maps namespace unavailable"));
      }
    };
    script.onerror = () => {
      mapsSdkPromise = null;
      reject(new Error("Failed to load Google Maps JS script"));
    };
    document.head.appendChild(script);
  });

  return mapsSdkPromise;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export default function HotspotMapInner({ data }: { data: HotspotsResult }) {
  const center = data?.center || { lat: 40.8158, lng: -73.9175 };
  const clusters = data?.clusters || [];

  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<GoogleMapInstance | null>(null);
  const infoWindowRef = useRef<GoogleInfoWindowInstance | null>(null);
  const transitLayerRef = useRef<GoogleTransitLayerInstance | null>(null);
  const markersRef = useRef<GoogleMarkerInstance[]>([]);
  const listenersRef = useRef<GoogleMapsEventListener[]>([]);

  const [config, setConfig] = useState<MapsConfigResponse | null>(null);
  const [sdkError, setSdkError] = useState<string | null>(null);
  const [mapReady, setMapReady] = useState(false);
  const [transitEnabled, setTransitEnabled] = useState(true);

  // Fetch runtime Maps API key from /api/maps-config (never baked at build time)
  useEffect(() => {
    let cancelled = false;
    fetch("/api/maps-config", { cache: "no-store" })
      .then((res) => res.json())
      .then((json: MapsConfigResponse) => {
        if (!cancelled) {
          setConfig({
            configured: Boolean(json?.configured),
            apiKey: (json?.apiKey || "").trim(),
          });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setConfig({ configured: false, apiKey: "" });
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  // Initialize Google Map once runtime API key is loaded
  useEffect(() => {
    if (!config?.configured || !config.apiKey || !containerRef.current) return;
    let cancelled = false;

    loadGoogleMapsSdk(config.apiKey)
      .then((gm) => {
        if (cancelled || !containerRef.current) return;
        if (!mapRef.current) {
          mapRef.current = new gm.Map(containerRef.current, {
            center: { lat: center.lat, lng: center.lng },
            zoom: 13,
            mapTypeControl: false,
            streetViewControl: false,
            fullscreenControl: true,
            zoomControl: true,
          });
          infoWindowRef.current = new gm.InfoWindow();
          transitLayerRef.current = new gm.TransitLayer();
          transitLayerRef.current.setMap(mapRef.current);
        }
        setMapReady(true);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setSdkError(err instanceof Error ? err.message : "Google Maps failed to load");
        }
      });

    return () => {
      cancelled = true;
    };
  }, [config, center.lat, center.lng]);

  // Toggle MTA Subway & Bus Transit Layer
  useEffect(() => {
    if (!mapReady || !transitLayerRef.current) return;
    transitLayerRef.current.setMap(transitEnabled ? mapRef.current : null);
  }, [mapReady, transitEnabled]);

  // Sync markers and InfoWindows whenever clusters or center update
  useEffect(() => {
    if (!mapReady || !mapRef.current || !window.google?.maps) return;
    const gm = window.google.maps;
    const map = mapRef.current;

    map.panTo({ lat: center.lat, lng: center.lng });

    // Clean previous markers and listeners
    for (const listener of listenersRef.current) {
      listener.remove();
    }
    listenersRef.current = [];
    for (const marker of markersRef.current) {
      marker.setMap(null);
    }
    markersRef.current = [];

    for (const c of clusters) {
      const isSevere = c.severe_rent_burden_pct >= 35;
      const scale = Math.max(9, Math.min(20, Math.round(c.open_311_count * 1.1 + 7)));
      const marker = new gm.Marker({
        position: { lat: c.lat, lng: c.lng },
        map,
        title: c.block_address,
        icon: {
          path: gm.SymbolPath.CIRCLE,
          scale,
          fillColor: isSevere ? "#dc2626" : "#d97706",
          fillOpacity: 0.75,
          strokeColor: "#ffffff",
          strokeWeight: 2,
        },
      });

      const transit = getHousingCourtTransitUrl(c.lat, c.lng, c.census_tract_geoid);
      const html = `
        <div style="min-width:220px;max-width:270px;font-family:system-ui,-apple-system,sans-serif;color:#0f172a;font-size:12px;line-height:1.45;">
          <div style="font-weight:700;font-size:13px;margin-bottom:2px;">${escapeHtml(c.block_address)}</div>
          <div style="font-family:monospace;color:#475569;font-size:11px;margin-bottom:6px;">Tract GEOID: ${escapeHtml(c.census_tract_geoid)}</div>
          <div style="border-top:1px solid #e2e8f0;padding-top:6px;display:flex;flex-direction:column;gap:3px;">
            <div><strong>Open Residential 311s:</strong> ${c.open_311_count}</div>
            <div><strong>Modeled Annual Filings:</strong> ${c.annual_modeled_filings} (pre-agg)</div>
            <div><strong>Severe Rent Burden (50%+):</strong> ${c.severe_rent_burden_pct}%</div>
            <div><strong>Primary Hazard:</strong> ${escapeHtml(c.top_hazard)}</div>
          </div>
          <a
            href="${escapeHtml(transit.url)}"
            target="_blank"
            rel="noreferrer"
            style="display:inline-block;margin-top:8px;padding:5px 9px;border-radius:6px;background:#0d9488;color:#ffffff;font-weight:600;font-size:11px;text-decoration:none;"
          >
            Transit Route to ${escapeHtml(transit.courtName)} &rarr;
          </a>
        </div>
      `;

      const listener = marker.addListener("click", () => {
        if (infoWindowRef.current) {
          infoWindowRef.current.setContent(html);
          infoWindowRef.current.open({ anchor: marker, map });
        }
      });

      markersRef.current.push(marker);
      listenersRef.current.push(listener);
    }

    return () => {
      for (const listener of listenersRef.current) {
        listener.remove();
      }
      listenersRef.current = [];
      for (const marker of markersRef.current) {
        marker.setMap(null);
      }
      markersRef.current = [];
    };
  }, [mapReady, clusters, center.lat, center.lng]);

  if (config === null) {
    return (
      <div className="h-64 w-full animate-pulse rounded-xl bg-[var(--surface-muted)] flex items-center justify-center text-xs text-[var(--text-muted)]">
        Loading Google Maps corridor &amp; transit overlay...
      </div>
    );
  }

  // Fallback embed iframe if API key is not configured locally or fails to load
  if (!config.configured || !config.apiKey || sdkError) {
    const embedUrl = `https://maps.google.com/maps?q=${encodeURIComponent(
      `${center.lat},${center.lng}`
    )}&z=13&output=embed`;
    return (
      <div className="relative h-64 w-full overflow-hidden rounded-xl border border-[var(--border-subtle)] shadow-inner">
        <iframe
          title="NYC Corridor Hotspot Map (Google Maps)"
          src={embedUrl}
          className="h-full w-full border-0"
          loading="lazy"
          referrerPolicy="no-referrer-when-downgrade"
        />
      </div>
    );
  }

  return (
    <div className="relative h-72 w-full overflow-hidden rounded-xl border border-[var(--border-subtle)] shadow-inner">
      <div ref={containerRef} className="h-full w-full" />

      {/* Transit Layer Toggle */}
      <button
        type="button"
        onClick={() => setTransitEnabled((v) => !v)}
        className={`absolute top-2.5 right-12 z-10 inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold shadow-sm transition ${
          transitEnabled
            ? "border-[var(--accent-primary)] bg-[var(--accent-primary)] text-white"
            : "border-[var(--border-subtle)] bg-[var(--surface-card)]/95 text-[var(--text-primary)]"
        }`}
      >
        <BusFront className="h-3.5 w-3.5" />
        MTA Transit Layer: {transitEnabled ? "ON" : "OFF"}
      </button>

      {/* Legend Pill */}
      <div className="pointer-events-none absolute bottom-2.5 left-2.5 z-10 flex items-center gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-card)]/95 px-2.5 py-1 text-[11px] font-medium text-[var(--text-secondary)] shadow-sm">
        <span className="inline-flex items-center gap-1">
          <span className="h-2.5 w-2.5 rounded-full bg-[#dc2626]" />
          35%+ Severe Burden
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-2.5 w-2.5 rounded-full bg-[#d97706]" />
          &lt;35% Severe Burden
        </span>
      </div>
    </div>
  );
}
