---
name: sweb-cull-prompt
description: "Bild-Prompts aus dem Sweb-Chat an cull übergeben. Trigger: Bild-Prompt, Prompt für cull/DrawThings, Bild von einem Charakter/Ort/einer Szene erzeugen, Portrait/Look/Variante generieren, ```cull-Block."
---

# Sweb → cull: Bild-Prompts übergeben

Wird geladen, wenn der Nutzer im Sweb-Chat einen Bild-Prompt haben will, z. B. für einen Charakter, einen Ort oder eine Szene. cull ist sein Bild-Werkzeug (Generierung über DrawThings, Bewertung, Varianten). Sweb erkennt einen Codeblock mit der Sprache `cull` und zeigt ihn als Karte mit einem Button **An cull senden**. Auf der Karte kann der Nutzer Preset, cull-Projekt, Collection und Tags noch ändern. Der Button startet cull bei Bedarf und füllt dort das Generate-Formular. Generiert wird erst, wenn der Nutzer es in cull startet; jedes Bild, das daraus entsteht, kommt in die Collection und bekommt die Tags.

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
  "goal": "Wettergegerbtes Gesicht, freundliche Augen; Grundlage für das Charakterbild",
  "collection": "Ada"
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
| `collection` | nein, aber meistens | Wer oder was auf dem Bild ist: der Name der Entität, so wie sie in der Story heißt, z. B. `Ada` oder `Leuchtturm`, ohne Präfix. cull legt alle Bilder dazu in diese Collection, auch über Projekte hinweg. Gibt es im Kontext eine Liste „Collections in cull: …“ mit einem passenden Namen, genau diesen nehmen. Bei mehreren Figuren auf einem Bild die wichtigste. |
| `tags` | nein | Zusätzliche Schlagworte als Liste. Den Tag `sweb` setzt Sweb selbst, den brauchst du nicht. |
| `project` | nein | cull-Projekt. Normalerweise weglassen; der Nutzer wählt es auf der Karte, und Sweb merkt sich die Wahl pro Story. |

## Regeln

- **Nur Bildinhalt.** Modell, Sampler, Steps, Seed, Größe oder LoRA-Gewichte gehören nicht in den Prompt. Das regelt das Preset in cull.
- **Keine LoRA-Trigger-Wörter.** cull setzt sie selbst an den Anfang des Prompts, passend zum Preset.
- **Aus der Story schöpfen.** Aussehen, Kleidung, Ort und Stimmung aus den Story-Dateien nehmen (Charakter- und Ortsbeschreibung, Szene), statt etwas zu erfinden. Wenn wichtige Angaben fehlen, kurz nachfragen oder die Annahme im Text vor dem Block nennen.
- **Mehrere Varianten:** ein Block pro Variante, jeweils mit eigenem Prompt. Jeder Block bekommt eine eigene Karte.
- **Erklärungen außerhalb des Blocks.** Im Block steht nur gültiges JSON: doppelte Anführungszeichen, keine Kommentare, kein abschließendes Komma.
- Einen fertigen Prompt, den der Nutzer nur umformuliert haben will, ebenfalls als `cull`-Block zurückgeben, damit er ihn direkt senden kann.

## Ausgewähltes Bild im Kontext

Wählt der Nutzer auf der Bilder-Seite ein Bild aus, steht im Kontext ein Block „Ausgewähltes Bild (Bilder-Seite): …“. Darin stehen, soweit bekannt:
- wo das Bild in der Story verwendet wird
- was cull dazu weiß: Projekt, Collections, Sterne (vom Nutzer), KI-Note mit Teilnoten, der Prompt, das Modell und die KI-Kritik
- der Pfad zur Bilddatei: `Bilddatei für dich: <Pfad>`, wenn ein Pfad-Mapping passt; sonst der Mac-Pfad mit dem Hinweis, dass du ihn vermutlich nicht erreichst. Dann einmal versuchen, und wenn die Datei fehlt, ohne Bild weiterarbeiten.

Damit kannst du zum Beispiel:
- **aus dem Bild eine Beschreibung schreiben** (Charakter, Ort, Kleidung). Wenn der Pfad da ist und du Bilder ansehen kannst, sieh dir das Bild selbst an. Sonst stütz dich auf Prompt und Kritik und sag dazu, dass du das Bild nicht gesehen hast.
- **den Prompt verbessern**, mit der KI-Kritik als Hinweis, was nicht gepasst hat. Den neuen Prompt gibst du wieder als `cull`-Block aus, mit derselben Collection, wenn das Bild schon in einer ist.
