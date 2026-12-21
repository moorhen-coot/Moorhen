/**
 * The residue selection on a mesh lit through its owners' weights (ribbons, surfaces: ownedMeshPick.ts), as the hover
 * lights one: a pale fill in the selection's colour and its outline (hoverOutline.ts), in place of green balls.
 *
 * The representation marks which of the mesh's owners are selected (pick_info.selected_owners, indices into its pick
 * points: MoorhenMoleculeRepresentation.markSelectedResidues). From that and the mesh's own influence lists this makes
 * lists of the same shape that name one point only, SELECTED_POINT, each vertex weighted by its selected owners'
 * shares summed. The hover's overlay and outline then light the selection exactly as they light a hovered residue,
 * with that point and every bit of it counting, in both renderers, with no shader of their own.
 *
 * Made once a selection and lists, and kept with them; only vertices with a share of the selection have an entry.
 */
import { type GLForResources, type InfluenceData, influenceOf, influenceTexture } from './glResources';

/** The one point the selection's lists name */
export const SELECTED_POINT = 1;
/** Every bit of it counts */
export const SELECTED_MASK = 0xFFFFFFFF;

export type SelectionPickInfo = {
    selected_owners?: ArrayLike<number> | null;
    owner_codes?: ArrayLike<number>;
    pick_points?: ArrayLike<ArrayLike<number>>;
    influence?: InfluenceData;
    pending_influence?: InfluenceData;
};

type Held = { owners: ArrayLike<number>; influence: InfluenceData; lists: InfluenceData | null };
const held = new WeakMap<object, Held>();

/** The selection's influence lists for a mesh, or null: nothing of it selected, or no lists to light by */
export function selectionInfluence(pickInfo: SelectionPickInfo | null | undefined): InfluenceData | null {
    const owners = pickInfo?.selected_owners;
    if (!pickInfo || !owners?.length) return null;
    const influence = influenceOf(pickInfo);
    if (!influence) return null;
    const before = held.get(pickInfo);
    if (before && before.owners === owners && before.influence === influence) return before.lists;
    const lists = selectionLists(influence, owners, pickInfo.owner_codes);
    held.set(pickInfo, { owners, influence, lists });
    return lists;
}

/** The lists themselves: the codes the lists name for the selected owners, summed per vertex */
export function selectionLists(influence: InfluenceData, owners: ArrayLike<number>, codes?: ArrayLike<number>): InfluenceData | null {
    // A mesh with owner codes lists codes; one without, its points' indices
    const wanted = new Set<number>();
    for (let i = 0; i < owners.length; i++) {
        const owner = owners[i];
        wanted.add(codes ? codes[owner] >>> 0 : owner >>> 0);
    }
    const ends = influence.index_offsets, points = influence.point_indexes, weights = influence.weights;
    const vertices = ends.length;
    const index_offsets = new Uint32Array(vertices);
    const shares: number[] = [];
    let begin = 0;
    for (let v = 0; v < vertices; v++) {
        const end = ends[v];
        let total = 0;
        for (let i = begin; i < end; i++) if (wanted.has(points[i] >>> 0)) total += weights[i];
        if (total > 0) shares.push(Math.min(total, 1));
        index_offsets[v] = shares.length;
        begin = end;
    }
    if (!shares.length) return null;
    return { index_offsets, point_indexes: new Uint32Array(shares.length).fill(SELECTED_POINT), weights: Float32Array.from(shares) };
}

/** Å round a selected owner's pick point that its part of the mesh is taken to lie within */
const REACH = 8;

/** Round the selected part of a mesh, for the outline's area: null where not known */
export function selectionBox(pickInfo: SelectionPickInfo | null | undefined): [number, number, number, number, number, number] | null {
    const owners = pickInfo?.selected_owners, points = pickInfo?.pick_points;
    if (!owners?.length || !points) return null;
    const box: [number, number, number, number, number, number] = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (let i = 0; i < owners.length; i++) {
        const p = points[owners[i]];
        if (!p) return null;
        for (let k = 0; k < 3; k++) {
            box[k] = Math.min(box[k], p[k] - REACH);
            box[k + 3] = Math.max(box[k + 3], p[k] + REACH);
        }
    }
    return box;
}

/** WebGL's textures of a mesh's selection lists, as realiseGLResources packs a mesh's own (null: none to light by) */
export type SelectionTextures = {
    point: WebGLTexture; pointWidth: number;
    weight: WebGLTexture; weightWidth: number;
    offset: WebGLTexture; offsetWidth: number;
};

const textures = new WeakMap<object, { lists: InfluenceData; made: SelectionTextures | null }>();

/**
 * The textures of a mesh's selection lists, made when the lists are (the old ones deleted), and kept with them. Null
 * where nothing of the mesh is selected, or the lists will not fit a texture.
 */
export function selectionTextures(gl: WebGL2RenderingContext, pickInfo: SelectionPickInfo | null | undefined): SelectionTextures | null {
    const lists = selectionInfluence(pickInfo);
    const before = pickInfo ? textures.get(pickInfo) : undefined;
    if (before && before.lists === lists) return before.made;
    if (before?.made) [before.made.point, before.made.weight, before.made.offset].forEach(texture => gl.deleteTexture(texture));
    if (!pickInfo) return null;
    if (!lists) {
        textures.delete(pickInfo);
        return null;
    }
    const g = gl as unknown as GLForResources;
    const maxTexSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
    const point = influenceTexture(g, lists.point_indexes, maxTexSize, false);
    const weight = influenceTexture(g, lists.weights, maxTexSize, true);
    const offset = influenceTexture(g, lists.index_offsets, maxTexSize, false);
    const made = point && weight && offset
        ? { point: point.texture as WebGLTexture, pointWidth: point.width, weight: weight.texture as WebGLTexture, weightWidth: weight.width,
            offset: offset.texture as WebGLTexture, offsetWidth: offset.width }
        : null;
    if (!made) [point, weight, offset].forEach(t => t && gl.deleteTexture(t.texture as WebGLTexture));
    textures.set(pickInfo, { lists, made });
    return made;
}
