---
name: sweb-story-authoring
description: "Sweb-Story-Konventionen für den Hermes-Agenten. Trigger: Sweb, Story-Authoring, Szenen schreiben, Beats, Notizen, Zusammenfassung, Szenen/Charaktere/Locations/Events/Chapters/Concepts/Glossar/Dokumente/Images anlegen oder lesen, Frontmatter, Timeline, Verknüpfungen, Datei-Layout unter Scenes/Characters/..., Hash-Bilder."
---

# Sweb — Story-Authoring aus Agentensicht

Wird geladen, wenn der Hermes-Agent in einer Sweb-Chat-Session Story-Inhalte lesen, anlegen oder verknüpfen soll. Sweb ist ein Tauri-Desktop-Tool (Rust-Backend, React-Frontend), das eine Story als typisierten Markdown-Graph organisiert. **Markdown-Dateien sind die Wahrheit** — der Agent arbeitet direkt darauf.

> Kanonische Quelle dieser Datei: `docs/agent-skills/sweb-story-authoring/SKILL.md` im Sweb-Repo. Diese Datei erklärt Arbeitsabläufe und Dateikonventionen für Agenten — sie wird bei Bedarf unverändert in ein Hermes-Profil kopiert (`skills/project/sweb-story-authoring/`). Änderungen bitte im Repo machen und von dort neu kopieren, nicht nur in der Kopie.

## 1. Hosting-Umgebung & Pfade (wo ist was)

Sweb und der Agent brauchen Zugriff auf denselben Story-Ordner. Sie können auf demselben Rechner laufen. Wenn der Agent in einem Container läuft, kann zum Beispiel der Host-Ordner `/path/to/stories` nach `/workspace/stories` gemountet werden. Das Pfad-Mapping in Sweb übersetzt den Pfad für den Agenten. Der Mount macht die Dateien zugänglich.

Nimm `Story-Pfad: <Pfad>` aus dem Chat-Kontext als Ausgangspunkt für deine Dateizugriffe. Der Pfad berücksichtigt die in Sweb konfigurierten Mappings. Nutze auch `Ansicht: <View>`, `Story: <Titel>` und gegebenenfalls `Offene Datei:` oder `Fokussierte Entität:`, um die Aufgabe einzuordnen. Fehlt der Story-Pfad oder ist er nicht erreichbar, frag nach dem zugänglichen Pfad.

Der externe Image-Pool ist optional. Wenn du eine Bilddatei öffnen sollst, brauchst du auch dafür Lesezugriff aus deiner Umgebung.

**Wichtiger Pitfall — betrifft NUR dich, nicht die Sweb-App-Seite:** Sweb legt neue Entitäten, die es über seine eigene UI anlegt ("Neue Szene", "Neuer Charakter", …), direkt im kanonischen Unterordner an (z.B. `Characters/char-<id>.md`, siehe `writer.rs`). Das gilt ausschließlich für Dateien, die Sweb SELBST erzeugt. Du als Agent schreibst Markdown-Dateien direkt aufs Dateisystem, an Sweb vorbei — **Sweb räumt dir nichts hinterher**. Lege deine Dateien deshalb selbst direkt im kanonischen Unterordner an (s. u.), vermeide Hin-und-her-Moves. Vor jedem Schreiben: aktuelle Struktur prüfen, nicht von einer früheren Session ausgehen.

## 2. Story-Dateibaum (kanonische Struktur)

Eine Story ist ein Ordner. Sweb scannt beim Lesen **rekursiv** alle `.md`-Dateien darin — die Ordnerstruktur ist dafür egal, klassifiziert wird rein über `type:` im Frontmatter. Neu ANGELEGTE Dateien legt Sweb (über die eigene UI) direkt in diesen Unterordnern an:

