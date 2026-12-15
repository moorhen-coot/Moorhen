/**
 * Which run of an instanced sub-buffer's instances lights with the hovered residue, for meshes whose instances
 * are kept in order of residue (Moorhen's own bonds, utils/bonds): pick_info.instance_level_ranges gives, for each
 * pick level and sub-buffer, each section's run [from, to) of instances.
 *
 * Shared by the WebGL draw (drawCore.ts) and the WebGPU hover (hoverHighlight.ts), so the two light the same.
 */

type RunsPickInfo = {
    instance_level_ranges?: ArrayLike<number>[][]
    pick_point_sections?: ArrayLike<number>
}

/**
 * The run [from, to) of sub-buffer `j`'s instances to light, or [-1, -1].
 *
 * @param hoverPoint the pick point under the pointer, if it is on this buffer, or -1
 * @param hoveredSection a section asked for by something other than the pointer (the sequence viewer)
 */
export const instanceRunToLight = (
    buffer: { id?: string; pick_info?: RunsPickInfo | null },
    j: number,
    pickLevel: number,
    hoverPoint: number,
    hoveredSection: { bufferId: string; section: number } | null | undefined
): [number, number] => {
    const levels = buffer.pick_info?.instance_level_ranges
    if (!levels) return [-1, -1]
    let section = -1
    if (hoverPoint > -1) section = buffer.pick_info?.pick_point_sections?.[hoverPoint] ?? -1
    else if (hoveredSection && buffer.id === hoveredSection.bufferId) section = hoveredSection.section
    if (section < 0) return [-1, -1]
    const level = Math.min(Math.max(Math.round(pickLevel) || 0, 0), levels.length - 1)
    const runs = levels[level]?.[j]
    if (!runs || 2 * section + 1 >= runs.length) return [-1, -1]
    const from = runs[2 * section]
    const to = runs[2 * section + 1]
    return to > from ? [from, to] : [-1, -1]
}
