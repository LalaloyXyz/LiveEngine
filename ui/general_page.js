import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';
import GObject from 'gi://GObject';

import { Keys } from '../enums.js';
import { logError } from '../utils/logging.js';

export var GeneralPage = GObject.registerClass(
class LiveEngineGeneralPage extends Adw.PreferencesPage {
    _init(settings) {
        super._init({
            title: 'Main Screen',
            icon_name: 'video-display-symbolic',
            name: 'MainScreenPage',
        });

        this._settings = settings;
        this._preview = this._buildPreview();
        this.add(this._preview.group);

        const group = new Adw.PreferencesGroup({
            title: 'Wallpaper',
            description: 'Choose and control your desktop video wallpaper.',
        });
        group.add(this._buildEnabledRow());
        group.add(this._buildPathRow());
        group.add(this._buildScalingRow());
        this.add(group);

        const lockScreen = new Adw.PreferencesGroup({title: 'Lock Screen'});
        const lockScreenRow = new Adw.SwitchRow({
            title: 'Show wallpaper on lock screen',
            subtitle: 'Use the Main Screen video on the lock screen',
        });
        settings.bind(Keys.LOCKSCREEN_ENABLED, lockScreenRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        lockScreen.add(lockScreenRow);
        this.add(lockScreen);
    }

    _buildPreview() {
        const group = new Adw.PreferencesGroup({title: 'Preview'});
        const row = new Adw.PreferencesRow({activatable: false});
        const video = new Gtk.Video({
            hexpand: true,
            vexpand: true,
            height_request: 220,
            autoplay: true,
            loop: true,
            can_target: false,
            focusable: false,
            sensitive: false,
        });
        video.connect('notify::media-stream', () => video.get_media_stream()?.set_muted(true));
        const path = this._settings.get_string(Keys.VIDEO_PATH);
        if (path) {
            video.set_filename(path);
            video.get_media_stream()?.set_muted(true);
        }
        row.set_child(video);
        group.add(row);
        return {group, video};
    }

    _buildEnabledRow() {
        const row = new Adw.SwitchRow({
            title: 'Live wallpaper',
            subtitle: 'Start or stop the live wallpaper',
        });
        this._settings.bind(Keys.ENABLED, row, 'active', Gio.SettingsBindFlags.DEFAULT);
        return row;
    }

    _buildScalingRow() {
        const row = new Adw.ComboRow({
            title: 'Scaling mode',
            subtitle: 'How the video is scaled to fit the screen',
            model: new Gtk.StringList({
                strings: ['Stretch', 'Fit', 'Cover'],
            }),
        });

        row.set_selected(this._settings.get_int(Keys.SCALING_MODE));
        row.connect('notify::selected', r => {
            this._settings.set_int(Keys.SCALING_MODE, r.selected);
        });

        return row;
    }

    _buildPathRow() {
        const path = this._settings.get_string(Keys.VIDEO_PATH);

        const row = new Adw.ActionRow({
            title: 'File',
            subtitle: path !== '' ? path : 'None',
        });

        const button = new Adw.ButtonContent({
            icon_name: 'document-open-symbolic',
            label: 'Browse',
        });

        row.activatable_widget = button;
        row.add_suffix(button);
        row.connect('activated', () => this._openFileDialog(row));

        return row;
    }

    _openFileDialog(row) {
        const filters = new Gio.ListStore({ item_type: Gtk.FileFilter });

        const allFilter = new Gtk.FileFilter();
        allFilter.set_name('Video and GIF files');
        allFilter.add_mime_type('video/*');
        allFilter.add_mime_type('image/gif');

        // Separate filters so the user can narrow down if needed.
        const videoFilter = new Gtk.FileFilter();
        videoFilter.set_name('Video files');
        videoFilter.add_mime_type('video/*');

        const gifFilter = new Gtk.FileFilter();
        gifFilter.set_name('GIF images');
        gifFilter.add_mime_type('image/gif');

        filters.append(allFilter);
        filters.append(videoFilter);
        filters.append(gifFilter);

        const dialog = new Gtk.FileDialog({ title: 'Select Video or GIF File' });
        dialog.set_filters(filters);

        const videoPath = this._settings.get_string(Keys.VIDEO_PATH);
        if (videoPath) {
            const file = Gio.File.new_for_path(videoPath);
            const parent = file.get_parent();
            if (parent)
                dialog.set_initial_folder(parent);
        }

        const window = row.get_root();
        dialog.open(window, null, (d, result) => {
            try {
                const file = d.open_finish(result);
                if (file) {
                    row.subtitle = file.get_path();
                    this._settings.set_string(Keys.VIDEO_PATH, file.get_path());
                    this._preview.video.set_filename(file.get_path());
                } else {
                    row.subtitle = 'None';
                    this._settings.set_string(Keys.VIDEO_PATH, '');
                    this._preview.video.set_file(null);
                }
            } catch (e) {
                logError(`Error selecting file: ${e}`);
            }
        });
    }
});
