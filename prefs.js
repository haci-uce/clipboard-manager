import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';

import { ExtensionPreferences } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

const DEFAULT_SHORTCUT = '<Alt>v';

const MODIFIER_KEYS = new Set([
    Gdk.KEY_Shift_L, Gdk.KEY_Shift_R,
    Gdk.KEY_Control_L, Gdk.KEY_Control_R,
    Gdk.KEY_Alt_L, Gdk.KEY_Alt_R,
    Gdk.KEY_Super_L, Gdk.KEY_Super_R,
    Gdk.KEY_Meta_L, Gdk.KEY_Meta_R,
    Gdk.KEY_Hyper_L, Gdk.KEY_Hyper_R,
    Gdk.KEY_ISO_Level3_Shift,
    Gdk.KEY_Caps_Lock,
    Gdk.KEY_Num_Lock,
]);

export default class ClipboardManagerPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();

        const page = new Adw.PreferencesPage({
            title: 'Genel',
            icon_name: 'edit-paste-symbolic',
        });
        window.add(page);

        // History & Clipboard group
        const generalGroup = new Adw.PreferencesGroup({
            title: 'Pano Ayarları',
            description: 'Arka planda saklanan pano geçmişi ve kopyalama davranışını yapılandırın.',
        });
        page.add(generalGroup);

        // 1. History limit
        const limitRow = new Adw.SpinRow({
            title: 'Geçmiş Limiti',
            subtitle: 'Sabitlenmemiş en fazla kaç metin öğesinin saklanacağı',
            adjustment: new Gtk.Adjustment({
                lower: 10,
                upper: 500,
                step_increment: 5,
                page_increment: 25,
                value: settings.get_int('history-limit'),
            }),
        });
        settings.bind('history-limit', limitRow, 'value', Gio.SettingsBindFlags.DEFAULT);
        generalGroup.add(limitRow);

        // 2. Plain text copy toggle
        const plainTextRow = new Adw.SwitchRow({
            title: 'Düz Metin Kopyalama',
            subtitle: 'Satır sonlarını normalize eder ve kontrol karakterlerini temizleyerek saf düz metin kopyalar',
        });
        settings.bind('plain-text-only', plainTextRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        generalGroup.add(plainTextRow);

        // Shortcut group
        const shortcutGroup = new Adw.PreferencesGroup({
            title: 'Kısayol',
            description: 'Yüzen pano penceresini açıp kapatan global klavye kısayolu.',
        });
        page.add(shortcutGroup);

        // 3. Keyboard shortcut row
        const shortcutRow = new Adw.ActionRow({
            title: 'Pano Penceresini Aç/Kapat',
            subtitle: 'Varsayılan: Alt+V',
        });

        const shortcutBox = new Gtk.Box({
            orientation: Gtk.Orientation.HORIZONTAL,
            spacing: 8,
            valign: Gtk.Align.CENTER,
        });

        const currentAccels = settings.get_strv('toggle-shortcut');
        const shortcutLabel = new Gtk.ShortcutLabel({
            accelerator: currentAccels[0] || DEFAULT_SHORTCUT,
            disabled_text: 'Atanmadı',
            valign: Gtk.Align.CENTER,
        });
        shortcutBox.append(shortcutLabel);

        const changeBtn = new Gtk.Button({
            label: 'Değiştir',
            valign: Gtk.Align.CENTER,
        });
        changeBtn.connect('clicked', () => {
            this._openShortcutDialog(window, settings);
        });
        shortcutBox.append(changeBtn);

        const resetBtn = new Gtk.Button({
            icon_name: 'edit-undo-symbolic',
            tooltip_text: 'Varsayılana Sıfırla (Alt+V)',
            valign: Gtk.Align.CENTER,
        });
        resetBtn.connect('clicked', () => {
            settings.set_strv('toggle-shortcut', [DEFAULT_SHORTCUT]);
        });
        shortcutBox.append(resetBtn);

        shortcutRow.add_suffix(shortcutBox);
        shortcutGroup.add(shortcutRow);

        const shortcutChangedId = settings.connect('changed::toggle-shortcut', () => {
            const accels = settings.get_strv('toggle-shortcut');
            shortcutLabel.set_accelerator(accels[0] || '');
        });

        window.connect('close-request', () => {
            settings.disconnect(shortcutChangedId);
            return false;
        });
    }

    _openShortcutDialog(parentWindow, settings) {
        const dialog = new Gtk.Window({
            title: 'Yeni Kısayol Belirle',
            transient_for: parentWindow,
            modal: true,
            resizable: false,
            default_width: 360,
            default_height: 150,
        });

        const box = new Gtk.Box({
            orientation: Gtk.Orientation.VERTICAL,
            spacing: 12,
            margin_top: 24,
            margin_bottom: 24,
            margin_start: 24,
            margin_end: 24,
            valign: Gtk.Align.CENTER,
        });

        const promptLabel = new Gtk.Label({
            label: 'Yeni kısayol tuş kombinasyonuna basın...',
            wrap: true,
            justify: Gtk.Justification.CENTER,
        });
        box.append(promptLabel);

        const hintLabel = new Gtk.Label({
            label: 'İptal etmek için Esc tuşuna basın. En az bir değiştirici tuş (Alt, Ctrl, Super) kullanın.',
            wrap: true,
            justify: Gtk.Justification.CENTER,
            css_classes: ['dim-label', 'caption'],
        });
        box.append(hintLabel);

        dialog.set_child(box);

        const keyController = new Gtk.EventControllerKey();
        keyController.connect('key-pressed', (_controller, keyval, _keycode, state) => {
            const mask = state & Gtk.accelerator_get_default_mod_mask();

            if (keyval === Gdk.KEY_Escape && mask === 0) {
                dialog.close();
                return Gdk.EVENT_STOP;
            }

            if (MODIFIER_KEYS.has(keyval))
                return Gdk.EVENT_STOP;

            if (mask === 0) {
                hintLabel.set_label('Lütfen Alt, Ctrl veya Super gibi bir değiştirici tuşla birlikte basın.');
                return Gdk.EVENT_STOP;
            }

            if (!Gtk.accelerator_valid(keyval, mask))
                return Gdk.EVENT_STOP;

            const accel = Gtk.accelerator_name(keyval, mask);
            if (accel) {
                settings.set_strv('toggle-shortcut', [accel]);
                dialog.close();
            }

            return Gdk.EVENT_STOP;
        });

        dialog.add_controller(keyController);
        dialog.present();
    }
}
