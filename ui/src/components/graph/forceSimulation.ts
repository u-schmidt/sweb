/** forceSimulation — kleiner, abhängigkeitsfreier Kräfte-Layout-Algorithmus
 *  (Fruchterman-Reingold-artig: Knoten stoßen sich ab, Kanten ziehen an,
 *  eine schwache Zentrierkraft hält alles im Bild). Bewusst selbst
 *  geschrieben statt z.B. d3-force — Sweb hat bisher konsequent auf neue
 *  Abhängigkeiten verzichtet, wenn sich das Problem selbst gut fassen lässt
 *  (siehe today_iso()/civil_from_days() in writer.rs für dieselbe Abwägung).
 *
 *  Reine Berechnung, kein React — GraphView.tsx treibt die Simulation über
 *  requestAnimationFrame an und liest x/y für das Rendering aus. */

export interface SimNode {
  id: string;
  type: string;
  title: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  // Während des Ziehens (oder danach, wenn der Nutzer die Position bewusst
  // fixiert hat) überspringt die Simulation die Physik für diesen Knoten.
  fx: number | null;
  fy: number | null;
  degree: number;
}

export interface SimEdge {
  from: string;
  to: string;
  kind: string;
  label?: string;
  reverse_label?: string;
}

// Abklingende "Temperatur" der Simulation: startet heiß (viel Bewegung),
// kühlt pro Tick ab, bis sie sich praktisch nicht mehr bewegt — dann stoppt
// die RAF-Schleife in GraphView von selbst (kein Dauerlauf im Hintergrund).
export const ALPHA_DECAY = 0.02;
export const ALPHA_MIN = 0.01;
export const ALPHA_ON_INTERACTION = 0.35; // "Aufheizen" beim Ziehen eines Knotens

const REPULSION = 9000;
const LINK_DISTANCE = 130;
const LINK_STRENGTH = 0.1;
const CENTER_STRENGTH = 0.015;
const DAMPING = 0.86;

// Führt einen Simulationsschritt aus (mutiert `nodes` in place — dieselben
// Objekte, aus denen GraphView beim Rendern x/y liest).
export function tick(nodes: SimNode[], edges: SimEdge[], width: number, height: number, alpha: number) {
  // Abstoßung: jedes Knotenpaar (naiv O(n²) — für Sweb-Storygrößen
  // [Dutzende bis niedrige Hunderte Entitäten] unproblematisch).
  for (let i = 0; i < nodes.length; i++) {
    const a = nodes[i];
    for (let j = i + 1; j < nodes.length; j++) {
      const b = nodes[j];
      let dx = a.x - b.x;
      let dy = a.y - b.y;
      let distSq = dx * dx + dy * dy;
      if (distSq < 0.01) {
        dx = Math.random() - 0.5;
        dy = Math.random() - 0.5;
        distSq = dx * dx + dy * dy;
      }
      const dist = Math.sqrt(distSq);
      const force = (REPULSION * alpha) / distSq;
      const fx = (dx / dist) * force;
      const fy = (dy / dist) * force;
      if (a.fx === null) {
        a.vx += fx;
        a.vy += fy;
      }
      if (b.fx === null) {
        b.vx -= fx;
        b.vy -= fy;
      }
    }
  }

  // Anziehung entlang der Kanten (Hooke'sches Gesetz Richtung LINK_DISTANCE).
  const byId = new Map(nodes.map((n) => [n.id, n]));
  for (const e of edges) {
    const a = byId.get(e.from);
    const b = byId.get(e.to);
    if (!a || !b) continue;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dist = Math.sqrt(dx * dx + dy * dy) || 0.01;
    const displacement = dist - LINK_DISTANCE;
    const force = LINK_STRENGTH * displacement * alpha;
    const fx = (dx / dist) * force;
    const fy = (dy / dist) * force;
    if (a.fx === null) {
      a.vx += fx;
      a.vy += fy;
    }
    if (b.fx === null) {
      b.vx -= fx;
      b.vy -= fy;
    }
  }

  // Zentrierung: schwache Kraft Richtung Mitte, damit nichts abdriftet.
  const cx = width / 2;
  const cy = height / 2;
  for (const n of nodes) {
    if (n.fx !== null) continue;
    n.vx += (cx - n.x) * CENTER_STRENGTH * alpha;
    n.vy += (cy - n.y) * CENTER_STRENGTH * alpha;
  }

  // Integration + Dämpfung.
  for (const n of nodes) {
    if (n.fx !== null) {
      n.x = n.fx;
      n.y = n.fy ?? n.y;
      n.vx = 0;
      n.vy = 0;
      continue;
    }
    n.vx *= DAMPING;
    n.vy *= DAMPING;
    n.x += n.vx;
    n.y += n.vy;
  }
}
