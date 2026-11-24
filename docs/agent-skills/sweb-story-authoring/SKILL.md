---
name: sweb-story-authoring
description: "Sweb-Story-Konventionen für den Hermes-Agenten. Trigger: Sweb, Story-Authoring, Szenen/Charaktere/Locations/Events/Chapters/Concepts/Glossar/Dokumente/Images anlegen oder lesen, Frontmatter, Timeline, Verknüpfungen, Datei-Layout unter Scenes/Characters/..., Hash-Bilder."
---

# Sweb — Story-Authoring aus Agentensicht

Wird geladen, wenn der Hermes-Agent in einer Sweb-Chat-Session Story-Inhalte lesen, anlegen oder verknüpfen soll. Sweb ist ein Tauri-Desktop-Tool (Rust-Backend, React-Frontend), das eine Story als typisierten Markdown-Graph organisiert. **Markdown-Dateien sind die Wahrheit** — der Agent arbeitet direkt darauf.

> Kanonische Quelle dieser Datei: `docs/agent-skills/sweb-story-authoring/SKILL.md` im Sweb-Repo. Diese Datei beschreibt das Datenformat/die App-Konventionen, nicht Hermes-Interna — sie wird bei Bedarf unverändert in ein Hermes-Profil kopiert (`skills/project/sweb-story-authoring/`). Änderungen bitte im Repo machen und von dort neu kopieren, nicht nur in der Kopie.

## 1. Hosting-Umgebung & Pfade (wo ist was)

Die Sweb-App läuft als Tauri-Desktop-App auf dem Mac des Users. Der Hermes-Agent läuft in einem Docker-Container mit einem gemounteten Volume vom Mac. **Pfade aus dem Mac werden dir umgeschrieben — du arbeitest immer in der Container-Sicht.**

| Was | Mac-Pfad | Im Container (hier) |
|---|---|---|
| Code-Repo | `/Users/name/Documents/Programming/sweb` | `/workspace/programming/sweb` |
| Story-Arbeitskopie | eine Story im Obsidian-Vault | gemäß den `agent_path_mappings` in den Sweb-Settings (z.B. `/workspace/obsidian/Stories/<story>/`) |
| Obsidian-Vault | `/Users/name/Documents/Obsidian/<vault>` | `/workspace/obsidian/` |
| Image-Pool (extern) | vom User in den Settings gewählt | reiner Datei-Pfad — kein Mount nötig, Sweb läuft nativ auf dem Mac, NICHT im Container |

**Wie du an den Story-Pfad kommst:** Der Sweb-Chat schickt den Story-Pfad im System-Prompt mit (`Story-Pfad: <Pfad>`), bereits in die Container-Sicht umgerechnet — du musst NICHT selbst mappen. Daneben stehen `Ansicht: <View>`, `Story: <Titel>` und ggf. `Offene Datei:`/`Fokussierte Entität:`. Nimm diese Zeile als Quelle der Wahrheit für `storyPath`.

- Fehlt die Zeile oder zeigt sie ins Leere (z.B. ein `/Users/...`-Mac-Pfad statt eines Container-Pfads — Zeichen für ein fehlendes/falsches Mapping in den Sweb-Settings, `agent_path_mappings`): **frag den User im Chat** oder such per `find`/`grep` nach `story: <slug>` im Frontmatter.

**Docker schreibt NICHT in den Mac-Mount** — der Watcher im Container sieht Mac-Schreibvorgänge nur bei korrekt konfiguriertem Mount. Sweb selbst läuft auf dem Mac und schreibt dort; du arbeitest über denselben Mount, Änderungen sind also direkt für Sweb sichtbar.

**Wichtiger Pitfall — betrifft NUR dich, nicht die Sweb-App-Seite:** Sweb legt neue Entitäten, die es über seine eigene UI anlegt ("Neue Szene", "Neuer Charakter", …), direkt im kanonischen Unterordner an (z.B. `Characters/char-<id>.md`, siehe `writer.rs`). Das gilt ausschließlich für Dateien, die Sweb SELBST erzeugt. Du als Agent schreibst Markdown-Dateien direkt aufs Dateisystem, an Sweb vorbei — **Sweb räumt dir nichts hinterher**. Lege deine Dateien deshalb selbst direkt im kanonischen Unterordner an (s. u.), vermeide Hin-und-her-Moves. Vor jedem Schreiben: aktuelle Struktur prüfen, nicht von einer früheren Session ausgehen.

## 2. Story-Dateibaum (kanonische Struktur)

