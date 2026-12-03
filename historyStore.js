export class HistoryStore {
    constructor(storage, limit = 50) {
        this._storage = storage;
        this._limit = Math.max(10, limit);
        this._items = [];
        this._listeners = new Set();
        this._nextId = 1;
        this._destroyed = false;
    }

    async load() {
        const loaded = await this._storage.load();
        if (this._destroyed)
            return;

        const seen = new Set();
        const normalized = [];

        for (const raw of loaded) {
            if (seen.has(raw.text))
                continue;
            seen.add(raw.text);
            normalized.push({
                id: typeof raw.id === 'string' && raw.id ? raw.id : this._generateId(),
                text: raw.text,
                pinned: Boolean(raw.pinned),
                timestamp: typeof raw.timestamp === 'number' ? raw.timestamp : Date.now(),
            });
        }

        this._items = normalized;
        this._enforceLimit();
        this._notify();
    }

    onChange(listener) {
        this._listeners.add(listener);
        return () => this._listeners.delete(listener);
    }

    setLimit(limit) {
        const clamped = Math.max(10, Math.min(500, Math.floor(limit)));
        if (clamped === this._limit)
            return;

        this._limit = clamped;
        if (this._enforceLimit()) {
            this._persist();
            this._notify();
        }
    }

    addItem(text) {
        if (this._destroyed || typeof text !== 'string' || text.trim().length === 0)
            return false;

        const existingIndex = this._items.findIndex(item => item.text === text);
        const now = Date.now();

        if (existingIndex !== -1) {
            const [existing] = this._items.splice(existingIndex, 1);
            existing.timestamp = now;
            this._items.unshift(existing);
        } else {
            this._items.unshift({
                id: this._generateId(),
                text,
                pinned: false,
                timestamp: now,
            });
            this._enforceLimit();
        }

        this._persist();
        this._notify();
        return true;
    }

    togglePin(id) {
        const idx = this._items.findIndex(item => item.id === id);
        if (idx === -1)
            return;

        const [item] = this._items.splice(idx, 1);
        item.pinned = !item.pinned;
        item.timestamp = Date.now();
        this._items.unshift(item);

        if (!item.pinned)
            this._enforceLimit();

        this._persist();
        this._notify();
    }

    deleteItem(id) {
        const idx = this._items.findIndex(item => item.id === id);
        if (idx === -1)
            return;

        this._items.splice(idx, 1);
        this._persist();
        this._notify();
    }

    clearUnpinned() {
        const before = this._items.length;
        this._items = this._items.filter(item => item.pinned);
        if (this._items.length !== before) {
            this._persist();
            this._notify();
        }
    }

    getPinned() {
        return this._items.filter(item => item.pinned);
    }

    getUnpinned() {
        return this._items.filter(item => !item.pinned);
    }

    getTotalCount() {
        return this._items.length;
    }

    _enforceLimit() {
        let unpinnedCount = 0;
        const next = [];
        let trimmed = false;

        for (const item of this._items) {
            if (item.pinned) {
                next.push(item);
            } else if (unpinnedCount < this._limit) {
                next.push(item);
                unpinnedCount++;
            } else {
                trimmed = true;
            }
        }

        if (trimmed)
            this._items = next;

        return trimmed;
    }

    _generateId() {
        return `${Date.now().toString(36)}-${(this._nextId++).toString(36)}`;
    }

    _persist() {
        if (!this._destroyed)
            this._storage.scheduleSave(this._items);
    }

    _notify() {
        if (this._destroyed)
            return;

        for (const listener of this._listeners) {
            try {
                listener();
            } catch (err) {
                console.error('[clipboard-manager@haci] Store listener error:', err);
            }
        }
    }

    destroy() {
        this._destroyed = true;
        this._listeners.clear();
        this._items = [];
    }
}
