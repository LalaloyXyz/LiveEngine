import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as LoginManager from 'resource:///org/gnome/shell/misc/loginManager.js';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

import Shell from 'gi://Shell';
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';

import {Keys, ScalingMode} from './enums.js';
import {GstPlayerProcess} from './core/core_process.js';
import {PLAYER_ENTRYPOINT} from './player/run.js';

import {SHELL_VERSION} from './utils/shell_version.js';
import {logWarn, logError} from './utils/logging.js';
import {isGtk4PaintableSinkAvailable} from './utils/check_dependencies.js';
import {sendErrorNotification} from './utils/notifications.js';
import {WorkspaceIntegration} from './core/workspace_integration.js';

const WINDOW_TIMEOUT = 10000;
const WALLPAPER_ANIMATION_MS = 600;

export default class LiveEngineExtension extends Extension {
    enable() {
        this._resetState();
        this._settings = this.getSettings();
        const start = () => {
            this._settings.connectObject(
                'changed::general-enabled', () => this._syncEnabledState(),
                'changed::background-video-path', () => this._restartWallpaper(),
                'changed::background-video-scaling-mode', () => this._updateScalingMode(),
                'changed::lockscreen-enabled', () => this._createLockscreenBackgrounds(),
                this,
            );
            this._syncEnabledState();
        };

        if (Main.layoutManager._startingUp)
            Main.layoutManager.connectObject('startup-complete', start, this);
        else
            start();
    }

    _resetState() {
        this._backgroundActors = [];
        this._overviewBackgroundActors = [];
        this._lockscreenBackgroundActors = [];
        this._windowActor = null;
        this._window = null;
        this._player = null;
        this._pendingPlayer = null;
        this._originalGetWindowActors = null;
        this._filteredGetWindowActors = null;
        this._loginManager = null;
        this._workspaceIntegration = null;
        this._starting = false;
        this._restartRequested = false;
        this._retiringWindowActors = new Set();
        this._retiredWallpaperSources = new Map();
        this._fullscreenPaused = false;
        this._settings = null;
    }

    _syncEnabledState() {
        if (this._settings.get_boolean(Keys.ENABLED)) {
            this._startWallpaper().catch(err => logError(err));
        } else {
            this._stopWallpaper();
        }
    }

    _restartWallpaper() {
        if (!this._settings.get_boolean(Keys.ENABLED))
            return;

        if (this._starting) {
            this._restartRequested = true;
            return;
        }
        if (!this._player) {
            this._startWallpaper().catch(err => logError(err));
            return;
        }

        this._replaceWallpaper(this._settings.get_string(Keys.VIDEO_PATH))
            .catch(err => logError(err));
    }

    _updateScalingMode() {
        if (!this._player)
            return;

        this._scalingMode = this._settings.get_int(Keys.SCALING_MODE);
        this._createBackgrounds();
        this._createLockscreenBackgrounds();
        this._workspaceIntegration?.setSource(this._backgroundActors);
        this._fadeInBackgrounds();
    }

    async _startWallpaper() {
        if (this._starting || this._player || !this._settings.get_boolean(Keys.ENABLED))
            return;

        this._starting = true;
        const videoPath = this._settings.get_string(Keys.VIDEO_PATH);
        if (!videoPath) {
            logWarn('Video not set');
            this._starting = false;
            return;
        }

        if (!isGtk4PaintableSinkAvailable()) {
            sendErrorNotification(
                'The system GStreamer GTK video sink is unavailable.'
            );
            this._starting = false;
            return;
        }

        this._scalingMode = this._settings.get_int(Keys.SCALING_MODE);
        this._blurEffect = {
            name: 'live-engine-blur',
            radius: 0,
            brightness: 0.65,
        };

        this._player = this._createPlayer(videoPath);

        try {
            await this._player.run();
            if (!this._settings.get_boolean(Keys.ENABLED)) {
                this._stopWallpaper();
                return;
            }
            await this._attachWallpaper();
            this._initPowerManagement();
            this._initFullscreenVisibility();
        } catch (err) {
            this._stopWallpaper();
            logError(err);
        } finally {
            this._starting = false;
            if (this._restartRequested) {
                this._restartRequested = false;
                this._restartWallpaper();
            }
        }
    }

    _createPlayer(videoPath) {
        return new GstPlayerProcess({
            playerPath: `${this.path}/player/run.js`,
            videoPath,
            scalingMode: this._scalingMode,
            loop: true,
            volume: 0,
            useVideorate: true,
            framerate: 30,
            // Use the direct GTK sink to avoid the extra GL conversion
            // buffers used by the color-accurate path.
            colorAccurate: false,
        });
    }

