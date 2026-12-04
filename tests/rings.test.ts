import { describe, expect, it } from 'vitest';

import { ringFraction, ringLayout } from '../src/core/rings.js';

describe('ringLayout', () => {
    it('returns nothing for no windows', () => {
        expect(ringLayout(0, 22)).toEqual([]);
    });

    it('fits a single ring inside the square', () => {
        const [ring] = ringLayout(1, 22);
        expect(ring.radius + ring.width / 2).toBeCloseTo(11);
    });

    it('nests rings from the edge inwards without overlap', () => {
        const rings = ringLayout(3, 22);
        expect(rings).toHaveLength(3);
        expect(rings[0].radius + rings[0].width / 2).toBeCloseTo(11);
        for (let i = 1; i < rings.length; i++) {
            const outerEdgeOfInner = rings[i].radius + rings[i].width / 2;
            const innerEdgeOfOuter = rings[i - 1].radius - rings[i - 1].width / 2;
            expect(outerEdgeOfInner).toBeLessThan(innerEdgeOfOuter);
        }
        const last = rings.at(-1)!;
        expect(last.radius - last.width / 2).toBeGreaterThan(0);
    });
});

describe('ringFraction', () => {
    it('clamps percent and fills exhausted windows', () => {
        expect(ringFraction(50, false)).toBe(0.5);
        expect(ringFraction(130, false)).toBe(1);
        expect(ringFraction(-5, false)).toBe(0);
        expect(ringFraction(40, true)).toBe(1);
    });
});
