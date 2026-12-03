import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const SAVE_DEBOUNCE_MS = 250;

function queryInfoAsync(file, cancellable) {
    return new Promise((resolve, reject) => {
        file.query_info_async(
            'standard::type',
            Gio.FileQueryInfoFlags.NONE,
            GLib.PRIORITY_DEFAULT,
            cancellable,
            (source, result) => {
                try {
                    resolve(source.query_info_finish(result));
                } catch (err) {
                    reject(err);
                }
            }
        );
    });
}

function makeDirectoryAsync(file, cancellable) {
    return new Promise((resolve, reject) => {
        file.make_directory_async(
            GLib.PRIORITY_DEFAULT,
            cancellable,
            (source, result) => {
                try {
                    resolve(source.make_directory_finish(result));
                } catch (err) {
                    reject(err);
                }
            }
        );
    });
}

function loadContentsAsync(file, cancellable) {
    return new Promise((resolve, reject) => {
        file.load_contents_async(cancellable, (source, result) => {
            try {
                const [, contents] = source.load_contents_finish(result);
                resolve(contents);
            } catch (err) {
                reject(err);
            }
        });
    });
}

function replaceContentsBytesAsync(file, bytes, cancellable) {
    return new Promise((resolve, reject) => {
        file.replace_contents_bytes_async(
            bytes,
            null,
            false,
            Gio.FileCreateFlags.REPLACE_DESTINATION,
            cancellable,
            (source, result) => {
                try {
                    source.replace_contents_finish(result);
                    resolve();
                } catch (err) {
                    reject(err);
                }
            }
        );
    });
}

async function ensureDirectoryAsync(dirFile, cancellable) {
    const missing = [];
    let current = dirFile;

    while (current) {
        try {
            await queryInfoAsync(current, cancellable);
            break;
        } catch (err) {
            if (err.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND)) {
                missing.push(current);
                current = current.get_parent();
            } else {
                throw err;
            }
        }
    }

    for (let i = missing.length - 1; i >= 0; i--) {
        try {
            await makeDirectoryAsync(missing[i], cancellable);
        } catch (err) {
            if (!err.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.EXISTS))
                throw err;
        }
    }
}

export class AsyncStorage {
    constructor(uuid) {
        const dirPath = GLib.build_filenamev([GLib.get_user_data_dir(), uuid]);
        const filePath = GLib.build_filenamev([dirPath, 'history.json']);

        this._dirFile = Gio.File.new_for_path(dirPath);
        this._file = Gio.File.new_for_path(filePath);
        this._decoder = new TextDecoder('utf-8');
        this._encoder = new TextEncoder();

        this._cancellable = new Gio.Cancellable();
        this._saveTimeoutId = 0;
        this._pendingData = null;
        this._writing = false;
        this._destroyed = false;
    }

    async load() {
        if (this._destroyed)
            return [];

        try {
            const bytes = await loadContentsAsync(this._file, this._cancellable);
            if (this._destroyed)
                return [];

            const raw = this._decoder.decode(bytes).trim();
            if (!raw)
                return [];

            const parsed = JSON.parse(raw);
            if (!Array.isArray(parsed))
                return [];

            return parsed.filter(
                item => item &&
                    typeof item.text === 'string' &&
                    item.text.length > 0
            );
        } catch (err) {
            if (
                err.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND) ||
                err.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED)
            ) {
                return [];
            }
            console.error('[clipboard-manager@haci] Failed to load history:', err);
            return [];
        }
    }

    scheduleSave(items) {
        if (this._destroyed)
            return;

        this._pendingData = JSON.stringify(items);

        if (this._saveTimeoutId) {
            GLib.source_remove(this._saveTimeoutId);
            this._saveTimeoutId = 0;
        }

        this._saveTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, SAVE_DEBOUNCE_MS, () => {
            this._saveTimeoutId = 0;
            this._flushQueue();
            return GLib.SOURCE_REMOVE;
        });
    }

    async _flushQueue() {
        if (this._writing || this._destroyed || this._pendingData === null)
            return;

        this._writing = true;
        try {
            while (this._pendingData !== null && !this._destroyed) {
                const payload = this._pendingData;
                this._pendingData = null;

                await ensureDirectoryAsync(this._dirFile, this._cancellable);
                if (this._destroyed)
                    return;

                const bytes = new GLib.Bytes(this._encoder.encode(payload));
                await replaceContentsBytesAsync(this._file, bytes, this._cancellable);
            }
        } catch (err) {
            if (!err.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                console.error('[clipboard-manager@haci] Failed to save history:', err);
        } finally {
            this._writing = false;
        }
    }

    destroy() {
        this._destroyed = true;

        if (this._saveTimeoutId) {
            GLib.source_remove(this._saveTimeoutId);
            this._saveTimeoutId = 0;
        }

        if (this._pendingData !== null) {
            // Fire-and-forget final async write without blocking main thread
            const payload = this._pendingData;
            this._pendingData = null;
            const bytes = new GLib.Bytes(this._encoder.encode(payload));
            ensureDirectoryAsync(this._dirFile, null)
                .then(() => replaceContentsBytesAsync(this._file, bytes, null))
                .catch(err => console.error('[clipboard-manager@haci] Final save error:', err));
        }

        if (this._cancellable) {
            this._cancellable.cancel();
            this._cancellable = null;
        }
    }
}