    async _replaceWallpaper(videoPath) {
        this._starting = true;
        const nextPlayer = this._createPlayer(videoPath);
        this._pendingPlayer = nextPlayer;
        let old = null;
        try {
            await nextPlayer.run();
            const nextWindow = await nextPlayer.waitForWindow(WINDOW_TIMEOUT);
            if (!this._settings?.get_boolean(Keys.ENABLED) ||
                videoPath !== this._settings.get_string(Keys.VIDEO_PATH)) {
                nextPlayer.destroy();
                return;
            }

            const nextWindowActor = nextWindow.get_compositor_private();
            this._prepareWallpaperWindow(nextPlayer, nextWindow, nextWindowActor);
            old = {
                player: this._player,
                window: this._window,
                windowActor: this._windowActor,
                backgrounds: this._backgroundActors,
                overviewBackgrounds: this._overviewBackgroundActors,
                lockscreenBackgrounds: this._lockscreenBackgroundActors,
            };

            old.player.pause();
            this._player = nextPlayer;
            this._window = nextWindow;
            this._windowActor = nextWindowActor;
            this._backgroundActors = [];
            this._overviewBackgroundActors = [];
            this._lockscreenBackgroundActors = [];
            this._retiringWindowActors.add(old.windowActor);

            try {
                this._createBackgrounds();
                this._createLockscreenBackgrounds();
                for (let i = 0; i < old.overviewBackgrounds.length; i++) {
                    const next = this._overviewBackgroundActors[i];
                    const parent = old.overviewBackgrounds[i].get_parent();
                    if (next && parent === next.get_parent())
                        parent.set_child_below_sibling(old.overviewBackgrounds[i], next);
                }
                this._workspaceIntegration?.setSource(this._backgroundActors);
            } catch (err) {
                this._destroyBackgrounds();
                this._destroyOverviewBackgrounds();
                this._destroyLockscreenBackgrounds();
                this._player = old.player;
                this._window = old.window;
                this._windowActor = old.windowActor;
                this._backgroundActors = old.backgrounds;
                this._overviewBackgroundActors = old.overviewBackgrounds;
                this._lockscreenBackgroundActors = old.lockscreenBackgrounds;
                this._retiringWindowActors.delete(old.windowActor);
                this._workspaceIntegration?.setSource(old.backgrounds);
                nextWindowActor.hide();
                nextPlayer.destroy();
                old.player.play();
                if (this._fullscreenPaused)
                    old.player.pause();
                throw err;
            }

            nextPlayer.play();
            if (this._fullscreenPaused)
                nextPlayer.pause();
            this._fadeInBackgrounds();
            const source = GLib.timeout_add(GLib.PRIORITY_DEFAULT, WALLPAPER_ANIMATION_MS, () => {
                this._retiredWallpaperSources.delete(source);
                this._destroyRetiredWallpaper(old);
                return GLib.SOURCE_REMOVE;
            });
            this._retiredWallpaperSources.set(source, old);
        } catch (err) {
            if (!old)
                nextPlayer.destroy();
            if (!this._settings?.get_boolean(Keys.ENABLED))
                return;
            throw err;
        } finally {
            this._starting = false;
            if (this._pendingPlayer === nextPlayer)
                this._pendingPlayer = null;
            if (this._settings && (this._restartRequested ||
                videoPath !== this._settings.get_string(Keys.VIDEO_PATH))) {
                this._restartRequested = false;
                this._restartWallpaper();
            }
        }
    }

    async _attachWallpaper() {
        this._window = await this._player.waitForWindow(WINDOW_TIMEOUT);
        this._windowActor = this._window.get_compositor_private();
        this._prepareWallpaperWindow(this._player, this._window, this._windowActor);

        this._createBackgrounds();
        this._createLockscreenBackgrounds();
        this._workspaceIntegration = new WorkspaceIntegration();
        this._workspaceIntegration.enable(this._backgroundActors);
        this._excludeWallpaperFromWindowActors();
        this._player.play();
        this._fadeInBackgrounds();
        Main.screenShield.connectObject('active-changed', () => {
            this._syncFullscreenVisibility();
        }, this);
        Main.screenShield.connectObject('lock-screen-shown', () => {
            this._createLockscreenBackgrounds();
            this._fadeInBackgrounds();
        }, this);
        Main.layoutManager.connectObject('monitors-changed', () => {
            this._createBackgrounds();
            this._createLockscreenBackgrounds();
            this._workspaceIntegration?.setSource(this._backgroundActors);
            this._fadeInBackgrounds();
        }, this);
    }

