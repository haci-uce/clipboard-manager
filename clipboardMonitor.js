import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import St from 'gi://St';

const PASTE_DELAY_MS = 60;

const TERMINAL_WM_CLASSES = [
    'gnome-terminal',
    'org.gnome.terminal',
    'ptyxis',
    'org.gnome.ptyxis',
    'kgx',
    'org.gnome.console',
    'alacritty',
    'kitty',
    'wezterm',
    'foot',
    'tilix',
    'terminator',
    'konsole',
    'xterm',
    'urxvt',
    'ghostty',
    'com.mitchellh.ghostty',
    'blackbox',
    'guake',
    'yakuake',
    'warp',
    'hyper',
    'tabby',
    'rio',
    'st-256color',
];

function isFocusedWindowTerminal() {
    const win = global.display.focus_window;
    if (!win)
        return false;

    const wmClass = (win.get_wm_class?.() || '').toLowerCase();
    const wmInstance = (win.get_wm_class_instance?.() || '').toLowerCase();

    return TERMINAL_WM_CLASSES.some(
        term => wmClass.includes(term) || wmInstance.includes(term)
    );
}

export function sanitizePlainText(text) {
    if (typeof text !== 'string')
        return '';

    // Normalize line endings and strip non-printable control chars (keep \n and \t)
    return text
        .replace(/\r\n?/g, '\n')
        .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F\u200B-\u200D\uFEFF]/g, '');
}

export class ClipboardMonitor {
    constructor({ onTextCaptured, plainTextOnly = true }) {
        this._onTextCaptured = onTextCaptured;
        this._plainTextOnly = Boolean(plainTextOnly);
        this._clipboard = St.Clipboard.get_default();
        this._selection = global.display.get_selection();
        this._selectionSignalId = 0;
        this._ignoreText = null;
        this._ignoreResetTimeoutId = 0;
        this._pasteTimeoutId = 0;
        this._virtualKeyboard = null;
        this._destroyed = false;

        this._selectionSignalId = this._selection.connect(
            'owner-changed',
            (_selection, selectionType, _selectionSource) => {
                if (selectionType !== Meta.SelectionType.SELECTION_CLIPBOARD)
                    return;

                this._readClipboard();
            }
        );
    }

    setPlainTextOnly(enabled) {
        this._plainTextOnly = Boolean(enabled);
    }

    copyText(text) {
        if (this._destroyed || typeof text !== 'string')
            return;

        const output = this._plainTextOnly ? sanitizePlainText(text) : text;
        this._ignoreText = output;

        if (this._ignoreResetTimeoutId) {
            GLib.source_remove(this._ignoreResetTimeoutId);
            this._ignoreResetTimeoutId = 0;
        }

        this._ignoreResetTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 800, () => {
            this._ignoreResetTimeoutId = 0;
            this._ignoreText = null;
            return GLib.SOURCE_REMOVE;
        });

        this._clipboard.set_text(St.ClipboardType.CLIPBOARD, output);
    }

    triggerPaste() {
        if (this._destroyed)
            return;

        if (this._pasteTimeoutId) {
            GLib.source_remove(this._pasteTimeoutId);
            this._pasteTimeoutId = 0;
        }

        this._pasteTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, PASTE_DELAY_MS, () => {
            this._pasteTimeoutId = 0;
            if (!this._destroyed)
                this._sendPasteKeystroke();
            return GLib.SOURCE_REMOVE;
        });
    }

    _ensureVirtualKeyboard() {
        if (this._virtualKeyboard)
            return this._virtualKeyboard;

        const backend = global.stage?.context?.get_backend?.() ?? Clutter.get_default_backend();
        const seat = backend?.get_default_seat?.();
        if (!seat)
            return null;

        this._virtualKeyboard = seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
        return this._virtualKeyboard;
    }

    _sendPasteKeystroke() {
        try {
            const vkbd = this._ensureVirtualKeyboard();
            if (!vkbd)
                return;

            const useShift = isFocusedWindowTerminal();
            const keyval = useShift ? Clutter.KEY_V : Clutter.KEY_v;
            const now = GLib.get_monotonic_time();

            vkbd.notify_keyval(now, Clutter.KEY_Control_L, Clutter.KeyState.PRESSED);
            if (useShift)
                vkbd.notify_keyval(now, Clutter.KEY_Shift_L, Clutter.KeyState.PRESSED);

            vkbd.notify_keyval(now, keyval, Clutter.KeyState.PRESSED);
            vkbd.notify_keyval(now, keyval, Clutter.KeyState.RELEASED);

            if (useShift)
                vkbd.notify_keyval(now, Clutter.KEY_Shift_L, Clutter.KeyState.RELEASED);
            vkbd.notify_keyval(now, Clutter.KEY_Control_L, Clutter.KeyState.RELEASED);
        } catch (err) {
            console.error('[clipboard-manager@haci] Virtual paste error:', err);
        }
    }

    _readClipboard() {
        if (this._destroyed)
            return;

        this._clipboard.get_text(St.ClipboardType.CLIPBOARD, (_clipboard, text) => {
            if (this._destroyed || !text)
                return;

            const processed = this._plainTextOnly ? sanitizePlainText(text) : text;
            if (processed.trim().length === 0)
                return;

            if (this._ignoreText !== null && processed === this._ignoreText) {
                this._ignoreText = null;
                return;
            }

            if (this._onTextCaptured)
                this._onTextCaptured(processed);
        });
    }

    destroy() {
        this._destroyed = true;

        if (this._selectionSignalId && this._selection) {
            this._selection.disconnect(this._selectionSignalId);
            this._selectionSignalId = 0;
        }

        if (this._ignoreResetTimeoutId) {
            GLib.source_remove(this._ignoreResetTimeoutId);
            this._ignoreResetTimeoutId = 0;
        }

        if (this._pasteTimeoutId) {
            GLib.source_remove(this._pasteTimeoutId);
            this._pasteTimeoutId = 0;
        }

        this._virtualKeyboard = null;
        this._selection = null;
        this._clipboard = null;
        this._onTextCaptured = null;
        this._ignoreText = null;
    }
}
