# AGENTS.md — `clipboard-manager@haci`

Minimalist, background-only GNOME Shell clipboard history manager (ESM) built for **GNOME Shell 50** (compatible with 48–50).

## Core Design Principles
- **Zero Top Bar Footprint**: Never add icons, indicators, or buttons to `Main.panel`. The extension runs invisibly in the background and surfaces only via its global shortcut (`Alt+V` by default).
- **Non-Focus-Stealing & Instant Paste**: Opening the popup must NOT steal keyboard focus or deactivate the active text cursor (no `Main.pushModal` on open). Modal focus is acquired ONLY while the search box is explicitly opened, and released immediately on close. Clicking an item copies it silently (zero notifications), closes the popup, and pastes directly into the active cursor via `Clutter.VirtualInputDevice` (`Ctrl+Shift+V` in terminals, `Ctrl+V` elsewhere).
- **Mouse-Draggable Window**: Users can drag the popup header to reposition the floating card; the last dragged position is remembered and clamped to monitor bounds.
- **100% Async I/O**: All disk reads, directory creation, and writes must use `Gio.File` async APIs (`query_info_async`, `make_directory_async`, `load_contents_async`, `replace_contents_bytes_async`). Never block the GNOME Shell main thread.
- **Hidden-by-Default Search**: The `St.Entry` search box inside the floating popup must remain hidden every time the popup opens, revealing and taking focus only when the header magnifying-glass button is clicked.
- **Strict Lifecycle Cleanup**: `disable()` must remove keybindings, disconnect every GSettings/Clutter/Meta/stage signal, cancel timers and `Gio.Cancellable` handles, close any active modal grab (`Main.popModal`), and destroy all Clutter/St actors.

## Architecture & Module Map

| File | Responsibility |
| --- | --- |
| `metadata.json` | Extension manifest (`uuid`: `clipboard-manager@haci`, `shell-version`: `["48", "49", "50"]`, GSettings schema ID). |
| `extension.js` | Entry point (`Extension` subclass). Wires `AsyncStorage`, `HistoryStore`, `ClipboardMonitor`, `ClipboardPopup`, GSettings listeners, and `Main.wm.addKeybinding('toggle-shortcut', ...)`. |
| `storage.js` | `AsyncStorage`: debounced, serialized async persistence to `~/.local/share/clipboard-manager@haci/history.json` without mutating `Gio.File.prototype`. |
| `historyStore.js` | `HistoryStore`: in-memory state (`{ id, text, pinned, timestamp }`), deduplication (moves re-copied text to top), unpinned limit enforcement, pin/delete/clear-unpinned operations, and change listener notifications. |
| `clipboardMonitor.js` | `ClipboardMonitor`: listens to `global.display.get_selection()` (`owner-changed` for `Meta.SelectionType.SELECTION_CLIPBOARD`), reads via `St.Clipboard`, handles self-copy loop suppression, and optional plain-text sanitization (`sanitizePlainText`). |
| `popup.js` | `ClipboardPopup`: floating modal card positioned near the pointer (clamped to active monitor work area) using `Main.pushModal(..., { actionMode: Shell.ActionMode.POPUP })`. Handles outside-click and `Esc` dismissal, hidden-by-default search toggle, Pinned vs. Recent sections, 1–2 line preview truncation, and per-item Pin/Delete actions. |
| `stylesheet.css` | Minimalist dark floating card, header, search entry, section labels, and item row styles. |
| `prefs.js` | GTK4 / Libadwaita (`ExtensionPreferences`) window exposing `history-limit`, `plain-text-only`, and a modal key-capture dialog for `toggle-shortcut`. |
| `schemas/org.gnome.shell.extensions.clipboard-manager-haci.gschema.xml` | GSettings schema defining `toggle-shortcut`, `history-limit`, and `plain-text-only`. |

## GNOME Shell 50 API Notes
- Use `orientation: Clutter.Orientation.VERTICAL` / `HORIZONTAL` on `St.BoxLayout` (modern GNOME 48–50 API).
- Use `St.ScrollView.set_child()` (not deprecated `add_actor`).
- Register keybindings with `Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW | Shell.ActionMode.POPUP` so pressing the shortcut while the popup is open toggles it closed.

## Development Workflow
1. After editing the GSettings schema XML, recompile it:
   ```bash
   glib-compile-schemas schemas/
   ```
2. Symlink location:
   ```text
   ~/.local/share/gnome-shell/extensions/clipboard-manager@haci -> ~/Projeler/clipboard-manager@haci
   ```
3. On Wayland, log out and log back in (or test inside a nested session with `dbus-run-session gnome-shell --devkit --wayland`) after installing/updating the extension, then enable with:
   ```bash
   gnome-extensions enable clipboard-manager@haci
   ```
4. View live logs:
   ```bash
   journalctl -f -o cat /usr/bin/gnome-shell
   ```
