# User guide

This guide takes you from an empty story to a first chapter with a few connected scenes. For installation and configuration, see [Setup](setup.md). Sweb currently uses German interface labels; this guide uses those labels when referring to controls.

## Create or open a story

Click **Neu** in the top bar, enter a title, and choose a dedicated folder. Sweb stores your story as Markdown files inside that folder. To return to an existing story, click **Öffnen** and choose its folder.

Start small: you can write a scene before building a complete cast, timeline, or world. Add structure and reference material when it helps your writing.

## Write a first chapter

1. Open **Schreiben** in the sidebar and select **Kapitel** above the outline.
2. Click **+ Kapitel**, enter a title, and press `Enter`.
3. Use the **+** beside the chapter to add a scene. Enter its title and press `Enter`.
4. Select the scene in the outline. Use the pencil button if the text is shown as a preview, then start writing.
5. Add a second scene when you need it. Drag scenes within a chapter or into another chapter to change the reading order. You can also drag chapter headings to reorder chapters.

The main editor holds the scene's prose. **Beats** holds a rough plan; **Notizen** in the side panel is a place for reminders, removed passages, and earlier wording. These are separate from the prose you intend readers to see.

Use **Kontext** in the side panel for a scene's short summary and links to its characters, location, and event. The summary describes the scene; it is separate from the scene's prose.

Scenes under **Ohne Kapitel** are kept in the story but are outside the manuscript's chapter order. Drag one into a chapter when you want to include it. Removing a scene from a chapter keeps its text; deleting a scene is a separate action.

## Add reference material as you go

Use the sidebar to create and edit:

| View | What belongs here |
|---|---|
| **Charaktere** | Characters, their roles, notes, and relationships. |
| **Orte** | Places where scenes happen; places can belong to other places. |
| **Konzepte** | Ideas, organizations, technologies, or other subjects that need their own notes. |
| **Glossar** | Short definitions and minor details that do not need a separate page. |

For a first scene, try creating one character and one place. Return to the scene and select them under **Kontext**: **Fokus** identifies the viewpoint character, **Ort** the location, and **Anwesend** the other characters present. Linked reference material is then available beside your writing.

The **Story** page gives you an overview and access to story-wide reference documents such as world lore and writing guidelines.

## Keep chronology and reading order separate

Sweb has two independent orders:

- **Kapitel** is the order in which readers encounter scenes.
- **Timeline** is the order in which things happen in the story world.

For example, a scene about yesterday's arrival can appear after today's conversation as a flashback. Place it later in the chapter outline while keeping it earlier on the timeline.

Open **Timeline** to create and edit events and inspect their scenes. An event can group several scenes around the same happening. Assign a scene to an event through **Kontext → Event**; use the **Nach** fields in the event or scene details to define what comes before it. A scene can also be placed on the timeline without belonging to an event.

Changing the timeline does not arrange your chapters. Use the **Timeline** tab in the writing outline to find scenes chronologically, then switch back to **Kapitel** to work on the reading order.

## Find things and add images

Click **Suchen**, or press `Cmd+K` on macOS (`Ctrl+K` on other platforms), to search the story. Use `Cmd+F` or `Ctrl+F` inside an editor to find text in that document.

For images, choose a **Bild-Pool-Ordner** in **Einstellungen → Bilder** and save the settings. Open **Bilder**, choose **Ganzer Pool** to browse available images, select an image, and use **Zuordnen zu …** to attach it to a character, place, scene, or other entry. You can reuse one image across entries.

## Save your work

Text edits are saved automatically. Check the save status: **Gespeichert** means the text is on disk. If a save fails, the draft remains available; use **Erneut versuchen** after resolving the problem. You can also request an immediate save with `Cmd+S` or `Ctrl+S` in the editor.

**Sichern** in the sidebar creates a named checkpoint in the story's local Git history. Click it, optionally describe your changes, and click **Commit**. Use this at useful milestones, such as finishing a scene or before a larger revision. It is separate from saving the current text to disk and is available when **Git-Verlauf für Storys aktivieren** is enabled in settings.

The story folder and its history live on your computer. Back up that folder, including its hidden `.git` directory; local checkpoints do not replace a separate backup. If your images remain in an external pool, back up that folder too.

### Editing outside Sweb

You can also edit the Markdown files in another editor. Sweb watches for changes. If an external change overlaps with an unsaved draft, automatic saving pauses and offers **Externe Version übernehmen** or **Eigenen Text speichern**. Review both versions before choosing: the choice affects the whole text of that file.

## Optional: work with an agent

After configuring Hermes as described in [Setup](setup.md#6-optional-configure-the-chat-agent), open **Chat** in the side panel. Sweb provides context about the current story and view; the configured agent can read and edit the shared story files.

Start with a specific request, such as checking continuity in one scene or suggesting changes to a character's notes. Review the result in the affected scene or reference page. Automatic checkpoints around chat turns provide a recovery point when versioning is enabled.

**Wiederherstellen** beside a chat request restores the entire story folder to the checkpoint before that request. Later changes, including changes made outside that conversation, are also rolled back in the working files; they remain in Git history. Use it when you want to return the story to that earlier state.

For everyday work, **Schreiben**, **Kontext**, and the reference pages are enough. **Weitere Ansichten** in the sidebar provides additional manuscript, chapter, scene, and graph views when you need them.
