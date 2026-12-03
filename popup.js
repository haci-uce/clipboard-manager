import Clutter from 'gi://Clutter';
import Pango from 'gi://Pango';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const POPUP_WIDTH = 360;
const POPUP_MAX_HEIGHT = 440;
const SCREEN_MARGIN = 12;
const CURSOR_OFFSET = 10;
const MAX_PREVIEW_CHARS = 180;

function formatPreviewText(text) {
    const cleaned = text
        .replace(/\r\n?/g, '\n')
        .split('\n')
        .map(line => line.trim())
        .filter(line => line.length > 0)
        .slice(0, 2)
        .join('\n');

    const base = cleaned || text.trim();
    if (base.length > MAX_PREVIEW_CHARS)
        return `${base.slice(0, MAX_PREVIEW_CHARS - 1)}…`;

    return base;
}

export class ClipboardPopup {
    constructor({ store, onSelectItem }) {
        this._store = store;
        this._onSelectItem = onSelectItem;

        this._isOpen = false;
        this._grab = null;
        this._cardCaptureId = 0;
        this._stageEventId = 0;
        this._focusWindowId = 0;
        this._overviewShowingId = 0;
        this._searchVisible = false;
        this._searchQuery = '';
        this._destroyed = false;

        // Dragging state & user-adjusted position
        this._dragging = false;
        this._dragGrab = null;
        this._dragPointerStartX = 0;
        this._dragPointerStartY = 0;
        this._dragCardStartX = 0;
        this._dragCardStartY = 0;
        this._dragCardW = POPUP_WIDTH;
        this._dragCardH = 200;
        this._customPosition = null;

        this._signalIds = [];
        this._unsubscribeStore = this._store.onChange(() => {
            if (this._isOpen && !this._destroyed)
                this._renderList();
        });

        this._buildUI();
    }

