import Clutter from 'gi://Clutter';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const OFFSET_PX = 6;

/** A single floating box shown below a hovered panel actor. */
export class HoverTooltip {
    private actor: St.BoxLayout | null = null;
    private source: Clutter.Actor | null = null;
    private sourceIds: number[] = [];

    show(source: Clutter.Actor, fill: (box: St.BoxLayout) => void): void {
        this.hide();
        const box = new St.BoxLayout({ style_class: 'agent-limits-tooltip', orientation: Clutter.Orientation.VERTICAL });
        fill(box);
        Main.layoutManager.uiGroup.add_child(box);
        this.actor = box;
        this.source = source;
        this.sourceIds = [
            source.connect('destroy', () => this.hide()),
            source.connect('notify::mapped', () => {
                if (!source.mapped)
                    this.hide();
            }),
        ];

        const [sourceX, sourceY] = source.get_transformed_position();
        const [sourceW, sourceH] = source.get_transformed_size();
        const [, width] = box.get_preferred_width(-1);
        const monitor = Main.layoutManager.findMonitorForActor(source) ?? Main.layoutManager.primaryMonitor;
        let x = sourceX + sourceW / 2 - width / 2;
        if (monitor)
            x = Math.min(Math.max(x, monitor.x + OFFSET_PX), monitor.x + monitor.width - width - OFFSET_PX);
        box.set_position(Math.round(x), Math.round(sourceY + sourceH + OFFSET_PX));
    }

    hide(): void {
        for (const id of this.sourceIds)
            this.source?.disconnect(id);
        this.sourceIds = [];
        this.source = null;
        this.actor?.destroy();
        this.actor = null;
    }
}
