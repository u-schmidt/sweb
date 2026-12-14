# Sweb frontend

The React and TypeScript frontend lives in `src/`. `main.tsx` starts the app,
`App.tsx` handles navigation and shared panels, and `components/` contains the
individual views and editors.

## Desktop and browser runtime

Import `invoke` and `listen` from `src/runtime/tauri.ts`. In the desktop app,
the wrapper calls Tauri commands in `src-tauri/src/lib.rs`. In a browser,
`src/mock/mockBackend.ts` answers the same commands with in-memory examples.
When a command changes, update its mock counterpart alongside it.

Add `?scenes=old` to the address to start with the example story in the earlier
scene format and try the conversion.

See the [setup guide](../docs/setup.md) for running the desktop app, starting
the browser preview, and building and testing the frontend.

## Translations

Add or update UI strings in both `src/i18n/de.json` and `src/i18n/en.json`.
Use `useTranslation()` in React components and keep complete sentences in the
catalogs so each language can position interpolated values independently.
Register additional languages in `src/i18n/index.ts`.

For structured errors returned by desktop commands, use the existing
`commandError` translation path and pass through the values the message needs.
