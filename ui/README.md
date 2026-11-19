# ui/ — Frontend (React/Vite/TypeScript)

Die Web-App, die im Tauri-Fenster läuft.

```
ui/
├── package.json
├── vite.config.ts      # Port 1420 (Tauri erwartet das, siehe tauri.conf.json devUrl)
└── src/
    ├── main.tsx         # React-Einstiegspunkt
    ├── App.tsx          # App-Shell: Navigations-Stack, Sidebar, Chat-/Kontext-Panels,
    │                     # lädt die Story und schaltet zwischen den Sichten um
    ├── types.ts         # Geteilte TS-Typen (Entity, Edge, ...) — spiegeln src/model.rs
    ├── components/       # Eine Sicht pro Entitätstyp (Szenen, Charaktere, Orte, Kapitel,
    │                     # Konzepte, Glossar, ...) + Chat, Graph, Timeline, Editor, Manuskript
    ├── hooks/            # Geteilte Hooks (z.B. useEntityCrud für Master-Detail-Sichten)
    ├── lib/              # Reine Hilfsfunktionen ohne UI (Markdown-Rendering, Slugify, ...)
    ├── runtime/          # `invoke`/`listen`-Wrapper (siehe unten)
    └── mock/             # In-Memory-Mock-Backend für Browser-Dev ohne Tauri-Shell
```

## Wie die UI mit Rust spricht (IPC)

Komponenten importieren `invoke`/`listen` NICHT direkt von `@tauri-apps/api`,
sondern von `src/runtime/tauri.ts`:

```ts
import { invoke } from "../runtime/tauri";
const story = await invoke<StoryData>("load_story", { path });
```

`runtime/tauri.ts` entscheidet zur Laufzeit: läuft die App im echten
Tauri-Fenster, geht der Aufruf an die echten Tauri-APIs (`@tauri-apps/api`)
und damit an den passenden `#[tauri::command]` in `src-tauri/src/lib.rs`.
Läuft sie stattdessen in einem gewöhnlichen Browser-Tab (`npm run dev` ohne
`cargo tauri dev`), gibt es kein `window.__TAURI_INTERNALS__` — dann
beantwortet stattdessen `mock/mockBackend.ts` dieselben Commands mit
In-Memory-Fixture-Daten. So bleibt die komplette App im Browser klickbar und
schnell iterierbar, ohne dass irgendeine Komponente wissen muss, ob sie
gerade in Tauri läuft oder nicht.

## Bauen

```bash
npm install
npm run dev     # Vite-Dev-Server auf Port 1420 (Browser-Dev, Mock-Backend)
npm run build   # tsc + Produktions-Build
```

Für die echte Desktop-App (Tauri-Fenster + echtes Rust-Backend) siehe das
Root-README (`cargo tauri dev`).

## Übersetzungen

Die mitgelieferten Kataloge für Deutsch und Englisch liegen unter
`src/i18n/`. In React-Komponenten liefert `useTranslation()` die Funktion
`t`, etwa für `t("settings.language")`. Ergänze neue UI-Texte mit demselben
Schlüssel in beiden Katalogen. Verwende für Meldungen mit Zahlen oder Namen
ganze Sätze mit Platzhaltern, damit jede Sprache ihre eigene Satzstellung
verwenden kann.

Weitere Sprachen registrierst du mit Katalog und Eigenname in
`src/i18n/index.ts`. Unter **Einstellungen → Darstellung → Sprache**
wechselt die UI nach dem Speichern. Übersetzt sind die Navigation, die
globale Suche, die Einstellungen, die Story-Übersicht, die Schreibansicht,
die Timeline, die Ansichten für Charaktere, Orte, Konzepte, Glossar und
Bilder sowie Manuskript, Kapitel, Szenen, Graph und das Chat-Panel.

Für das Anlegen und Speichern liefern die Desktop-Befehle einen Fehlercode
mit den benötigten Werten (etwa `entity_id_taken` und `id`). Die UI
übersetzt ihn über `commandError` in beiden Katalogen. Technische Details
bleiben in der lokalen Konsole verfügbar. Textkonflikte liefern zusätzlich
den aktuellen Dateiinhalt und seine Revision, damit der Editor die beiden
Fassungen zur Auswahl stellen kann.
