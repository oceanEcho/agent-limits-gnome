import Cairo from 'cairo';
import St from 'gi://St';

import type { Level, Thresholds } from '../core/format.js';
import { levelOf } from '../core/format.js';
import { ringFraction, ringLayout } from '../core/rings.js';
import type { LimitWindow } from '../core/types.js';

type Rgba = [number, number, number, number];

/** Keep in sync with `.agent-limits-bar-fill` colors in stylesheet.css. */
const COLORS: Record<Level, Rgba> = {
    ok: [0x57 / 255, 0xe3 / 255, 0x89 / 255, 1],
    warn: [0xf6 / 255, 0xd3 / 255, 0x2d / 255, 1],
    crit: [0xed / 255, 0x33 / 255, 0x3b / 255, 1],
    unknown: [0.75, 0.75, 0.74, 1],
};
const TRACK: Rgba = [1, 1, 1, 0.18];

/** Nested progress rings, one per window, outermost first. Size comes from `.agent-limits-ring`. */
export function ringIcon(windows: LimitWindow[], thresholds: Thresholds, stale: boolean): St.DrawingArea {
    const area = new St.DrawingArea({ style_class: 'agent-limits-ring' });
    if (stale)
        area.opacity = 140;
    area.connect('repaint', () => {
        const cr = area.get_context();
        const [width, height] = area.get_surface_size();
        const rings = ringLayout(Math.max(1, windows.length), Math.min(width, height));
        cr.translate(width / 2, height / 2);
        cr.setLineCap(Cairo.LineCap.ROUND);
        rings.forEach((ring, i) => {
            cr.setLineWidth(ring.width);
            cr.setSourceRGBA(...TRACK);
            cr.arc(0, 0, ring.radius, 0, 2 * Math.PI);
            cr.stroke();

            const window = windows[i];
            const fraction = window ? ringFraction(window.percent, window.limited) : 0;
            if (fraction > 0) {
                cr.setSourceRGBA(...COLORS[levelOf(window, thresholds)]);
                cr.arc(0, 0, ring.radius, -Math.PI / 2, -Math.PI / 2 + fraction * 2 * Math.PI);
                cr.stroke();
            }
        });
        cr.$dispose();
    });
    return area;
}
