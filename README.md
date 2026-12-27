# Clipboard Manager (GNOME Shell Extension)

A minimalist, background-only clipboard history manager for **GNOME Shell 48–50** with a floating searchable popup, asynchronous persistence, and terminal-aware auto-pasting.

## Features

- **Zero Panel Clutter:** Runs in the background without adding an indicator to the top bar.
- **Floating Draggable Popup:** Opens near the cursor (or remembers its dragged position), supports pinning items, searching history, and dismissing via `Esc`, outside click, window switch, or Overview.
- **Terminal-Aware Auto-Paste:** Sends `Ctrl+Shift+V` when the focused window is a recognized terminal emulator and `Ctrl+V` otherwise.
- **Async Disk Persistence:** Debounced, non-blocking JSON storage under `~/.local/share/clipboard-manager@haci/history.json`.
- **Preferences:** Configurable history limit (10–500 unpinned items), plain-text normalization toggle, and custom global shortcut (default: `Alt+V`).

## Compatibility

- GNOME Shell **48, 49, 50**

## Installation

Run in a terminal:

```bash
git clone https://github.com/haci-uce/clipboard-manager.git
cd clipboard-manager
EXT_DIR="$HOME/.local/share/gnome-shell/extensions/clipboard-manager@haci"
mkdir -p "$EXT_DIR"
cp -r ./* "$EXT_DIR/"
glib-compile-schemas "$EXT_DIR/schemas"
gnome-extensions enable clipboard-manager@haci
```

Log out and log back in (Wayland) or restart GNOME Shell (X11) to activate the extension.