    _buildUI() {
        // Full-stage transparent reactive backdrop kept as a SIBLING behind _card
        // so ANY click outside _card (desktop, same window, other window, panel)
        // hits _backdrop immediately WITHOUT stealing keyboard/cursor focus or
        // interfering with _card's layout/buttons.
        this._backdrop = new Clutter.Actor({
            reactive: true,
            visible: false,
            x: 0,
            y: 0,
        });

        this._connect(this._backdrop, 'button-press-event', () => {
            if (this._dragging)
                return Clutter.EVENT_PROPAGATE;

            this.close();
            return Clutter.EVENT_STOP;
        });

        this._connect(this._backdrop, 'touch-event', (_actor, event) => {
            if (this._dragging || event.type() !== Clutter.EventType.TOUCH_BEGIN)
                return Clutter.EVENT_PROPAGATE;

            this.close();
            return Clutter.EVENT_STOP;
        });

        this._card = new St.BoxLayout({
            style_class: 'cm-popup-card',
            orientation: Clutter.Orientation.VERTICAL,
            reactive: true,
            can_focus: false,
            visible: false,
            width: POPUP_WIDTH,
        });

        // Header bar (left portion is mouse-draggable without changing cursor)
        const header = new St.BoxLayout({
            style_class: 'cm-header',
            orientation: Clutter.Orientation.HORIZONTAL,
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });

        this._dragHandle = new St.BoxLayout({
            style_class: 'cm-drag-handle',
            orientation: Clutter.Orientation.HORIZONTAL,
            reactive: true,
            can_focus: false,
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });

        this._titleLabel = new St.Label({
            style_class: 'cm-title',
            text: 'Pano',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._dragHandle.add_child(this._titleLabel);

        this._connect(this._dragHandle, 'button-press-event', (_actor, event) => {
            if (event.get_button() !== Clutter.BUTTON_PRIMARY)
                return Clutter.EVENT_PROPAGATE;

            const [ex, ey] = event.get_coords();
            const [cx, cy] = this._card.get_position();
            const [cw, ch] = this._card.get_size();

            this._dragging = true;
            this._dragPointerStartX = ex;
            this._dragPointerStartY = ey;
            this._dragCardStartX = cx;
            this._dragCardStartY = cy;
            this._dragCardW = cw > 0 ? cw : POPUP_WIDTH;
            this._dragCardH = ch > 0 ? ch : 200;

            if (!this._dragGrab)
                this._dragGrab = global.stage.grab(this._dragHandle);

            this._card.add_style_class_name('cm-popup-dragging');
            return Clutter.EVENT_STOP;
        });

        this._connect(this._dragHandle, 'motion-event', (_actor, event) => {
            if (!this._dragging)
                return Clutter.EVENT_PROPAGATE;

            if ((event.get_state() & Clutter.ModifierType.BUTTON1_MASK) === 0) {
                this._finishDrag();
                return Clutter.EVENT_PROPAGATE;
            }

            const [ex, ey] = event.get_coords();
            const rawX = this._dragCardStartX + (ex - this._dragPointerStartX);
            const rawY = this._dragCardStartY + (ey - this._dragPointerStartY);
            this._moveCardClamped(rawX, rawY, this._dragCardW, this._dragCardH, ex, ey);

            return Clutter.EVENT_STOP;
        });

        this._connect(this._dragHandle, 'button-release-event', (_actor, event) => {
            if (!this._dragging || event.get_button() !== Clutter.BUTTON_PRIMARY)
                return Clutter.EVENT_PROPAGATE;

            this._finishDrag();
            return Clutter.EVENT_STOP;
        });

        header.add_child(this._dragHandle);

        this._searchToggleBtn = new St.Button({
            style_class: 'cm-header-btn',
            can_focus: false,
            accessible_name: 'Ara',
            child: new St.Icon({
                icon_name: 'system-search-symbolic',
                style_class: 'cm-header-icon',
            }),
        });
        this._connect(this._searchToggleBtn, 'clicked', () => {
            this._toggleSearch();
        });
        header.add_child(this._searchToggleBtn);

        this._clearBtn = new St.Button({
            style_class: 'cm-header-btn cm-clear-btn',
            can_focus: false,
            accessible_name: 'Tümünü Temizle',
            child: new St.Icon({
                icon_name: 'edit-clear-all-symbolic',
                style_class: 'cm-header-icon',
            }),
        });
        this._connect(this._clearBtn, 'clicked', () => {
            this._store.clearUnpinned();
        });
        header.add_child(this._clearBtn);

        this._closeBtn = new St.Button({
            style_class: 'cm-header-btn cm-close-btn',
            can_focus: false,
            accessible_name: 'Kapat',
            child: new St.Icon({
                icon_name: 'window-close-symbolic',
                style_class: 'cm-header-icon',
            }),
        });
        this._connect(this._closeBtn, 'clicked', () => {
            this.close();
        });
        header.add_child(this._closeBtn);

        this._card.add_child(header);

        // Search entry (HIDDEN by default; only takes modal focus when opened)
        this._searchContainer = new St.BoxLayout({
            style_class: 'cm-search-container',
            orientation: Clutter.Orientation.HORIZONTAL,
            visible: false,
            x_expand: true,
        });

        this._searchEntry = new St.Entry({
            style_class: 'cm-search-entry',
            hint_text: 'Geçmişte ara...',
            can_focus: true,
            x_expand: true,
        });
        this._connect(this._searchEntry.clutter_text, 'text-changed', () => {
            this._searchQuery = this._searchEntry.get_text().trim().toLowerCase();
            this._renderList();
        });
        this._searchContainer.add_child(this._searchEntry);
        this._card.add_child(this._searchContainer);

        // Scrollable list
        this._scrollView = new St.ScrollView({
            style_class: 'cm-scroll-view',
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
            overlay_scrollbars: true,
            x_expand: true,
            y_expand: true,
        });

        this._listBox = new St.BoxLayout({
            style_class: 'cm-list-box',
            orientation: Clutter.Orientation.VERTICAL,
            x_expand: true,
        });
        this._scrollView.set_child(this._listBox);
        this._card.add_child(this._scrollView);
    }

    _connect(obj, signal, callback) {
        const id = obj.connect(signal, callback);
        this._signalIds.push({ obj, id });
        return id;
    }

    _isPointInsideCard(x, y) {
        const [cx, cy] = this._card.get_transformed_position();
        const [cw, ch] = this._card.get_transformed_size();
        return x >= cx && x <= cx + cw && y >= cy && y <= cy + ch;
    }

    toggle() {
        if (this._destroyed)
            return;

        if (this._isOpen)
            this.close();
        else
            this.open();
    }

    open() {
        if (this._isOpen || this._destroyed)
            return;

        // Always start with search hidden and WITHOUT stealing keyboard focus
        this._setSearchVisible(false);
        this._renderList();

        this._backdrop.set_position(0, 0);
        this._backdrop.set_size(global.stage.width, global.stage.height);

        if (!this._backdrop.get_parent())
            Main.uiGroup.add_child(this._backdrop);
        if (!this._card.get_parent())
            Main.uiGroup.add_child(this._card);

        Main.uiGroup.set_child_above_sibling(this._card, this._backdrop);

        this._backdrop.show();
        this._card.show();
        this._positionCard();

        this._isOpen = true;
        this._attachStageListener();
    }

    close() {
        if (!this._isOpen)
            return;

        this._isOpen = false;
        this._endDrag();
        this._detachStageListener();
        this._setSearchVisible(false);

        if (this._card) {
            this._card.hide();
            if (this._card.get_parent())
                Main.uiGroup.remove_child(this._card);
        }

        if (this._backdrop) {
            this._backdrop.hide();
            if (this._backdrop.get_parent())
                Main.uiGroup.remove_child(this._backdrop);
        }
    }

    _attachStageListener() {
        if (!this._stageEventId) {
            this._stageEventId = global.stage.connect('captured-event', (_stage, event) => {
                if (!this._isOpen)
                    return Clutter.EVENT_PROPAGATE;

                const type = event.type();
                if (type === Clutter.EventType.KEY_PRESS && event.get_key_symbol() === Clutter.KEY_Escape) {
                    this.close();
                    return Clutter.EVENT_STOP;
                }

                // When search modal is active, also close on outside click/touch
                if (this._grab && !this._dragging &&
                    (type === Clutter.EventType.BUTTON_PRESS || type === Clutter.EventType.TOUCH_BEGIN)) {
                    const [ex, ey] = event.get_coords();
                    if (!this._isPointInsideCard(ex, ey)) {
                        this.close();
                        return Clutter.EVENT_STOP;
                    }
                }

                return Clutter.EVENT_PROPAGATE;
            });
        }

        if (!this._focusWindowId) {
            this._focusWindowId = global.display.connect('notify::focus-window', () => {
                if (this._isOpen && !this._grab && !this._dragging)
                    this.close();
            });
        }

        if (!this._overviewShowingId) {
            this._overviewShowingId = Main.overview.connect('showing', () => {
                if (this._isOpen)
                    this.close();
            });
        }
    }

    _detachStageListener() {
        if (this._stageEventId) {
            global.stage.disconnect(this._stageEventId);
            this._stageEventId = 0;
        }
        if (this._focusWindowId) {
            global.display.disconnect(this._focusWindowId);
            this._focusWindowId = 0;
        }
        if (this._overviewShowingId) {
            Main.overview.disconnect(this._overviewShowingId);
            this._overviewShowingId = 0;
        }
    }

    _finishDrag() {
        if (this._card) {
            const [cx, cy] = this._card.get_position();
            this._customPosition = { x: Math.round(cx), y: Math.round(cy) };
        }
        this._endDrag();
    }

    _endDrag() {
        if (this._dragGrab) {
            this._dragGrab.dismiss();
            this._dragGrab = null;
        }

        if (!this._dragging)
            return;

        this._dragging = false;
        this._card?.remove_style_class_name('cm-popup-dragging');
    }

    _toggleSearch() {
        this._setSearchVisible(!this._searchVisible);
    }

    _setSearchVisible(visible) {
        this._searchVisible = visible;
        this._searchContainer.visible = visible;

        if (visible) {
            this._searchToggleBtn.add_style_class_name('cm-header-btn-active');
            // Temporarily acquire modal focus ONLY while typing in search
            if (!this._grab && this._isOpen) {
                const grab = Main.pushModal(this._card, {
                    actionMode: Shell.ActionMode.POPUP,
                });
                if (grab) {
                    this._grab = grab;
                    this._attachCardModalCapture();
                }
            }
            this._searchEntry.grab_key_focus();
        } else {
            this._searchToggleBtn.remove_style_class_name('cm-header-btn-active');
            if (this._searchEntry.get_text().length > 0)
                this._searchEntry.set_text('');
            this._searchQuery = '';

            // Release modal grab immediately so focus returns to active app cursor
            this._detachCardModalCapture();
            if (this._grab) {
                Main.popModal(this._grab);
                this._grab = null;
            }
        }
    }

    _attachCardModalCapture() {
        if (this._cardCaptureId || !this._card)
            return;

        this._cardCaptureId = this._card.connect('captured-event', (_actor, event) => {
            if (!this._isOpen || !this._grab)
                return Clutter.EVENT_PROPAGATE;

            const type = event.type();
            if (type === Clutter.EventType.KEY_PRESS && event.get_key_symbol() === Clutter.KEY_Escape) {
                this.close();
                return Clutter.EVENT_STOP;
            }

            if (!this._dragging &&
                (type === Clutter.EventType.BUTTON_PRESS || type === Clutter.EventType.TOUCH_BEGIN)) {
                const [ex, ey] = event.get_coords();
                if (!this._isPointInsideCard(ex, ey)) {
                    this.close();
                    return Clutter.EVENT_STOP;
                }
            }

            return Clutter.EVENT_PROPAGATE;
        });
    }

    _detachCardModalCapture() {
        if (this._cardCaptureId && this._card) {
            this._card.disconnect(this._cardCaptureId);
            this._cardCaptureId = 0;
        }
    }

    _getMonitorWorkAreaAt(px, py) {
        let monitorIndex = Main.layoutManager.primaryIndex;

        for (let i = 0; i < Main.layoutManager.monitors.length; i++) {
            const m = Main.layoutManager.monitors[i];
            if (px >= m.x && px < m.x + m.width && py >= m.y && py < m.y + m.height) {
                monitorIndex = i;
                break;
            }
        }

        return Main.layoutManager.getWorkAreaForMonitor(monitorIndex);
    }

    _moveCardClamped(rawX, rawY, cardW, cardH, refX, refY) {
        const workArea = this._getMonitorWorkAreaAt(refX, refY);
        const minX = workArea.x + SCREEN_MARGIN;
        const minY = workArea.y + SCREEN_MARGIN;
        const maxX = Math.max(minX, workArea.x + workArea.width - cardW - SCREEN_MARGIN);
        const maxY = Math.max(minY, workArea.y + workArea.height - cardH - SCREEN_MARGIN);

        const x = Math.max(minX, Math.min(rawX, maxX));
        const y = Math.max(minY, Math.min(rawY, maxY));

        this._card.set_position(Math.round(x), Math.round(y));
    }

    _positionCard() {
        const [, natHeight] = this._card.get_preferred_height(POPUP_WIDTH);
        const cardHeight = Math.min(Math.max(natHeight, 120), POPUP_MAX_HEIGHT);

        if (this._customPosition) {
            const { x, y } = this._customPosition;
            this._moveCardClamped(x, y, POPUP_WIDTH, cardHeight, x + POPUP_WIDTH / 2, y + cardHeight / 2);
            return;
        }

        const [px, py] = global.get_pointer();
        const workArea = this._getMonitorWorkAreaAt(px, py);

        let x = px + CURSOR_OFFSET;
        let y = py + CURSOR_OFFSET;

        const maxX = workArea.x + workArea.width - POPUP_WIDTH - SCREEN_MARGIN;
        const maxY = workArea.y + workArea.height - cardHeight - SCREEN_MARGIN;

        if (x > maxX)
            x = px - POPUP_WIDTH - CURSOR_OFFSET;
        if (y > maxY)
            y = py - cardHeight - CURSOR_OFFSET;

        x = Math.max(workArea.x + SCREEN_MARGIN, Math.min(x, maxX));
        y = Math.max(workArea.y + SCREEN_MARGIN, Math.min(y, maxY));

        this._card.set_position(Math.round(x), Math.round(y));
    }

    _renderList() {
        this._listBox.destroy_all_children();

        const query = this._searchQuery;
        const filterFn = item => !query || item.text.toLowerCase().includes(query);

        const pinned = this._store.getPinned().filter(filterFn);
        const unpinned = this._store.getUnpinned().filter(filterFn);

        this._clearBtn.reactive = this._store.getUnpinned().length > 0;
        this._clearBtn.opacity = this._clearBtn.reactive ? 255 : 100;

        if (pinned.length === 0 && unpinned.length === 0) {
            const emptyLabel = new St.Label({
                style_class: 'cm-empty-label',
                text: query ? 'Eşleşen öğe bulunamadı' : 'Pano geçmişi boş',
                x_align: Clutter.ActorAlign.CENTER,
                x_expand: true,
            });
            this._listBox.add_child(emptyLabel);
            return;
        }

        if (pinned.length > 0) {
            this._listBox.add_child(this._createSectionLabel('Sabitlenenler'));
            for (const item of pinned)
                this._listBox.add_child(this._createItemRow(item));
        }

        if (unpinned.length > 0) {
            if (pinned.length > 0)
                this._listBox.add_child(this._createSectionLabel('Son Kopyalananlar'));

            for (const item of unpinned)
                this._listBox.add_child(this._createItemRow(item));
        }
    }

    _createSectionLabel(title) {
        return new St.Label({
            style_class: 'cm-section-label',
            text: title,
            x_expand: true,
        });
    }

    _createItemRow(item) {
        const row = new St.BoxLayout({
            style_class: item.pinned ? 'cm-item-row cm-item-row-pinned' : 'cm-item-row',
            orientation: Clutter.Orientation.HORIZONTAL,
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });

        const label = new St.Label({
            style_class: 'cm-item-label',
            text: formatPreviewText(item.text),
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        label.clutter_text.line_wrap = true;
        label.clutter_text.line_wrap_mode = Pango.WrapMode.WORD_CHAR;
        label.clutter_text.ellipsize = Pango.EllipsizeMode.END;

        const selectBtn = new St.Button({
            style_class: 'cm-item-select-btn',
            can_focus: false,
            x_expand: true,
            x_align: Clutter.ActorAlign.FILL,
            child: label,
        });
        selectBtn.connect('clicked', () => {
            this.close();
            if (this._onSelectItem)
                this._onSelectItem(item);
        });
        row.add_child(selectBtn);

        const actionsBox = new St.BoxLayout({
            style_class: 'cm-item-actions',
            orientation: Clutter.Orientation.HORIZONTAL,
            y_align: Clutter.ActorAlign.CENTER,
        });

        const pinBtn = new St.Button({
            style_class: item.pinned ? 'cm-action-btn cm-pin-btn-active' : 'cm-action-btn',
            can_focus: false,
            accessible_name: item.pinned ? 'Sabitlemeyi Kaldır' : 'Sabitle',
            child: new St.Icon({
                icon_name: 'view-pin-symbolic',
                style_class: 'cm-action-icon',
            }),
        });
        pinBtn.connect('clicked', () => {
            this._store.togglePin(item.id);
        });
        actionsBox.add_child(pinBtn);

        const deleteBtn = new St.Button({
            style_class: 'cm-action-btn cm-delete-btn',
            can_focus: false,
            accessible_name: 'Sil',
            child: new St.Icon({
                icon_name: 'window-close-symbolic',
                style_class: 'cm-action-icon',
            }),
        });
        deleteBtn.connect('clicked', () => {
            this._store.deleteItem(item.id);
        });
        actionsBox.add_child(deleteBtn);

        row.add_child(actionsBox);
        return row;
    }

    destroy() {
        this._destroyed = true;
        this.close();

        if (this._unsubscribeStore) {
            this._unsubscribeStore();
            this._unsubscribeStore = null;
        }

        for (const { obj, id } of this._signalIds) {
            try {
                obj.disconnect(id);
            } catch {
                // Ignore if actor was already disposed
            }
        }
        this._signalIds = [];

        if (this._card) {
            this._card.destroy();
            this._card = null;
        }

        if (this._backdrop) {
            this._backdrop.destroy();
            this._backdrop = null;
        }

        this._dragHandle = null;
        this._titleLabel = null;
        this._searchToggleBtn = null;
        this._clearBtn = null;
        this._closeBtn = null;
        this._searchContainer = null;
        this._searchEntry = null;
        this._scrollView = null;
        this._listBox = null;
        this._store = null;
        this._onSelectItem = null;
        this._customPosition = null;
    }
}
