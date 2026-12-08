"use client";

import React, { useEffect } from "react";
import { MapContainer, TileLayer, CircleMarker, Popup, useMap } from "react-leaflet";
import "leaflet/dist/leaflet.css";
import { HotspotsResult } from "@/lib/types";

function MapRecenter({ lat, lng }: { lat: number; lng: number }) {
  const map = useMap();
  useEffect(() => {
    map.setView([lat, lng], 13, { animate: true });
  }, [lat, lng, map]);
  return null;
}

export default function HotspotMapInner({ data }: { data: HotspotsResult }) {
  const center = data?.center || { lat: 40.8158, lng: -73.9175 };
  const clusters = data?.clusters || [];

  return (
    <div className="relative h-64 w-full overflow-hidden rounded-xl border border-[var(--border-subtle)] shadow-inner">
      <MapContainer
        center={[center.lat, center.lng]}
        zoom={13}
        scrollWheelZoom={false}
        style={{ height: "100%", width: "100%" }}
      >
        <TileLayer
          attribution='&copy; <a href="https://carto.com/">CARTO</a>'
          url="https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png"
        />
        <MapRecenter lat={center.lat} lng={center.lng} />
        {clusters.map((c) => {
          const radius = Math.max(10, Math.min(24, Math.round(c.open_311_count * 0.9)));
          const isSevere = c.severe_rent_burden_pct >= 35;
          return (
            <CircleMarker
              key={c.id}
              center={[c.lat, c.lng]}
              radius={radius}
              pathOptions={{
                color: isSevere ? "#dc2626" : "#d97706",
                fillColor: isSevere ? "#ef4444" : "#f59e0b",
                fillOpacity: 0.65,
                weight: 2,
              }}
            >
              <Popup>
                <div className="min-w-[200px] text-slate-900 text-xs space-y-1">
                  <p className="font-bold text-sm">{c.block_address}</p>
                  <p className="text-slate-600 font-mono">Tract GEOID: {c.census_tract_geoid}</p>
                  <div className="pt-1 border-t border-slate-200 space-y-0.5">
                    <p>
                      <strong>Open Residential 311s:</strong> {c.open_311_count}
                    </p>
                    <p>
                      <strong>Modeled Annual Filings:</strong> {c.annual_modeled_filings} (pre-agg)
                    </p>
                    <p>
                      <strong>Severe Rent Burden (50%+):</strong> {c.severe_rent_burden_pct}%
                    </p>
                    <p>
                      <strong>Primary Hazard:</strong> {c.top_hazard}
                    </p>
                  </div>
                </div>
              </Popup>
            </CircleMarker>
          );
        })}
      </MapContainer>
    </div>
  );
}
