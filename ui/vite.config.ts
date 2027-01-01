import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// Vite-Konfiguration für Tauri.
// - Port 1420: Tauri erwartet den Dev-Server hier (siehe tauri.conf.json devUrl).
// - strictPort: kein Fallback auf anderen Port, sonst findet Tauri den Server nicht.
// - clearScreen: false, damit Tauri-Logs nicht vom Vite-Output überschrieben werden.
// - envPrefix: Tauri-internes Env-Vorzeichen, damit Vite es nicht wegfiltert.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    watch: {
      ignored: ["**/src-tauri/**"],
    },
  },
  envPrefix: ["VITE_", "TAURI_ENV_*"],
  build: {
    target: "es2021",
    // The app's window, and the page for a tablet (src/tablet/, served by src/tablet.rs).
    rollupOptions: { input: ["index.html", "tablet.html"] },
    minify: !process.env.TAURI_ENV_DEBUG,
    sourcemap: !!process.env.TAURI_ENV_DEBUG,
  },
});