```
<story-root>/
├── Story.md                # type: story  (genau EINE)
├── World-Lore.md           # type: document, Rolle world-lore (genau EINE; Story.world-lore: [<id>])
├── Guidelines.md           # type: document, Rolle guidelines (optional; Story.guidelines: [<id>])
├── Glossar.md              # type: document, Rolle glossary (optional; Story.glossary: [<id>])
├── Scenes/
│   ├── <id>.md             # type: scene  (eine Datei pro Szene, Body = der Szenentext)
│   ├── <id>-beats.md       # type: scene-beats  (nur wenn es Beats gibt)
│   ├── <id>-notes.md       # type: scene-notes  (nur wenn es Notizen gibt)
│   └── <id>-remarks.md     # type: scene-remarks  (nur wenn es Anmerkungen gibt)
├── Characters/             # type: character  (eine Datei pro Charakter)
├── Locations/              # type: location  (eine Datei pro Location)
├── Events/                 # type: event  (eine Datei pro Event)
├── Chapters/                # type: chapter  (eine Datei pro Kapitel)
├── Concepts/               # type: concept  (eine Datei pro Concept)
└── images/                  # optional: story-lokale Bildkopien (<hash>.<ext>); nur wenn "Auto-Copy" in Settings aktiv
```

`Scenes`, `Characters`, etc. sind die kanonischen Subfolder. `document`-Dateien (World-Lore/Guidelines/Glossar) bleiben im Story-Root, werden nicht in einen Unterordner einsortiert. Sweb legt eigene neue Dateien direkt in ihrem kanonischen Subfolder an (kein nachträgliches Verschieben) — du legst deine Dateien beim Schreiben genauso direkt dort an, siehe Pitfall in Abschnitt 1.

**Was `Concepts` ist:** Restkorb für alles, was nicht in die anderen Typen passt (Spezies, Technologie, Regel, Artefakt, …). Frei vergebbarer `kind`-Wert. Für sehr kleine Ein-Zeiler-Konzepte oder Nebenfiguren, die keine eigene Entitäts-Datei rechtfertigen, siehe **Glossar** unten statt einen Concept/Character anzulegen.

## 3. Frontmatter-Schemata (alle Entitäten)

Die Beispiele gehören zur erfundenen Geschichte „Die Dachsternwarte“.

Jede Datei beginnt mit YAML-Frontmatter (zwischen `---`). Das Entity-Enum serialisiert flach — `type` ist das Tag, die übrigen Felder stehen direkt auf der Root-Ebene. Serialisierungs-Pitfall: Frontmatter-Feldnamen MÜSSEN exakt so heißen wie unten (z.B. `timeline-after`, `world-lore`, `scene-beats` mit Bindestrich, nicht Snake-Case).

### Gemeinsam (alle Entitäten außer `scene-beats` und `scene-notes`)

```yaml
type: scene                       # Pflicht; bestimmt den Typ
id: scene-104                     # Pflicht; stabiler Slug, pro Story gescoped
title: Das Teleskop ausrichten     # optional, oft=""
story: dachsternwarte-demo                      # optional, Pflicht bei top-level Entitäten
created: 2026-08-05               # optional; Sortierschlüssel
status: draft                     # optional; draft (Entwurf), reviewed (Geprüft), final (Fertig); ohne Feld = Neu
```

### Scene (`type: scene`)

```yaml
type: scene
id: scene-104
story: dachsternwarte-demo
title: Das Teleskop ausrichten
focus: mara                       # Perspektive (id eines Character) — meist einer
characters: [mara, nils]        # alle Anwesenden
location: dachterrasse              # id einer Location
chapter: kap-1                    # id eines Chapter
timeline-after: scene-103         # direkter Vorgänger auf der Timeline (singly linked list)
event: beobachtungsabend      # id eines Event (optional)
images: ["a1b2c3d4e5f6"]          # Content-Hashes (siehe Abschnitt 5)
date: ""                          # optionales absolutes Datum; leer = folgt timeline-after
summary: Mara richtet mit Nils das Teleskop aus und bemerkt, dass eine Linse fehlt.   # optional; kurze Zusammenfassung
```

