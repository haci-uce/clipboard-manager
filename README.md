# Clipboard Manager (GNOME Shell Extension)

A minimalist, background-only clipboard history manager for **GNOME Shell 48–50** featuring a floating searchable popup, async persistence, and smart terminal-aware pasting (`Ctrl+Shift+V` in terminals, `Ctrl+V` elsewhere).

## Features

- **Background-Only Monitoring:** Tracks clipboard changes without cluttering the top panel.
- **Floating Searchable Popup:** Fast filtering, draggable card, outside-click/ESC dismiss, and clean styling (`stylesheet.css`).
- **Async Persistent History:** Non-blocking storage (`storage.js`, `historyStore.js`) with configurable preferences (`prefs.js`).
- **Terminal-Aware Auto-Paste:** Automatically switches to `Ctrl+Shift+V` when the focused window is a terminal.

## Installation

```bash
EXT_DIR="$HOME/.local/share/gnome-shell/extensions/clipboard-manager@haci"
mkdir -p "$EXT_DIR"
cp -r ./* "$EXT_DIR/"
glib-compile-schemas "$EXT_DIR/schemas"
gnome-extensions enable clipboard-manager@haci
```

Log out and log back in (Wayland) or restart GNOME Shell (X11) to activate the extension.
