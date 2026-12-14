import type { DisplayBuffer } from "./displayBuffer";

/**
 * Whether a buffer is left out of the picture being taken.
 *
 * MGWebGL.hoverSuppressed empties the renderer's own hover state - the lit section, the lit
 * instance, the overlay on a surface - but the gold hover balls are not state: they are display
 * buffers of their own (the molecule's "hover" style, made by HoverAtom.tsx and marked
 * isHoverBuffer), drawn like anything else. So they have to be left out as buffers, by both
 * renderers, and this is the one place that says which ones.
 *
 * @param buffer the buffer about to be drawn
 * @param hoverSuppressed MGWebGL.hoverSuppressed: true while a screenshot, a keyframe thumbnail
 *        or a movie frame is drawn
 */
export function leftOutOfPicture(buffer: Pick<DisplayBuffer, "isHoverBuffer">, hoverSuppressed: boolean | undefined): boolean {
    return !!hoverSuppressed && !!buffer?.isHoverBuffer;
}
