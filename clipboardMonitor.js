import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import St from 'gi://St';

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

        this._selection = null;
        this._clipboard = null;
        this._onTextCaptured = null;
        this._ignoreText = null;
    }
}
