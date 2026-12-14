/**
 * Premultiplied RGBA to straight, in place: each colour divided by its alpha. Fully transparent
 * pixels are left at nothing, and fully opaque ones untouched.
 */
export const straightenAlpha = (data: Uint8ClampedArray): void => {
    for (let i = 0; i < data.length; i += 4) {
        const a = data[i + 3]
        if (a === 255 || a === 0) continue
        const k = 255 / a
        data[i] = Math.min(255, Math.round(data[i] * k))
        data[i + 1] = Math.min(255, Math.round(data[i + 1] * k))
        data[i + 2] = Math.min(255, Math.round(data[i + 2] * k))
    }
}