    _prepareWallpaperWindow(player, window, windowActor) {
        try {
            window.hide_from_window_list();
        } catch (err) {
            logWarn(`Could not hide helper window from the window list: ${err}`);
        }

        try {
            if (typeof window.set_skip_taskbar === 'function')
                window.set_skip_taskbar(true);
            else
                window.skip_taskbar = true;
            if ('skip_pager' in window)
                window.skip_pager = true;
        } catch (err) {
            logWarn(`Could not hide the helper window from the taskbar: ${err}`);
        }

        try {
            window.unmake_fullscreen?.();
            if (SHELL_VERSION > 48)
                window.unmaximize();
            else
                window.unmaximize(true);
            window.stick?.();
            window.lower?.();
        } catch (err) {
            logWarn(`Could not clear helper window state: ${err}`);
        }

        if (player.shouldResize)
            window.move_resize_frame(true, 0, 0, player.w, player.h);

        const parent = windowActor.get_parent();
        if (parent)
            parent.remove_child(windowActor);

        global.stage.add_child(windowActor);
        global.stage.set_child_below_sibling(windowActor, null);
        windowActor.opacity = 0;
    }

    _createBackgrounds() {
        this._destroyBackgrounds();
        this._destroyOverviewBackgrounds();
        this._destroyLockscreenBackgrounds();

        const backgroundGroup = Main.layoutManager._backgroundGroup;
        if (!backgroundGroup)
            throw new Error('GNOME Shell background group is unavailable');

        for (const monitor of Main.layoutManager.monitors) {
            const background = new Clutter.Actor({
                reactive: false,
                opacity: 0,
                x: monitor.x,
                y: monitor.y,
                width: monitor.width,
                height: monitor.height,
                clip_to_allocation: true,
            });
            const clone = new Clutter.Clone({source: this._windowActor});

            background.add_effect(new Shell.BlurEffect(this._blurEffect));
            background.add_child(clone);
            this._applyScaling(clone, monitor.width, monitor.height);

            backgroundGroup.add_child(background);
            // Keep the wallpaper above GNOME's opaque base background, but
            // below the widgets layer when that extension is present.
            const widgetsLayer = backgroundGroup.get_children?.().find(child =>
                child !== background && child.get_style_class_name?.() === 'widget-layer'
            );
            if (widgetsLayer)
                backgroundGroup.set_child_below_sibling(background, widgetsLayer);
            else
                backgroundGroup.set_child_above_sibling(background, null);
            this._backgroundActors.push(background);
        }

        const overviewGroup = Main.layoutManager.overviewGroup;
        for (const monitor of Main.layoutManager.monitors) {
            const background = new Clutter.Actor({
                reactive: false,
                opacity: 0,
                x: monitor.x,
                y: monitor.y,
                width: monitor.width,
                height: monitor.height,
                clip_to_allocation: true,
            });
            const clone = new Clutter.Clone({source: this._windowActor, reactive: false});
            background.add_effect(new Shell.BlurEffect({
                name: 'live-engine-overview-blur',
                radius: 88,
                brightness: 0.65,
            }));
            background.add_child(clone);
            this._applyScaling(clone, monitor.width, monitor.height);
            overviewGroup.insert_child_at_index(background, 0);
            this._overviewBackgroundActors.push(background);
        }

    }

    _applyScaling(clone, targetW, targetH) {
        const {w, h} = this._player;
        clone.set_size(w, h);

        switch (this._scalingMode) {
            case ScalingMode.STRETCH:
                clone.set_scale(targetW / w, targetH / h);
                clone.set_position(0, 0);
                break;
            case ScalingMode.FIT: {
                const scale = Math.min(targetW / w, targetH / h);
                clone.set_scale(scale, scale);
                clone.set_position((targetW - w * scale) / 2, (targetH - h * scale) / 2);
                break;
            }
            default: {
                const scale = Math.max(targetW / w, targetH / h);
                clone.set_scale(scale, scale);
                clone.set_position((targetW - w * scale) / 2, (targetH - h * scale) / 2);
            }
        }
    }

    _fadeInBackgrounds() {
        for (const background of [
            ...this._backgroundActors,
            ...this._overviewBackgroundActors,
            ...this._lockscreenBackgroundActors,
        ]) {
            background.ease({
                opacity: 255,
                duration: WALLPAPER_ANIMATION_MS,
                mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            });
        }
    }

    _initPowerManagement() {
        this._loginManager = LoginManager.getLoginManager();
        this._loginManager.connectObject('prepare-for-sleep', (_manager, aboutToSleep) => {
            if (aboutToSleep)
                this._player?.pause();
            else
                this._player?.play();
        }, this);
    }

    _initFullscreenVisibility() {
        global.display.connectObject('notify::focus-window', () => {
            this._watchFocusedWindow();
        }, this);
        this._watchFocusedWindow();
    }