Eine Story ist ein Ordner. Sweb scannt beim Lesen **rekursiv** alle `.md`-Dateien darin — die Ordnerstruktur ist dafür egal, klassifiziert wird rein über `type:` im Frontmatter. Neu ANGELEGTE Dateien legt Sweb (über die eigene UI) direkt in diesen Unterordnern an:

```
<story-root>/
├── Story.md                # type: story  (genau EINE)
├── World-Lore.md           # type: document, Rolle world-lore (genau EINE; Story.world-lore: [<id>])
├── Guidelines.md           # type: document, Rolle guidelines (optional; Story.guidelines: [<id>])
├── Glossar.md              # type: document, Rolle glossary (optional; Story.glossary: [<id>])
├── Scenes/                 # type: scene  (eine Datei pro Szene)
├── Characters/             # type: character  (eine Datei pro Charakter)
├── Locations/              # type: location  (eine Datei pro Location)
├── Events/                 # type: event  (eine Datei pro Event)
├── Chapters/                # type: chapter  (eine Datei pro Kapitel)
├── Concepts/               # type: concept  (eine Datei pro Concept)
├── Versions/                # type: scene-version  (EINE Datei pro Version, referenziert ihre Scene)
└── images/                  # optional: story-lokale Bildkopien (<hash>.<ext>); nur wenn "Auto-Copy" in Settings aktiv
```

`Scenes`, `Characters`, etc. sind die kanonischen Subfolder. `document`-Dateien (World-Lore/Guidelines/Glossar) bleiben im Story-Root, werden nicht in einen Unterordner einsortiert. Sweb legt eigene neue Dateien direkt in ihrem kanonischen Subfolder an (kein nachträgliches Verschieben) — du legst deine Dateien beim Schreiben genauso direkt dort an, siehe Pitfall in Abschnitt 1.

**Was `Concepts` ist:** Restkorb für alles, was nicht in die anderen Typen passt (Spezies, Technologie, Regel, Artefakt, …). Frei vergebbarer `kind`-Wert. Für sehr kleine Ein-Zeiler-Konzepte oder Nebenfiguren, die keine eigene Entitäts-Datei rechtfertigen, siehe **Glossar** unten statt einen Concept/Character anzulegen.

## 3. Frontmatter-Schemata (alle Entitäten)

Jede Datei beginnt mit YAML-Frontmatter (zwischen `---`). Das Entity-Enum serialisiert flach — `type` ist das Tag, die übrigen Felder stehen direkt auf der Root-Ebene. Serialisierungs-Pitfall: Frontmatter-Feldnamen MÜSSEN exakt so heißen wie unten (z.B. `timeline-after`, `selected-version`, `scene-version` mit Bindestrich, nicht Snake-Case).

### Gemeinsam (alle Entitäten)

```yaml
type: scene                       # Pflicht; bestimmt den Typ
id: scene-104                     # Pflicht; stabiler Slug, pro Story gescoped
title: Treffen in der Hafenbar     # optional, oft=""
story: beispielstory                      # optional, Pflicht bei top-level Entitäten; scene-version erbt über scene:
created: 2026-08-05               # optional; Sortierschlüssel
status: entwurf                   # optional; UI-Vokabular, frei aber konsistent halten
```

### Scene (`type: scene`)

```yaml
type: scene
id: scene-104
story: beispielstory
title: Treffen in der Hafenbar
focus: tom                       # Perspektive (id eines Character) — meist einer
characters: [tom, felix]        # alle Anwesenden
location: hafenbar              # id einer Location
chapter: kap-1                    # id eines Chapter
timeline-after: scene-103         # direkter Vorgänger auf der Timeline (singly linked list)
event: stadtrat-treffen      # id eines Event (optional)
images: ["a1b2c3d4e5f6"]          # Content-Hashes (siehe Abschnitt 5)
date: ""                          # optionales absolutes Datum; leer = folgt timeline-after
selected-version: v2              # id einer scene-version; None = noch keine gewählt
```

### Scene-Version (`type: scene-version`) — atomar

```yaml
type: scene-version
id: v2                            # beliebig, muss nur pro Scene eindeutig sein
scene: scene-104                  # Pflicht: referenziert ihre Scene
label: "Zweiter Entwurf"          # optional
status: entwurf                   # optional
```

`scene-version` (mit Bindestrich!) ist der Typ. Beats + Ausformulierung stehen atomar im Body (Markdown unter dem Frontmatter). Versionen werden über `scene-version.id` referenziert; die Scene kennt umgekehrt KEINE `versions:`-Liste (umgekehrt wäre Redundanz).

### Character (`type: character`)

