# Writing workflow and navigation — first UX pass

Writing flow and clearer navigation, ported onto the slim save layer without the save-explanation texts and the version notices in the editor and scene details.

## Changes

- Navigation now groups views by purpose: Schreiben (Manuskript and open texts), Planen (Timeline, Kapitel, Szenen, Graph), and Nachschlagen (Charaktere, Orte, Konzepte, Glossar). Story remains the overview. Existing view IDs, navigation history and default landing view remain intact.
- The navigation area scrolls independently so open texts cannot push settings or reference views out of reach. Active destinations expose `aria-current`. Closing an open text is visible without hovering and names the affected text.
- Manuscript and chapter scene headers expose a stable Schreiben action for the displayed version. Scene details use the same writing label. Inline prose corrections remain available through the existing pencil control.
- Timeline scene previews separate Szenendetails from Schreiben and name the version in the writing action. Direct writing opens the selected version, or the only existing version when no selection exists. Missing selections, multiple unselected alternatives and duplicate identities require choosing a version in scene details. Opening an editor does not change the manuscript selection.
- Editor identity has its own full-width row above the controls, preserving the scene title and version at smaller widths. Writing and preview modes expose their selected state.
- Enter/Space on a child control inside a collapsible scene row no longer triggers the row's collapse shortcut or suppresses the child's action.

Saving is unchanged by this pass.

## Adaptive panel follow-up

The right-hand panel leaves at least 480px for the main content beside the
192px navigation. Below 932px window width it floats over the content, never over
the navigation, instead of squeezing the editor. Hiding it restores an unobstructed writing area.
Resizing starts from the visible width and respects available space; the stored
preferred width returns when the window grows. Main content can shrink without
forcing the application horizontally wider.

## Version clarity follow-up

The manuscript lists scenes whose version choice is missing or ambiguous and
scenes omitted from all resolved chapter lists, with links to scene details and
chapter assignment. Reading fallback behavior remains unchanged. Selecting a
version and assigning chapters save as before.

## Context continuity follow-up

The side panel remembers its tool choice separately for each view, including
when hidden and reopened. The unsent Chat composer survives tool/view switches
and panel closing within the current story session; it is not persisted to disk.
Closing Chat retains its existing cancellation behavior for active requests.
The next-message context shows view, story and current selection on readable
lines, with technical context available in a disclosure. Editor context uses
the same unambiguous entity resolution and scene/version identity as the editor;
focus from another view no longer leaks into manuscript or overview context.

## Verification

55 UI tests, the TypeScript check and the production build pass on this port.
