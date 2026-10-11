# Writing workflow and navigation — first UX pass

Implemented after the safety work and Threaded S logo. The user chose writing flow and clearer navigation as the first UX priority.

## Changes

- Navigation now groups views by purpose: Schreiben (Manuskript and open texts), Planen (Timeline, Kapitel, Szenen, Graph), and Nachschlagen (Charaktere, Orte, Konzepte, Glossar). Story remains the overview. Existing view IDs, navigation history and default landing view remain intact.
- The navigation area scrolls independently so open texts cannot push settings or reference views out of reach. Active destinations expose `aria-current`. Closing an open text is visible without hovering and names the affected text.
- Manuscript and chapter scene headers expose a stable Schreiben action for the displayed version. Scene details use the same writing label. Inline prose corrections remain available through the existing pencil control.
- Timeline scene previews separate Szenendetails from Schreiben and name the version in the writing action. Direct writing opens the selected version, or the only existing version when no selection exists. Missing selections, multiple unselected alternatives and duplicate identities require choosing a version in scene details. Opening an editor does not change the manuscript selection.
- Editor identity has its own full-width row above the controls, preserving the scene title and version at smaller widths. Writing and preview modes expose their selected state.
- Enter/Space on a child control inside a collapsible scene row no longer triggers the row's collapse shortcut or suppresses the child's action.

The persistence model remains autosave for text and reviewed Apply for structural changes.

## Verification

70 UI tests pass, including selected-alternative routing, ambiguous identities and child-control keyboard handling in both manuscript and chapter rows. The production TypeScript/Vite build passes with the existing bundle-size warning. Browser checks used the disposable mock fixture: manuscript Schreiben via Enter, Timeline preview → Schreiben, open-text navigation, and the editor at 960×720. No real story files or agent requests were used. Browser error logs were empty.

## Next passes

1. Adaptive layout: protect writing width when navigation, entity lists and context/Chat compete for space. The current panel remains independently resizable and can still crowd smaller windows.
2. Version choice: distinguish the open version, manuscript selection and status; surface missing selections and unassigned scenes in the manuscript.
3. Context continuity: preserve useful per-view tools and make the active Chat context explicit.
4. Save/review polish and visual hierarchy: consistent text sizes, contrast, form labels, and lighter presentation for optional covers.

This pass establishes clearer entry points without consolidating or removing the existing Manuskript, Kapitel and Szenen views. Those views can be evaluated after manual use of the new navigation.

## Adaptive panel follow-up

The right-hand panel leaves at least 480px for the main content beside the
192px navigation. Below 932px window width it floats over the content instead
of squeezing the editor. Hiding it restores an unobstructed writing area.
Resizing starts from the visible width and respects available space; the stored
preferred width returns when the window grows. Main content can shrink without
forcing the application horizontally wider.

## Version clarity follow-up

Editor and scene details now separate manuscript selection from the open version
and progress status. A single unselected version is labeled automatic; alternatives
without selection and broken/ambiguous selections are flagged. Selecting a version
retains the existing immediate, undoable metadata action; chapter assignment
retains structural review and Apply. The manuscript lists version
issues and scenes omitted from all resolved chapter lists, with links to scene
details and chapter assignment. Reading fallback behavior remains unchanged.

## Context continuity follow-up

The side panel remembers its tool choice separately for each view, including
when hidden and reopened. The unsent Chat composer survives tool/view switches
and panel closing within the current story session; it is not persisted to disk.
Closing Chat retains its existing cancellation behavior for active requests.
The next-message context shows view, story and current selection on readable
lines, with technical context available in a disclosure. Editor context uses
the same unambiguous entity resolution and scene/version identity as the editor;
focus from another view no longer leaks into manuscript or overview context.

Verification: 73 regression tests and the production build pass. Browser fixture
checks cover independent tool choices, composer preservation across tool and
panel switches, and readable manuscript/editor context. No messages were sent.