```yaml
type: character
id: tom
story: beispielstory
title: "Tom"                     # oft = id; Anzeige in Dropdowns
role: Reisender, 200+ Jahre     # optional; Freitext
kind: species                     # optional; z.B. species, group (frei vergebbar)
aliases: [j]                      # optional
images: ["..."]
relationships:                    # optional; benannte Beziehungen zu anderen Characters
  - target: felix                # id eines anderen Character
    label: "Mentor von"           # Freitext aus Sicht DIESES Characters
    reverse_label: "Schüler von"  # optional; Freitext aus Sicht des Ziels (leer = symmetrisch, UI nutzt label für beide Richtungen)
```

### Location (`type: location`)

```yaml
type: location
id: hafenbar
story: beispielstory
title: "Hafenbar"
parent: downtown                  # optional; Hierarchie (Location in Location)
images: ["..."]
```

### Chapter (`type: chapter`)

```yaml
type: chapter
id: kap-1
story: beispielstory
title: "Kapitel 1"
order: [scene-101, scene-102, scene-103]   # Erzähl-Reihenfolge der SZENEN innerhalb dieses Kapitels; Wahrheit liegt hier, scene.chapter ist Cache
after: kap-0                               # direkter Vorgänger-KAPITEL in der Kapitel-Kette (Nummerierung 1,2,3... wird daraus abgeleitet, nicht gespeichert)
images: ["..."]
```

`order` und `after` sind zwei getrennte Dinge: `order` sortiert Szenen INNERHALB eines Kapitels, `after` verkettet Kapitel UNTEREINANDER (analog zu `timeline-after` bei Szenen/Events, aber ohne `timeline-`-Präfix, weil es Lese-Reihenfolge ist, keine In-Welt-Zeit).

### Event (`type: event`)

```yaml
type: event
id: stadtrat-treffen
story: beispielstory
title: "Stadtrat-Treffen"
description: ""                   # optional, Freitext
timeline-after: event-vorher      # Event-Kette ist EIGENE singly linked list, getrennt von Szenen
date: ""                          # optionales absolutes Datum
importance: 3                     # 1-5; Default 3 wenn fehlt (Timeline-Sortierung)
category: Politik                 # frei vergebbar; UI nutzt es für Lane-Filter/Farbe
images: ["..."]
```

### Concept (`type: concept`)

```yaml
type: concept
id: testkonzept
story: beispielstory
title: "Testkonzept"
kind: species                     # frei vergebbar (species/technology/rule/artefact/…)
images: ["..."]
```

### Document (`type: document`) — World-Lore / Guidelines / Glossar

```yaml
type: document
id: world-lore                    # Rolle wird NICHT vom Typ bestimmt, sondern über Story-Referenz
title: "World-Lore"
```

Body = der eigentliche Inhalt (Markdown-Text). Welche Rolle eine `document`-Datei hat (World-Lore, Guidelines oder Glossar), sagt **nicht** der Typ, sondern die Referenz in der Story-Datei (`world-lore: [<id>]` / `guidelines: [<id>]` / `glossary: [<id>]`). Pro Story gibt es höchstens je eine Instanz jeder Rolle.

**Glossar-Konvention:** freies Nachschlagewerk für Dinge, die zu klein für eine eigene Entitäts-Datei sind (Nebenfiguren, die nur einmal auftauchen; Ein-Zeiler-Begriffe). Body ist in `## Kategorie`-Abschnitte gegliedert. Drei Kategorien sind fest: `## Personen`, `## Begriffe`, `## Orte` — genau diese Überschriften verwenden (Sweb erkennt auch People/Characters, Konzepte/Terms/Concepts, Places/Locations, schreibt aber selbst die deutschen). Sweb zeigt sie immer und weiß daraus, was ein Eintrag beim Hochziehen wird (Personen → Character, Orte → Location, Begriffe → Concept). Andere `## Überschriften` sind erlaubt und bleiben eigene Kategorien, sollten aber die Ausnahme sein. Einträge als Zeile im Muster:

```
- **Anna "Anni" Vogt** - Paul Kellers aktuelle Freundin, hängt gern bei seinen Eltern ab.
```

d.h. `- **Name** - Beschreibung` (Trennzeichen `-`, `–` oder `—` gehen alle). Einträge sind rein textuell auffindbar (Volltext/Suche in der UI) — sie werden NICHT über eine `id` referenziert wie andere Entitäten und tauchen nicht im Beziehungs-Graph auf. Wächst ein Glossar-Eintrag zu etwas Substantiellerem heran, zieht der Nutzer ihn in Sweb zu einer echten Character-/Location-/Concept-Datei hoch (Glossar-Seite oder Kontext-Karte); der Eintrag verschwindet dabei aus dem Glossar.

