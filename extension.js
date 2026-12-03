import Meta from 'gi://Meta';
import Shell from 'gi://Shell';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';

import { AsyncStorage } from './storage.js';
import { HistoryStore } from './historyStore.js';
import { ClipboardMonitor } from './clipboardMonitor.js';
import { ClipboardPopup } from './popup.js';

const KEYBINDING_NAME = 'toggle-shortcut';

export default class ClipboardManagerExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._settingsSignalIds = [];

        const historyLimit = this._settings.get_int('history-limit');
        const plainTextOnly = this._settings.get_boolean('plain-text-only');

        this._storage = new AsyncStorage(this.uuid);
        this._store = new HistoryStore(this._storage, historyLimit);

        this._monitor = new ClipboardMonitor({
            plainTextOnly,
            onTextCaptured: text => {
                this._store?.addItem(text);
            },
        });

        this._popup = new ClipboardPopup({
            store: this._store,
            onSelectItem: item => {
                this._monitor?.copyText(item.text);
                this._store?.addItem(item.text);
                this._monitor?.triggerPaste();
            },
        });

        this._settingsSignalIds.push(
            this._settings.connect('changed::history-limit', () => {
                this._store?.setLimit(this._settings.get_int('history-limit'));
            }),
            this._settings.connect('changed::plain-text-only', () => {
                this._monitor?.setPlainTextOnly(this._settings.get_boolean('plain-text-only'));
            })
        );

        Main.wm.addKeybinding(
            KEYBINDING_NAME,
            this._settings,
            Meta.KeyBindingFlags.NONE,
            Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW | Shell.ActionMode.POPUP,
            () => {
                this._popup?.toggle();
            }
        );

        this._store.load().catch(err => {
            console.error('[clipboard-manager@haci] Initial load error:', err);
        });
    }

    disable() {
        Main.wm.removeKeybinding(KEYBINDING_NAME);

        if (this._settings && this._settingsSignalIds) {
            for (const id of this._settingsSignalIds)
                this._settings.disconnect(id);
        }
        this._settingsSignalIds = null;

        this._popup?.destroy();
        this._popup = null;

        this._monitor?.destroy();
        this._monitor = null;

        this._store?.destroy();
        this._store = null;

        this._storage?.destroy();
        this._storage = null;

        this._settings = null;
    }
}
