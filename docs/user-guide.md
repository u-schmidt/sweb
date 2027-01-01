# User guide

This guide takes you from an empty story to a first chapter with a few connected scenes. For installation and configuration, see [Setup](setup.md). This guide uses English interface labels. If Sweb is in German, follow the [language settings](setup.md#interface-language) to switch to English.

## Create or open a story

Click **New** in the top bar and enter a title. Use **Choose folder…** to select or make a dedicated folder, then click **Create**. Sweb stores your story as Markdown files inside that folder. To return to an existing story, click **Open** and choose its folder.

![The New story dialog with The Lantern Watch as the title, an example folder selected, and the Create button enabled](../assets/screenshots/new-story.png)

Start small: you can write a scene before building a complete cast, timeline, or world. Add structure and reference material when it helps your writing.

## Write a first chapter

1. Open **Write** in the sidebar and select **Chapters** above the outline.
2. Click **+ Chapter**, enter a title, and press `Enter`.
3. Use the **+** beside the chapter to add a scene. Enter its title and press `Enter`.
4. Select the scene in the outline. Use the pencil button if the text is shown as a preview, then start writing.
5. Add a second scene when you need it. Drag scenes within a chapter or into another chapter to change the reading order. You can also drag chapter headings to reorder chapters. Point at a scene or chapter and click **⋯**, or right-click it, to rename, move, or delete it, to add a scene after it, or to start a new chapter from a scene.

The main editor holds the scene's prose. The side panel has two tabs for working material: **Beats** for a rough plan, and **Notes** for reminders, removed passages, and earlier wording. These are separate from the prose you intend readers to see, so **Preview** leaves them out. **Overview** shows a scene's summary, notes, beats, and text together.

You can also put beats into the text itself. Click **Beat** above the text, or press `Ctrl`/`⌘`+`Shift`+`B`, and write what happens in the paragraph below. A beat is a small line that readers never see: the preview, the manuscript, and the word counts leave it out. The name or dot in front of it says whose focus the passage has. Click it to change the person; the choice holds until another beat changes it. **Hide beats** shows the text alone. To remove a beat, click **×** at its end or press `⌘`+`Shift`+`Backspace` with the cursor in it; the text below stays as it is.

**Flow** in the side panel lists the scene's passages with their focus and length, between those of the scene before and the scene after. Passages without a beat appear with their first words, and a beat without text below it is marked as open. Click a passage of the open scene to go there, or a neighbouring scene's title to open that scene.

Point at a passage in **Flow**, or at a beat in the text, to move it over the border to the neighbouring scene, also into another chapter. In the text, `⌥`+`Shift`+`↑` and `⌥`+`Shift`+`↓` move the passage the cursor is in; when that takes several passages along, Sweb says how many and moves them when you press the keys again. The arrow up moves it to the end of the scene before, the arrow down to the start of the scene after. Further inside a scene, the arrow takes every passage up to the border with it and shows how many. Sweb saves first, creates a checkpoint, and puts a divider at the seam. Each passage keeps its focus, even where the other scene starts with another person. **Undo** in the notice takes the last move back as long as neither text has changed since.

Click a chapter's name in the outline to read its scenes one after another. A scene's title there opens the scene for writing, and the back button returns to the chapter. Its images, status, description, and scene list are under **Overview**. Scenes and chapters each remember the tab you used last, so you can go through the outline without switching again.

Use **Context** in the side panel for a scene's short summary and links to its characters, location, and event. The summary describes the scene itself. You can edit it there or under **Overview**.

Scenes under **Without a chapter** are kept in the story but are outside the manuscript's chapter order. Drag one into a chapter when you want to include it. Removing a scene from a chapter keeps its text; deleting a scene is a separate action.

## Add reference material as you go

Use the sidebar to create and edit:

| View | What belongs here |
|---|---|
| **Characters** | Characters, their roles, notes, and relationships. |
| **Locations** | Places where scenes happen; places can belong to other places. |
| **Concepts** | Ideas, organizations, technologies, or other subjects that need their own notes. |
| **Glossary** | Short definitions and minor details that do not need a separate page. |

For a first scene, try creating one character and one place. Return to the scene and select them under **Context**. Use **Focus** for the viewpoint character and **Location** for the place. You can also choose which other characters are present. Linked reference material is then available beside your writing.

The **Story** page gives you an overview and access to story-wide reference documents such as world lore and writing guidelines.

## Keep chronology and reading order separate

Sweb has two independent orders:

- **Chapters** is the order in which readers encounter scenes.
- **Timeline** is the order in which things happen in the story world.

In the fictional example *The Lantern Watch*, **Dark Water** opens the chapter. **The Spare Lantern** comes next as a flashback. Switch the writing outline to **Timeline** to see the repair before the evening crossing.

| Chapters | Timeline |
|---|---|
| ![Chapter order shows Dark Water before The Spare Lantern](../assets/screenshots/outline-chapters.png) | ![Timeline order shows The Spare Lantern on October 13 before Dark Water on October 14](../assets/screenshots/outline-timeline.png) |

Open **Timeline** to create and edit events and inspect their scenes. An event can group several scenes around the same happening. Assign a scene to an event through **Context → Event**. To choose what comes before an event or scene, use **Place after (optional)** in the event editor or **Context → After** for a scene: within an event it sets the order of that event's scenes, otherwise the place on the timeline. The neighbouring entries move up accordingly. A scene can also be placed on the timeline without belonging to an event.

Use the **Timeline** tab in the writing outline to find scenes chronologically, then switch back to **Chapters** to work on the reading order.

## Find things and add images

Click **Search**, or press `Cmd+K` on macOS (`Ctrl+K` on other platforms), to search the story. To find text in the open document, click the search icon next to the reload button in the editor, or press `Cmd+F` or `Ctrl+F`. Click the icon again to close the search.

For images, choose an **Image pool folder** in **Settings → Images** and click **Save**. Open **Images**, choose **Entire pool** to browse available images, select an image, and use **Assign to…** to attach it to a character, place, scene, or other entry. You can reuse one image across entries.

## Listen to your text

With a speech source [set up](setup.md#read-aloud), click **Read aloud** above a scene's text. It reads the selection, otherwise from the sentence at the cursor, and from the top when the cursor is at the end. Unsaved changes are included. In the preview of a chapter, **Read chapter aloud** reads all its scenes, and **Read from here** starts at one of them.

The bar at the bottom of the window pauses, stops, and jumps to another place. Reading goes on when you switch to another view. Beats, notes, scene titles, and Markdown marks are not read; a divider (`---`) becomes a pause.

The paragraph being read is marked in the editor and in the preview, and the text scrolls along. If you scroll away, the view stays where you are; click the scene's name in the bar to return to the paragraph being read.

If a voice says a word wrongly, select it in the editor and click **Pronunciation**. Write it the way it should sound, such as `Schiwoon` for `Siobhan`, try it with **Listen**, and click **Save**. The text itself stays unchanged. The entry applies to the whole story, but only to the whole word; a name keeps its possessive s. You can change, listen to, and remove all entries under **Pronunciation** on the Story page. Another voice may need another spelling.

## Read, mark, and correct on a tablet

Once a tablet is [set up](setup.md#read-on-a-tablet), its browser shows the story that is open in Sweb, chapter by chapter. The bar at the top names the scene you are in; its arrows lead to the previous and the next scene, also across chapters. Tap the name for the list: tap a chapter to see its scenes, and a scene to go there. On a wide screen, the pin in the list keeps it open beside the text. Under **Aa** you choose the text size, one of three fonts, and a light or dark appearance. The page remembers where you were.

Below a scene's title you see whose scene it is, the location, and who else is present. Beats are not shown, but where one hands the focus to another character, the name stands above the passage. The bar at the top names the current one as well.

The switch at the top decides what a tap on the text does. **Read** leaves the text alone.

With **Mark**, tap a paragraph, or select part of one, to highlight it in yellow. Tap a word such as **bumpy** or **shorten** to save it with the mark, or write a remark of your own. The remarks stand below their paragraphs; tap one to change or remove it. Your text stays as it is: remarks are kept in a file beside the scene that ends in `-remarks.md`. In Sweb, the passages are highlighted in the editor, and the **Remarks** tab of the side panel lists them. Click one to go to its passage, and the check mark when you are done with it. If a passage has changed a lot since, its remark stays in the list without a place.

With **Correct**, tap a paragraph to change it, then tap **Save**. If you have not changed anything, a tap outside the field closes it. The change appears in Sweb at once, and changes made in Sweb appear on the tablet. If you empty a paragraph, it is removed. Italic and bold text shows its Markdown marks while you edit.

If the same paragraph was changed in Sweb meanwhile, nothing is overwritten: you see both versions and choose one. An unsaved correction stays on the tablet, even if the page is closed or the computer cannot be reached. With Git history enabled, Sweb saves a checkpoint before the first correction and again after a break of half an hour.

## Save your work

Text edits are saved automatically. The **Saved** status means the text is on disk. If a save fails, the draft remains available. Use **Try again** after resolving the problem. Click **Save** in the editor to write the current draft to disk immediately.

Open **History** in the sidebar to review what changed since the last checkpoint. Review or edit the suggested message, then click **Save** to record a checkpoint in the story's local Git history. You can also press `Cmd+S` or `Ctrl+S` on the History page. Expand an earlier checkpoint to inspect its changes or restore an entry or the whole story. Checkpoints are available when **Enable Git history for stories** is on in settings.

The story folder and its history live on your computer. Back up that folder, including its hidden `.git` directory; local checkpoints do not replace a separate backup. If your images remain in an external pool, back up that folder too.

### Editing outside Sweb

You can also edit the Markdown files in another editor. A scene's file in `Scenes/` contains its details at the top and then only its text. A beat within the text is a line of its own, such as `%% @Ada: Ada finds the lens %%`; Obsidian treats it as a comment. The scene's beats and notes, if there are any, are in files beside it that end in `-beats.md` and `-notes.md`; remarks from the tablet are in one that ends in `-remarks.md`.

Sweb watches for changes. If an external change overlaps with an unsaved draft, automatic saving pauses and offers **Use external version** or **Save local draft**. Review both versions before choosing, since the choice affects the whole text of that file.

### Convert an older story

Earlier versions of Sweb kept a scene's text, beats, and notes together in a separate file. When you open such a story, Sweb shows **Convert scenes** instead of the usual views. You can read the scenes there, but changing the story and using the chat have to wait.

1. Make sure **Enable Git history for stories** is on in settings. Sweb saves a checkpoint before it converts anything.
2. Check what the page lists: what moves to the notes, what is dropped, and which of your files mention the old ones.
3. If unsaved scene texts are listed, copy what you want to keep, then discard them there.
4. Click **Convert now**.

Sweb does not start if any text would be lost. If you later restore the whole story to a checkpoint from before the conversion, the page appears again.

If you work with an agent, update its copy of the [story authoring skill](agent-skills/sweb-story-authoring/SKILL.md) as well. With the older instructions it would write files in the old format, and Sweb would ask you to convert the story again.

## Optional: work with an agent

After configuring Hermes as described in [Setup](setup.md#6-optional-configure-the-chat-agent), open **Chat** in the side panel. Sweb provides context about the current story and view; the configured agent can read and edit the shared story files.

Start with a specific request, such as checking continuity in one scene or suggesting changes to a character's notes. Review the result in the affected scene or reference page. Automatic checkpoints around chat turns provide a recovery point when versioning is enabled.

**Restore** beside a chat request restores the entire story folder to the checkpoint before that request. Later changes, including changes made outside that conversation, are rolled back in the working files and remain in Git history.

Scenes and chapters open directly in **Write**, next to the outline. The text of any other entry, such as a character or a place, is listed below **Write** in the sidebar while it is open, so you can switch between it and your scene. Click **Write** to return to the last scene or chapter, or **×** to close the other text.

For everyday work, use **Write**, **Context**, and the reference pages. **More views** in the sidebar holds the manuscript view, which shows the whole book as one text.

The arrows at the top left go back and forward through the places you visited, like in a browser: sidebar clicks, links to entries and opened texts all count; picking another entry in a list does not, but going back returns to the one picked last. Right-click or hold an arrow to jump several steps at once. **⌘[** and **⌘]** do the same outside text fields, and so do a mouse's back and forward buttons.