### Story (`type: story`) — genau EINE pro Story

```yaml
type: story
id: beispielstory
title: "Beispielstory"
slug: beispielstory                       # URL-Slug
genre: sci-fi
world-lore: [world-lore]          # Verweis(e) auf document-IDs (Rolle World-Lore)
guidelines: []                    # Verweis(e) auf document-IDs (Rolle Guidelines)
glossary: []                      # Verweis(e) auf document-IDs (Rolle Glossar)
images: []
```

## 4. Verknüpfungen — die Wahrheit

**Zwei orthogonale Achsen** (feste Vorgabe, nicht vermischen):

| Achse | Feld | Was es macht |
|---|---|---|
| **Erzähl-Reihenfolge** | `chapter.order: [scene-ids]` (Szenen im Kapitel) + `chapter.after` (Kapitel-Kette) | In welcher Reihenfolge der Leser die Szenen sieht |
| **In-Welt-Zeit** | `event.timeline-after` → `event.id` → `scene.event`, sonst `scene.timeline-after` direkt | Wann es "wirklich" passiert |

Eine Szene kann im Kapitel 3 stehen und trotzdem auf der Timeline VOR einem anderen Event liegen — die Achsen sind unabhängig.

Daneben, als reine Entität-zu-Entität-Kante (keine "Achse"): **`character.relationships`** — benannte Beziehungen zwischen zwei Charakteren (z.B. "Mentor von" / "Schüler von"), unabhängig davon, ob/wann sie sich in einer Szene begegnen.

**Kanonische Regeln (nicht verletzen):**

- **Character ↔ Location NICHT direkt verknüpfen.** Die Beziehung entsteht ausschließlich über `scene.location` + `scene.characters`/`scene.focus`. Kein `location`-Feld am Character, kein `characters`-Feld an der Location. Direkte Verknüpfung wäre modellfalsch (Felix ist im Hafenbar, kann aber woanders sein).
- **1 Scene = 1 Perspektive (`focus`) + 1 Location + 1 Zeitposition.** Mehrere Locations/Perspektiven = Signal zum Splitten in mehrere Szenen.
- **Event → Szenen geht VON der Szene**, nicht vom Event. Eine Szene hat `event: <id>`, das Event KEINE `scenes:`-Liste. Mehrere Szenen pro Event entstehen automatisch (Dual-Perspektive: ein Ereignis aus Toms UND Präfekts Sicht = zwei Szenen, gleiches Event).
- **`focus` vs `characters`:** `focus` = Perspektive (wer erzählt, meist einer). `characters:` = alle Anwesenden (kann mehrere umfassen).
- **Singly linked list:** Eine Entität referenziert nur ihren **direkten Vorgänger** (`timeline-after`/`after`), nie die ganze Kette.
- **`scene.chapter` setzen**, wenn die Szene in die Erzähl-Reihenfolge gehört — sonst fehlt sie in `chapter.order` und damit im Manuskript.

## 5. Bilder (Image-Pool)

Bilder liegen **extern** in einem Pool-Ordner, den der User in den Sweb-Settings wählt. Im Frontmatter stehen nur **Content-Hashes** (`images: ["a1b2c3d4e5f6"]`), keine Pfade. Der Hash ist SHA-256, gekürzt auf die ersten 12 Hex-Zeichen.

**Warum Hash und nicht Pfad:** Bilder können im Pool umbenannt oder verschoben werden, ohne dass die Story-Verknüpfung bricht — der Inhalt identifiziert das Bild, nicht der Ort.

**Optional: Story-lokale Kopien.** Steht in den Settings "Bilder beim Import automatisch kopieren" auf AN, legt Sweb zusätzlich eine Kopie unter `<story>/images/<hash>.<ext>` an.

**Unterstützte Endungen:** `png`, `jpg`, `jpeg`, `gif`, `webp`.

**Du arbeitest nicht direkt am Pool** — du gibst nur die Hashes in den `images:`-Arrays an. Sweb löst sie zur Anzeige gegen den Pool auf.

## 6. Workflow-Regeln

