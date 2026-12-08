/** A point `degrees` clockwise from 3 o'clock. */
function at(cx: number, cy: number, r: number, degrees: number) {
    const rad = (degrees * Math.PI) / 180;
    return `${cx + r * Math.cos(rad)} ${cy + r * Math.sin(rad)}`;
}

/** An arc from `from` to `to` degrees (under a half turn), clockwise unless `clockwise` is false. */
export function arc(cx: number, cy: number, r: number, from: number, to: number, clockwise = true) {
    return `M${at(cx, cy, r, from)}A${r} ${r} 0 0 ${clockwise ? 1 : 0} ${at(cx, cy, r, to)}`;
}

/** A full circle, clockwise from 12 o'clock. */
export function circle(cx: number, cy: number, r: number) {
    return `M${cx} ${cy - r}A${r} ${r} 0 1 1 ${cx} ${cy + r}A${r} ${r} 0 1 1 ${cx} ${cy - r}`;
}