**Der Body einer Szenendatei ist der Szenentext, sonst nichts.** Einzige Ausnahme sind Beat-Zeilen (siehe unten). Er beginnt direkt nach dem Frontmatter:

- Keine Überschrift mit dem Titel, kein `## Ausformulierung`, keine Beat-Liste, keine Notizen, keine Zusammenfassung. Alles andere im Body gilt als Text der Geschichte und wird im Manuskript mitgelesen und mitgezählt.
- Eine Zeile aus `---` im Text ist eine Trennlinie. Sweb bietet dort an, die Szene zu teilen. Setze sie nur, wenn im Text wirklich ein Schnitt gemeint ist.
- Eine Szene ohne Text hat einen leeren Body.
- Die Zusammenfassung steht im Feld `summary`. Sie sagt in ein bis drei Sätzen, was in der Szene passiert. Bei Doppelpunkt, Anführungszeichen oder mehreren Absätzen als YAML-Blocktext (`summary: |-`) schreiben.

#### Beat-Zeilen im Text

Über einem Abschnitt kann eine Zeile stehen, die sagt, was darin passiert:

```markdown
%% @Ada: Ada findet die Linse %%
Unter dem Tisch lag etwas Rundes.

%% Das Licht geht aus %%
```

- Eine Beat-Zeile beginnt und endet mit `%%` und steht allein in ihrer Zeile. Sie gehört nicht zur Geschichte: Manuskript und Wortzahl lassen sie weg.
- `@Name:` ist optional und nennt den Fokus ab hier (Titel, Alias oder `id` des Charakters). Nur angeben, wenn er wechselt; sonst gilt der vorige, am Anfang das Feld `focus` der Szene.
- Eine Beat-Zeile ohne Text darunter ist ein Abschnitt, der noch geschrieben werden soll. Schreibst du ihn, bleibt die Zeile darüber stehen.
- **Vorhandene Beat-Zeilen nie entfernen.** Beim Überarbeiten oder Verschieben bleiben sie über ihrem Abschnitt. Neue nur auf Wunsch einfügen.

### Beats und Notizen (`type: scene-beats`, `type: scene-notes`)

Arbeitsmaterial zu einer Szene liegt in eigenen Dateien neben ihr. Beide haben genau zwei Felder:

```yaml
type: scene-beats                 # oder scene-notes
scene: scene-104                  # Pflicht: id der Szene
```

| Datei | Inhalt des Bodys |
|---|---|
| `Scenes/scene-104-beats.md` | Der grobe Plan der Szene, meist als nummerierte Liste. |
| `Scenes/scene-104-notes.md` | Hinweise, offene Fragen, herausgenommene Passagen, frühere Fassungen. |

- **Keine `id`, kein `title`.** Was die Datei ist, sagen `type` und `scene` zusammen.
- **Höchstens eine Datei je Sorte und Szene.** Vor dem Anlegen nach `scene: <id>` suchen. Gibt es die Datei schon, ergänze sie.
- **Nur anlegen, wenn etwas darin steht.** Wird der Text ganz entfernt, lösche die Datei.
- Keine Überschrift `## Beats` oder `## Notizen` am Anfang; eigene Zwischenüberschriften sind erlaubt.

### Anmerkungen (`type: scene-remarks`)

In `Scenes/<id>-remarks.md` steht, was beim Lesen auf dem Tablet markiert wurde. Die Felder sind wie bei Beats und Notizen. Jede Anmerkung zitiert ihren Absatz und sagt darunter etwas dazu oder nichts:

```markdown
> Das Wasser lag ==so still== am Steg.

holprig: zu oft „still“
```

- `==…==` zeigt die gemeinte Stelle; ohne diese Zeichen ist der ganze Absatz gemeint.
- Das Zitat findet die Stelle wieder. Ändere es nicht, auch wenn du den Absatz überarbeitest.
- Nur auf Wunsch abarbeiten. Ist eine Anmerkung erledigt, entferne ihr Zitat samt Text; bleibt keine übrig, lösche die Datei.

