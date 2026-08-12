import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { initTheme } from "./lib/theme";
import "./styles.css";

// Vor dem ersten Render anwenden — sonst blitzt kurz das dunkle Standard-
// Theme auf, bevor die async geladenen Settings eintreffen (siehe theme.ts).
initTheme();

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
