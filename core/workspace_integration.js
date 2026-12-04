import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

export class WorkspaceIntegration {
    constructor() {
        this._source = null;
        this._sources = [];
        this._overviewClones = new Map();
        this._animationClones = new Set();
        this._overviewAdjustment = null;
        this._syncId = 0;
    }

    enable(sources) {
        this.setSource(sources);
        Main.overview.connectObject(
            'showing', () => {
                this._overviewAdjustment?.disconnectObject(this);
                this._overviewAdjustment = Main.overview._overview?.controls?._stateAdjustment ?? null;
                this._overviewAdjustment?.connectObject(
                    'notify::value', () => this._syncOverview(), this);
                this._syncOverview();
                this._queueSync();
            },
            'shown', () => this._syncOverview(),
            'hidden', () => {
                this._overviewAdjustment?.disconnectObject(this);
                this._overviewAdjustment = null;
                this._clearOverviewClones();
            },
            this,
        );
        global.workspace_manager.connectObject(
            'notify::n-workspaces', () => this._queueSync(),
            'workspaces-reordered', () => this._queueSync(),
            this,
        );
        const animation = Main.wm._workspaceAnimation;
        this._originalPrepareWorkspaceSwitch = animation._prepareWorkspaceSwitch;
        this._wrappedPrepareWorkspaceSwitch = (...args) => {
            const alreadySwitching = Boolean(animation._switchData);
            const result = this._originalPrepareWorkspaceSwitch.apply(animation, args);
            if (!alreadySwitching)
                this._addAnimationClones(animation);
            return result;
        };
        animation._prepareWorkspaceSwitch = this._wrappedPrepareWorkspaceSwitch;
        if (Main.overview.visible || Main.overview.visibleTarget)
            this._queueSync();
    }

    setSource(sources) {
        this._sources = sources;
        this._source = sources[Main.layoutManager.primaryIndex];
        this._clearOverviewClones();
        if (this._source && (Main.overview.visible || Main.overview.visibleTarget))
            this._queueSync();
    }

    destroy() {
        if (this._syncId) {
            GLib.source_remove(this._syncId);
            this._syncId = 0;
        }
        Main.overview.disconnectObject(this);
        this._overviewAdjustment?.disconnectObject(this);
        this._overviewAdjustment = null;
        global.workspace_manager.disconnectObject(this);
        const animation = Main.wm._workspaceAnimation;
        if (animation._prepareWorkspaceSwitch === this._wrappedPrepareWorkspaceSwitch)
            animation._prepareWorkspaceSwitch = this._originalPrepareWorkspaceSwitch;
        for (const clone of this._animationClones)
            clone.destroy();
        this._animationClones.clear();
        this._clearOverviewClones();
        this._source = null;
        this._sources = [];
    }

    _queueSync() {
        if (this._syncId || !this._source ||
            (!Main.overview.visible && !Main.overview.visibleTarget))
            return;
        this._syncId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._syncId = 0;
            this._syncOverview();
            return GLib.SOURCE_REMOVE;
        });
    }

    _syncOverview() {
        const targets = new Map();
        const primaryIndex = Main.layoutManager.primaryIndex;
        const monitor = Main.layoutManager.primaryMonitor;
        const controls = Main.overview._overview?.controls;
        if (!monitor || !controls || !this._source)
            return;

        const workspaceView = controls._workspacesDisplay?._workspacesViews?.[primaryIndex];
        for (const workspace of workspaceView?._workspaces ?? []) {
            if (workspace.monitorIndex === primaryIndex && workspace._background)
                targets.set(workspace, {fill: true, above: workspace._background});
        }
        for (const thumbnail of controls._thumbnailsBox?._thumbnails ?? []) {
            if (thumbnail.monitorIndex === primaryIndex && thumbnail._contents)
                targets.set(thumbnail._contents, {
                    fill: false,
                    above: false,
                    x: monitor.x,
                    y: monitor.y,
                    width: monitor.width,
                    height: monitor.height,
                    below: true,
                });
        }

        for (const [container, clone] of this._overviewClones) {
            if (!targets.has(container) || clone.source !== this._source)
                clone.destroy();
        }
        for (const [container, target] of targets) {
            if (this._overviewClones.has(container))
                continue;
            const clone = new Clutter.Clone({source: this._source, reactive: false});
            container.add_child(clone);
            clone.connect('destroy', () => this._overviewClones.delete(container));
            this._overviewClones.set(container, clone);
            if (target.fill) {
                clone.set_size(0, 0);
                clone.set_x_expand(true);
                clone.set_y_expand(true);
            } else {
                clone.set_position(target.x, target.y);
                clone.set_size(target.width, target.height);
                container.set_child_below_sibling(clone, null);
            }
            if (target.above)
                container.set_child_above_sibling(clone, target.above);
            else if (target.below)
                container.set_child_below_sibling(clone, null);
        }
    }

    _addAnimationClones(animation) {
        // shortcut: GNOME's workspace animation fields are private; update this hook if Shell renames them.
        for (const monitor of animation._switchData?.monitors ?? []) {
            const source = this._sources[monitor.index];
            if (!source)
                continue;

            const backdrop = new Clutter.Clone({source, reactive: false});
            backdrop.set_size(monitor._monitor.width, monitor._monitor.height);
            backdrop.add_effect(new Shell.BlurEffect({
                name: 'live-engine-workspace-backdrop-blur',
                radius: 88,
                brightness: 0.65,
            }));
            monitor.insert_child_at_index(backdrop, 0);
            backdrop.connect('destroy', () => this._animationClones.delete(backdrop));
            this._animationClones.add(backdrop);

            for (const workspace of monitor._workspaceGroups ?? []) {
                if (!workspace._background)
                    continue;

                const clone = new Clutter.Clone({source, reactive: false});
                clone.set_size(monitor._monitor.width, monitor._monitor.height);
                workspace._background.add_child(clone);
                clone.connect('destroy', () => this._animationClones.delete(clone));
                this._animationClones.add(clone);
            }
        }
    }

    _clearOverviewClones() {
        for (const clone of [...this._overviewClones.values()])
            clone.destroy();
        this._overviewClones.clear();
    }
}