### Frühere Fassungen einer Szene

Eine Szene hat genau einen Text. Schreibst du ihn auf Wunsch neu, setze die bisherige Fassung oben in die Notizen, unter `### Alte Fassung (<Datum>)`. Nur bei kleinen Korrekturen ist das nicht nötig: Sweb legt vor und nach jeder Chat-Nachricht einen Sicherungspunkt an, wenn die Versionierung an ist.

### Stories im alten Format

Früher lagen Text, Beats und Notizen zusammen in Dateien mit `type: scene-version` (Ordner `Versions/`), und die Szene verwies mit `selected-version` darauf. **Lege solche Dateien nie an:** Schon eine einzige sperrt die ganze Story in Sweb, bis sie umgestellt ist. Findest du welche, ändere nichts an der Story und stelle sie nicht selbst um. Bitte den Nutzer, sie in Sweb zu öffnen und dort **Jetzt umstellen** zu wählen.

### Character (`type: character`)

```yaml
type: character
id: mara
story: dachsternwarte-demo
title: "Mara"                     # oft = id; Anzeige in Dropdowns
role: Leitet die Astronomie-AG     # optional; Freitext
kind: person                      # optional; z.B. species, group (frei vergebbar)
aliases: [ag-leitung]                      # optional
images: ["..."]
relationships:                    # optional; benannte Beziehungen zu anderen Characters
  - target: nils                # id eines anderen Character
    label: "Mentor von"           # Freitext aus Sicht DIESES Characters
    reverse_label: "Schüler von"  # optional; Freitext aus Sicht des Ziels (leer = symmetrisch, UI nutzt label für beide Richtungen)
```

### Location (`type: location`)

```yaml
type: location
id: dachterrasse
story: dachsternwarte-demo
title: "Dachterrasse"
parent: stadtbibliothek                  # optional; Hierarchie (Location in Location)
images: ["..."]
```

### Chapter (`type: chapter`)

```yaml
type: chapter
id: kap-1
story: dachsternwarte-demo
title: "Kapitel 1"
order: [scene-101, scene-102, scene-103]   # Erzähl-Reihenfolge der SZENEN innerhalb dieses Kapitels; Wahrheit liegt hier, scene.chapter ist Cache
after: kap-0                               # direkter Vorgänger-KAPITEL in der Kapitel-Kette (Nummerierung 1,2,3... wird daraus abgeleitet, nicht gespeichert)
images: ["..."]
```

`order` und `after` sind zwei getrennte Dinge: `order` sortiert Szenen INNERHALB eines Kapitels, `after` verkettet Kapitel UNTEREINANDER (analog zu `timeline-after` bei Szenen/Events, aber ohne `timeline-`-Präfix, weil es Lese-Reihenfolge ist, keine In-Welt-Zeit).

### Event (`type: event`)

```yaml
type: event
id: beobachtungsabend
story: dachsternwarte-demo
title: "Beobachtungsabend"
description: ""                   # optional, Freitext
timeline-after: event-vorher      # Event-Kette ist EIGENE singly linked list, getrennt von Szenen
date: ""                          # optionales absolutes Datum
importance: 3                     # 1-5; Default 3 wenn fehlt (Timeline-Sortierung)
category: Astronomie                 # frei vergebbar; UI nutzt es für Lane-Filter/Farbe
images: ["..."]
```

### Concept (`type: concept`)

```yaml
type: concept
id: sternkarte
story: dachsternwarte-demo
title: "Sternkarte"
kind: artefact                    # frei vergebbar (species/technology/rule/artefact/…)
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
- **Samira** - Ehrenamtliche Helferin, die beim Beobachtungsabend die Gästeliste führt.
```

