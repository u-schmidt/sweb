// CodeMirror looks up these exact English phrases, including the $ placeholder.
const de = {
  Find: "Suchen",
  Replace: "Ersetzen",
  next: "Weiter",
  previous: "Zurück",
  all: "Alle",
  "match case": "Groß-/Kleinschreibung",
  regexp: "Regulärer Ausdruck",
  "by word": "Ganze Wörter",
  replace: "Ersetzen",
  "replace all": "Alle ersetzen",
  close: "Schließen",
  "current match": "Aktueller Treffer",
  "on line": "in Zeile",
  "replaced match on line $": "Treffer in Zeile $ ersetzt",
  "replaced $ matches": "$ Treffer ersetzt",
  "Go to line": "Zu Zeile springen",
  go: "Los",
};

export const codeMirrorPhrases: Record<string, Record<string, string>> = { de };
