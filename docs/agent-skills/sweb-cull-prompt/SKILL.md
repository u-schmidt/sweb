---
name: sweb-cull-prompt
description: "Bild-Prompts aus dem Sweb-Chat an cull übergeben. Trigger: Bild-Prompt, Prompt für cull/DrawThings, Bild von einem Charakter/Ort/einer Szene erzeugen, Portrait/Look/Variante generieren, ```cull-Block."
---

# Sweb → cull: Bild-Prompts übergeben

Wird geladen, wenn der Nutzer im Sweb-Chat einen Bild-Prompt haben will, z. B. für einen Charakter, einen Ort oder eine Szene. cull ist sein Bild-Werkzeug (Generierung über DrawThings, Bewertung, Varianten). Sweb erkennt einen Codeblock mit der Sprache `cull` und zeigt ihn als Karte mit einem Button **An cull senden**. Der Button startet cull bei Bedarf und füllt dort das Generate-Formular. Generiert wird erst, wenn der Nutzer es in cull startet.

> Kanonische Quelle dieser Datei: `docs/agent-skills/sweb-cull-prompt/SKILL.md` im Sweb-Repo. Bei Bedarf unverändert ins Hermes-Profil kopieren (`skills/project/sweb-cull-prompt/`). Änderungen bitte im Repo machen.

Du schickst selbst nichts an cull und rufst keine cull-Adresse auf. cull läuft auf dem Mac des Nutzers, du im Container. Deine Aufgabe ist nur der Block.

## Format

Ein Codeblock mit der Sprache `cull`, darin genau ein JSON-Objekt:

````
```cull
{
  "prompt": "portrait of Ada, a weathered lighthouse keeper in his fifties, grey stubble, kind tired eyes, oilskin coat, rain on the window behind him, warm lamp light",
  "neg_prompt": "blurry, extra fingers",
  "preset": "Comic 01",
  "origin": "Sweb: Ada",
  "goal": "Wettergegerbtes Gesicht, freundliche Augen; Grundlage für das Charakterbild"
}
```
````

| Feld | Pflicht | Inhalt |
|---|---|---|
| `prompt` | ja | Der Bild-Prompt selbst, auf Englisch, als Fließtext oder Stichwortkette. |
| `neg_prompt` | nein | Negativ-Prompt. Weglassen, wenn es nichts Besonderes gibt. |
| `preset` | nein | Name eines cull-Presets (Modell, Sampler, Größe, LoRAs …). Nur einen Namen aus der Liste „Presets in cull: …“ im Kontext nehmen. Ohne passenden Namen weglassen; dann gelten die Einstellungen, die in cull gerade gesetzt sind. |
| `origin` | nein | Wofür das Bild ist: `Sweb: <Name der Entität>`, z. B. `Sweb: Ada` oder `Sweb: Leuchtturm`. Bei einer Szene der Szenentitel. |
| `goal` | nein | Ein Satz auf Deutsch, was das Bild zeigen soll. cull zeigt ihn über dem Formular als Erinnerung. |

## Regeln

- **Nur Bildinhalt.** Modell, Sampler, Steps, Seed, Größe oder LoRA-Gewichte gehören nicht in den Prompt. Das regelt das Preset in cull.
- **Keine LoRA-Trigger-Wörter.** cull setzt sie selbst an den Anfang des Prompts, passend zum Preset.
- **Aus der Story schöpfen.** Aussehen, Kleidung, Ort und Stimmung aus den Story-Dateien nehmen (Charakter- und Ortsbeschreibung, Szene), statt etwas zu erfinden. Wenn wichtige Angaben fehlen, kurz nachfragen oder die Annahme im Text vor dem Block nennen.
- **Mehrere Varianten:** ein Block pro Variante, jeweils mit eigenem Prompt. Jeder Block bekommt eine eigene Karte.
- **Erklärungen außerhalb des Blocks.** Im Block steht nur gültiges JSON: doppelte Anführungszeichen, keine Kommentare, kein abschließendes Komma.
- Einen fertigen Prompt, den der Nutzer nur umformuliert haben will, ebenfalls als `cull`-Block zurückgeben, damit er ihn direkt senden kann.
