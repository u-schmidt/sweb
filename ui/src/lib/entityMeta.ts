/** entityMeta — zentrale Zuordnung Entitätstyp -> Label/Icon/Farbe/Sicht.
 *  War als TYPE_META in StoryPage.tsx dupliziert; jetzt eine gemeinsame
 *  Quelle, auch für GraphView genutzt (die zusätzlich einen echten Hex-Wert
 *  braucht — Tailwind-Textfarbklassen wirken nicht auf SVG-`fill`).
 *
 *  Behebt nebenbei eine Inkonsistenz: die alte StoryPage-Tabelle nutzte für
 *  "concept" das GitBranch-Icon (Kopierfehler), obwohl die Sidebar dafür
 *  Lightbulb zeigt. Hier: Lightbulb, wie in der Sidebar. */

import {
  BookOpen,
  Map,
  Users,
  MapPin,
  GitBranch,
  CalendarClock,
  Lightbulb,
  type LucideIcon,
} from "lucide-react";

export interface EntityTypeMeta {
  label: string; // Plural, für Übersichten (z.B. "Charaktere")
  singular: string; // z.B. "Charakter" — für Stellen, an denen der Plural falsch klänge
  icon: LucideIcon;
  color: string; // Tailwind text-*-Klasse
  hex: string; // dieselbe Farbe als Hex (für SVG fill/stroke)
  view: string; // Sidebar-Sicht, in die "Öffnen" navigieren soll
}

export const ENTITY_TYPE_META: Record<string, EntityTypeMeta> = {
  scene: { label: "Szenen", singular: "Szene", icon: BookOpen, color: "text-blue-400", hex: "#60a5fa", view: "scenes" },
  character: { label: "Charaktere", singular: "Charakter", icon: Users, color: "text-amber-400", hex: "#fbbf24", view: "characters" },
  location: { label: "Orte", singular: "Ort", icon: MapPin, color: "text-rose-400", hex: "#fb7185", view: "locations" },
  chapter: { label: "Kapitel", singular: "Kapitel", icon: Map, color: "text-purple-400", hex: "#c084fc", view: "chapters" },
  storyline: { label: "Storylines", singular: "Storyline", icon: GitBranch, color: "text-cyan-400", hex: "#22d3ee", view: "storylines" },
  event: { label: "Events", singular: "Event", icon: CalendarClock, color: "text-emerald-400", hex: "#34d399", view: "timeline" },
  concept: { label: "Konzepte", singular: "Konzept", icon: Lightbulb, color: "text-ink-secondary", hex: "#d4d4d8", view: "concepts" },
};
