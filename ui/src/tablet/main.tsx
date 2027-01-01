import React from "react";
import ReactDOM from "react-dom/client";
import { applyLanguage, i18nReady } from "../i18n";
import { initTheme } from "../lib/theme";
import TabletApp from "./TabletApp";
import "../styles.css";
import "./tablet.css";

initTheme();

void i18nReady
  .then(() => applyLanguage("auto"))
  .then(() => ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
    <React.StrictMode>
      <TabletApp />
    </React.StrictMode>,
  ));