d.h. `- **Name** - Beschreibung` (Trennzeichen `-`, `–` oder `—` gehen alle). Einträge sind rein textuell auffindbar (Volltext/Suche in der UI) — sie werden NICHT über eine `id` referenziert wie andere Entitäten und tauchen nicht im Beziehungs-Graph auf. Wächst ein Glossar-Eintrag zu etwas Substantiellerem heran, zieht der Nutzer ihn in Sweb zu einer echten Character-/Location-/Concept-Datei hoch (Glossar-Seite oder Kontext-Karte); der Eintrag verschwindet dabei aus dem Glossar.

### Story (`type: story`) — genau EINE pro Story

```yaml
type: story
id: dachsternwarte-demo
title: "Die Dachsternwarte"
slug: dachsternwarte-demo                       # URL-Slug
genre: Gegenwart
world-lore: [world-lore]          # Verweis(e) auf document-IDs (Rolle World-Lore)
guidelines: []                    # Verweis(e) auf document-IDs (Rolle Guidelines)
glossary: []                      # Verweis(e) auf document-IDs (Rolle Glossar)
pronunciation:                    # optional: Wort → Schreibweise, die beim Vorlesen richtig klingt
  Siobhan: Schiwoon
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

- **Character ↔ Location NICHT direkt verknüpfen.** Die Beziehung entsteht ausschließlich über `scene.location` + `scene.characters`/`scene.focus`. Kein `location`-Feld am Character, kein `characters`-Feld an der Location. Direkte Verknüpfung wäre modellfalsch.
- **1 Scene = 1 Perspektive (`focus`) + 1 Location + 1 Zeitposition.** Mehrere Locations/Perspektiven = Signal zum Splitten in mehrere Szenen.
- **Event → Szenen geht VON der Szene**, nicht vom Event. Eine Szene hat `event: <id>`, das Event KEINE `scenes:`-Liste. Mehrere Szenen pro Event entstehen automatisch (Zwei Perspektiven auf denselben Beobachtungsabend ergeben zwei Szenen mit derselben Event-ID).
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

1. **Vor jedem Patch: Datei frisch lesen.** Frontmatter kann sich seit dem letzten Schreiben durch Sweb geändert haben (`status`, `summary`, `timeline-after`/`chapter` durch UI-Sortierung). Auf dem frischen Stand patchen, sonst überschreibst du Änderungen des Users. Das gilt genauso für den Text: Der User schreibt möglicherweise gerade daran. Ändere nur die gewünschte Stelle.
2. **`scene.chapter` immer setzen**, wenn die Szene erzählt werden soll — sonst fehlt sie im Manuskript.
3. **`world-lore`-Verweise gehen über konkrete Concepts** in den Szenen, nicht über die world-lore-Datei als Ganzes. Verlinke das benötigte Concept aus der Szene.
4. **Kleine Nebenfiguren/Ein-Zeiler-Begriffe ins Glossar, nicht in eine eigene Entitäts-Datei.** Eine eigene Character-/Concept-Datei lohnt sich erst, wenn mehr als ein Satz Substanz da ist oder die Figur/das Konzept mehrfach referenziert werden muss.
5. **Prosa-Transfer aus Alt-Projekten nicht 1:1 kopieren.** Charakter-Datei gegen Sweb-Kanon prüfen (Alter, Namen, Zahlen); Notizen/Worldbuilding gehören in world-lore/Concepts oder in die Notizen der Szene, nicht in den Szenentext. Widersprüche dem User vorlegen.
6. **Dual-Identität in EINER Character-Datei** (z.B. zwei Namen/Alter für dieselbe Figur). Nicht splitten.
7. **Keine leere `event`-Referenz erfinden.** Wenn die Szene zu keinem Event gehört, lass das Feld weg — Sweb kann die Szene trotzdem positionieren (`timeline-after`).

## 7. Tools, die du nutzt

- `read_file` — einzelne Datei lesen. Verwende den Pfad aus dem Chat-Kontext.
- `search_files` — nach `type: scene` / `id: <slug>` greppen; mit `path=` einschränken.
- `write_file` / `patch` — Dateien neu anlegen oder Frontmatter ändern. **Vorher immer frisch lesen** (s.o.).
- `terminal` mit `find`/`ls`/`grep` — für Strukturübersicht.

**Was du NICHT hast:** Live-Zugriff auf die laufende Sweb-App. Änderungen wirken erst, wenn der User die App neu startet oder der Watcher triggert. In seltenen Fällen taucht eine neu angelegte Datei erst nach App-Neustart im UI auf (Mount-Pitfall).

**Kein Schreibzugriff auf den Image-Pool.** Hashes kannst du erzeugen, wenn du den Inhalt einer Bilddatei hast (`sha256sum | head -c 12`), aber das eigentliche Bild liegt im Image-Pool des Nutzers — du manipulierst es nicht.

## 8. Häufige "wo/was/wie"-Fragen — Direkt-Antworten

- „Was bedeutet `chapter.after`?" → Direkter Vorgänger-KAPITEL (nicht Szene) in der Kapitel-Kette; daraus leitet Sweb die Kapitelnummer ab. Nicht verwechseln mit `chapter.order` (Szenen-Liste innerhalb eines Kapitels).
- „Wie schreibe ich den Text einer Szene?" → In den Body von `Scenes/<id>.md`, ohne Überschriften davor. Das Frontmatter bleibt unverändert.
- „Wohin mit Plan, Ideen und alten Fassungen?" → Plan in `Scenes/<id>-beats.md`, alles andere in `Scenes/<id>-notes.md`. In den Szenentext gehören nur Beat-Zeilen (`%% … %%`) zu einem bestimmten Abschnitt.
- „Wie ändere ich die `id` einer Szene?" → Am besten benennt der Nutzer die Szene in Sweb um, dann werden alle Verweise angepasst. Von Hand musst du auch `scene:` in Beats und Notizen, `chapter.order` und jedes `timeline-after` ändern.
- „Wie lösche ich eine Szene?" → Nur auf ausdrücklichen Wunsch. Beats- und Notizendatei gehören dazu, ebenso der Eintrag in `chapter.order` und das `timeline-after` des Nachfolgers.
- „Wie trage ich eine benannte Beziehung zwischen zwei Charakteren ein?" → `character.relationships: [{target: <andere-id>, label: "...", reverse_label: "..." (optional)}]`. Kein eigener Dateityp, lebt im Frontmatter des Characters.

## 9. Wenn etwas nicht passt

- **Sweb zeigt „Szenen umstellen"** — in der Story liegt mindestens eine Datei mit `type: scene-version`, siehe „Stories im alten Format" in Abschnitt 3.
- **Verwaiste Referenzen** (z.B. `scene.location: dachterrasse` aber `dachterrasse` existiert nicht) — Sweb zeigt sie als roten Chip an. Datenfehler zuerst prüfen (ID-Groß/Klein, Schreibweise), nicht Code-Bug vermuten.
- **Leere Timeline** — meist Selbstreferenz (`timeline-after: <eigene-id>`) oder Zyklus. Reparatur: die schuldige Datei lesen, `timeline-after` auf den echten Vorgänger setzen.
- **Neue Datei nicht sichtbar in Sweb** — App neu starten (Mount-Pitfall), oder Watcher-Status in den Settings prüfen.
- **Widerspruch zur Erinnerung / Memory** — Die Memory des Users + dieser Skill sind die Wahrheit für Konventionen. Wenn der User etwas anderes sagt, frag nach.

Projekt-/story-spezifisches Kanon-Wissen (Figuren, Weltbau-Details einer konkreten Story) gehört NICHT in diesen Skill, sondern in die World-Lore/Concepts/Glossar-Dateien der jeweiligen Story selbst — das ist genau, wofür Sweb gebaut ist.