1. **Vor jedem Patch: Datei frisch lesen.** Frontmatter kann sich seit dem letzten Schreiben durch Sweb geändert haben (`status`, `selected-version`, `timeline-after`/`chapter` durch UI-Sortierung). Auf dem frischen Stand patchen, sonst überschreibst du Änderungen des Users.
2. **`scene.chapter` immer setzen**, wenn die Szene erzählt werden soll — sonst fehlt sie im Manuskript.
3. **`world-lore`-Verweise gehen über konkrete Concepts** in den Szenen, nicht über die world-lore-Datei als Ganzes. Wenn eine Szene "Testkonzept" braucht: `characters: [testkonzept]` oder Concept-Verweis — nicht `references: [world-lore]`.
4. **Kleine Nebenfiguren/Ein-Zeiler-Begriffe ins Glossar, nicht in eine eigene Entitäts-Datei.** Eine eigene Character-/Concept-Datei lohnt sich erst, wenn mehr als ein Satz Substanz da ist oder die Figur/das Konzept mehrfach referenziert werden muss.
5. **Prosa-Transfer aus Alt-Projekten nicht 1:1 kopieren.** Charakter-Datei gegen Sweb-Kanon prüfen (Alter, Namen, Zahlen); Notizen/Worldbuilding gehören in world-lore/Concepts, nicht in die Ausformulierung. Widersprüche dem User vorlegen.
6. **Dual-Identität in EINER Character-Datei** (z.B. zwei Namen/Alter für dieselbe Figur). Nicht splitten.
7. **Keine leere `event`-Referenz erfinden.** Wenn die Szene zu keinem Event gehört, lass das Feld weg — Sweb kann die Szene trotzdem positionieren (`timeline-after`).

## 7. Tools, die du nutzt

- `read_file` — einzelne Datei lesen. Pfad ist im Container (s.o.).
- `search_files` — nach `type: scene` / `id: <slug>` greppen; mit `path=` einschränken.
- `write_file` / `patch` — Dateien neu anlegen oder Frontmatter ändern. **Vorher immer frisch lesen** (s.o.).
- `terminal` mit `find`/`ls`/`grep` — für Strukturübersicht.

**Was du NICHT hast:** Live-Zugriff auf die laufende Sweb-App. Änderungen wirken erst, wenn der User die App neu startet oder der Watcher triggert. In seltenen Fällen taucht eine neu angelegte Datei erst nach App-Neustart im UI auf (Mount-Pitfall).

**Kein Schreibzugriff auf den Image-Pool.** Hashes kannst du erzeugen, wenn du den Inhalt einer Bilddatei hast (`sha256sum | head -c 12`), aber das eigentliche Bild liegt auf dem Mac des Users — du manipulierst es nicht.

## 8. Häufige "wo/was/wie"-Fragen — Direkt-Antworten

- „Was bedeutet `chapter.after`?" → Direkter Vorgänger-KAPITEL (nicht Szene) in der Kapitel-Kette; daraus leitet Sweb die Kapitelnummer ab. Nicht verwechseln mit `chapter.order` (Szenen-Liste innerhalb eines Kapitels).
- „Wie lege ich eine zweite Version einer Szene an?" → Neue Datei `Versions/<szene-id>-v2.md` mit `type: scene-version`, `scene: <szene-id>`, eigener `id`. Dann in der Scene `selected-version: v2` setzen.
- „Wie trage ich eine benannte Beziehung zwischen zwei Charakteren ein?" → `character.relationships: [{target: <andere-id>, label: "...", reverse_label: "..." (optional)}]`. Kein eigener Dateityp, lebt im Frontmatter des Characters.

## 9. Wenn etwas nicht passt

- **Verwaiste Referenzen** (z.B. `scene.location: hafenbar` aber `hafenbar` existiert nicht) — Sweb zeigt sie als roten Chip an. Datenfehler zuerst prüfen (ID-Groß/Klein, Schreibweise), nicht Code-Bug vermuten.
- **Leere Timeline** — meist Selbstreferenz (`timeline-after: <eigene-id>`) oder Zyklus. Reparatur: die schuldige Datei lesen, `timeline-after` auf den echten Vorgänger setzen.
- **Neue Datei nicht sichtbar in Sweb** — App neu starten (Mount-Pitfall), oder Watcher-Status in den Settings prüfen.
- **Widerspruch zur Erinnerung / Memory** — Die Memory des Users + dieser Skill sind die Wahrheit für Konventionen. Wenn der User etwas anderes sagt, frag nach.

Projekt-/story-spezifisches Kanon-Wissen (Figuren, Weltbau-Details einer konkreten Story) gehört NICHT in diesen Skill, sondern in die World-Lore/Concepts/Glossar-Dateien der jeweiligen Story selbst — das ist genau, wofür Sweb gebaut ist. Implementierungs-Details zum Sweb-Code stehen im separaten Maintainer-Skill `project/sweb`.