    _watchFocusedWindow() {
        this._focusedWindow?.disconnectObject(this);
        this._focusedWindow = global.display.focus_window;
        this._focusedWindow?.connectObject('notify::fullscreen', () => {
            this._syncFullscreenVisibility();
        }, this);
        this._syncFullscreenVisibility();
    }

    _syncFullscreenVisibility() {
        if (!this._player) {
            return;
        }

        const focused = global.display.focus_window;
        const isFullscreen = !Main.screenShield.active && focused && focused !== this._window &&
            (focused.is_fullscreen?.() ?? focused.fullscreen);
        if (isFullscreen && !this._fullscreenPaused) {
            this._fullscreenPaused = true;
            this._player.pause();
        } else if (!isFullscreen && this._fullscreenPaused) {
            this._fullscreenPaused = false;
            this._player.play();
        }
    }

    _destroyBackgrounds() {
        for (const background of this._backgroundActors)
            background.destroy();
        this._backgroundActors = [];
    }

    _destroyOverviewBackgrounds() {
        for (const background of this._overviewBackgroundActors)
            background.destroy();
        this._overviewBackgroundActors = [];
    }

    _createLockscreenBackgrounds() {
        this._destroyLockscreenBackgrounds();
        if (!this._settings?.get_boolean(Keys.LOCKSCREEN_ENABLED) || !this._windowActor)
            return;
        const backgroundGroup = Main.screenShield._dialog?._backgroundGroup;
        if (!backgroundGroup)
            return;

        for (const monitor of Main.layoutManager.monitors) {
            const background = new Clutter.Actor({
                reactive: false,
                opacity: 0,
                x: monitor.x,
                y: monitor.y,
                width: monitor.width,
                height: monitor.height,
                clip_to_allocation: true,
            });
            const clone = new Clutter.Clone({
                source: this._windowActor,
                reactive: false,
            });
            background.add_child(clone);
            this._applyScaling(clone, monitor.width, monitor.height);
            backgroundGroup.add_child(background);
            this._lockscreenBackgroundActors.push(background);
        }
    }

    _destroyLockscreenBackgrounds() {
        for (const background of this._lockscreenBackgroundActors)
            background.get_parent()?.remove_child(background);
        for (const background of this._lockscreenBackgroundActors)
            background.destroy();
        this._lockscreenBackgroundActors = [];
    }

    _excludeWallpaperFromWindowActors() {
        try {
            this._originalGetWindowActors = global.get_window_actors;
            this._filteredGetWindowActors = (...args) =>
                this._originalGetWindowActors.apply(global, args)
                    .filter(actor => actor !== this._windowActor &&
                        !this._retiringWindowActors.has(actor));
            global.get_window_actors = this._filteredGetWindowActors;
        } catch (err) {
            logWarn(`Could not exclude the wallpaper from dock window checks: ${err}`);
        }
    }

    _restoreWindowActors() {
        if (global.get_window_actors === this._filteredGetWindowActors)
            global.get_window_actors = this._originalGetWindowActors;
        this._originalGetWindowActors = null;
        this._filteredGetWindowActors = null;
        this._retiringWindowActors.clear();
    }

    _destroyRetiredWallpaper(old) {
        for (const background of [...old.backgrounds, ...old.overviewBackgrounds])
            background.destroy();
        for (const background of old.lockscreenBackgrounds) {
            background.get_parent()?.remove_child(background);
            background.destroy();
        }
        old.windowActor.hide();
        old.player.destroy();
        this._retiringWindowActors.delete(old.windowActor);
    }

    _stopWallpaper() {
        for (const [source, old] of this._retiredWallpaperSources) {
            GLib.Source.remove(source);
            this._destroyRetiredWallpaper(old);
        }
        this._retiredWallpaperSources.clear();
        Main.layoutManager.disconnectObject(this);
        Main.screenShield.disconnectObject(this);
        this._loginManager?.disconnectObject(this);
        global.display.disconnectObject(this);
        this._focusedWindow?.disconnectObject(this);
        this._focusedWindow = null;
        this._workspaceIntegration?.destroy();
        if (this._pendingPlayer && this._pendingPlayer !== this._player)
            this._pendingPlayer.destroy();
        this._pendingPlayer = null;
        this._destroyBackgrounds();
        this._destroyOverviewBackgrounds();
        this._destroyLockscreenBackgrounds();
        if (this._windowActor)
            this._windowActor.hide();
        this._player?.destroy();
        this._restoreWindowActors();
        this._windowActor = null;
        this._window = null;
        this._player = null;
        this._loginManager = null;
        this._workspaceIntegration = null;
        this._fullscreenPaused = false;
    }

    disable() {
        // Keep unlock-dialog mode enabled so the wallpaper remains visible on the lock screen.
        this._settings?.disconnectObject(this);
        this._stopWallpaper();
        this._resetState();
    }
}
