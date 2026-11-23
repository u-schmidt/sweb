/** entityMeta — zentrale Zuordnung Entitätstyp -> Label/Icon/Farbe/Sicht.
 *  War als TYPE_META in StoryPage.tsx dupliziert; jetzt eine gemeinsame
 *  Quelle.
 *
 *  Behebt nebenbei eine Inkonsistenz: die alte StoryPage-Tabelle nutzte für
 *  "concept" das GitBranch-Icon (Kopierfehler), obwohl die Sidebar dafür
 *  Lightbulb zeigt. Hier: Lightbulb, wie in der Sidebar. */

import {
  BookOpen,
  Map,
  Users,
  MapPin,
  CalendarClock,
  Lightbulb,
  type LucideIcon,
} from "lucide-react";

export interface EntityTypeMeta {
  label: string; // Plural, für Übersichten (z.B. "Charaktere")
  singular: string; // z.B. "Charakter" — für Stellen, an denen der Plural falsch klänge
  icon: LucideIcon;
  color: string; // Tailwind text-*-Klasse
  view: string; // Sidebar-Sicht, in die "Öffnen" navigieren soll
}

export const ENTITY_TYPE_META: Record<string, EntityTypeMeta> = {
  scene: { label: "Szenen", singular: "Szene", icon: BookOpen, color: "text-blue-400", view: "scenes" },
  character: { label: "Charaktere", singular: "Charakter", icon: Users, color: "text-amber-400", view: "characters" },
  location: { label: "Orte", singular: "Ort", icon: MapPin, color: "text-rose-400", view: "locations" },
  chapter: { label: "Kapitel", singular: "Kapitel", icon: Map, color: "text-purple-400", view: "chapters" },
  event: { label: "Events", singular: "Event", icon: CalendarClock, color: "text-emerald-400", view: "timeline" },
  concept: { label: "Konzepte", singular: "Konzept", icon: Lightbulb, color: "text-ink-secondary", view: "concepts" },
};
