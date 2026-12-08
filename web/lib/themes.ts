import { ThemeTemplateId } from "./types";

export interface UIThemeTemplate {
  id: ThemeTemplateId;
  name: string;
  tagline: string;
  badge: string;
  previewSwatches: [string, string, string];
}

export const UI_THEME_TEMPLATES: UIThemeTemplate[] = [
  {
    id: "civic-legal",
    name: "Civic Legal Aid",
    tagline: "Crisp ivory, navy & emerald — built for sunlit courtrooms & overhead projectors",
    badge: "Default · Projector Ready",
    previewSwatches: ["#0f172a", "#0d9488", "#f8fafc"],
  },
  {
    id: "midnight-ops",
    name: "Midnight Triage Ops",
    tagline: "Deep slate command deck with luminous cyan & amber vector telemetry",
    badge: "High Contrast Dark",
    previewSwatches: ["#090d16", "#38bdf8", "#f59e0b"],
  },
  {
    id: "warm-advocate",
    name: "Warm Neighborhood Clinic",
    tagline: "Editorial warm parchment, terracotta & forest green — human-centered intake UX",
    badge: "Humanist · Low Eye Strain",
    previewSwatches: ["#fbf7f0", "#c2410c", "#15803d"],
  },
  {
    id: "swiss-editorial",
    name: "NYC Municipal Grid",
    tagline: "Architectural monochrome with cobalt accents & razor-sharp legal typography",
    badge: "Modern Minimal",
    previewSwatches: ["#ffffff", "#1d4ed8", "#111827"],
  },
];
