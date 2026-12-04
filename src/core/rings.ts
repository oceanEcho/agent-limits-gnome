export interface Ring {
    /** Radius of the stroke centerline. */
    radius: number;
    width: number;
}

/**
 * Concentric rings filling a square of `size` pixels, outermost first.
 * A single ring matches the ~2px stroke of 16px Adwaita symbolic icons;
 * several rings share the band between the edge and a small hole.
 */
export function ringLayout(count: number, size: number): Ring[] {
    if (count <= 0 || size <= 0)
        return [];
    const outer = size / 2;
    if (count === 1) {
        const width = Math.max(1.5, size * 0.14);
        return [{ radius: outer - width / 2, width }];
    }
    const gap = Math.max(1, size * 0.06);
    const hole = size * 0.08;
    const width = Math.max(1, (outer - hole - gap * (count - 1)) / count);
    return Array.from({ length: count }, (_, i) => ({
        radius: outer - width / 2 - i * (width + gap),
        width,
    }));
}

/** Filled share of a ring, 0..1; an exhausted window is drawn full. */
export function ringFraction(percent: number, limited: boolean): number {
    if (limited)
        return 1;
    return Math.min(1, Math.max(0, percent / 100));
}
