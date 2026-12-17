/**
 * The density the pointer is on: which displayed contour its line goes into first, and what of
 * that density has no model in it.
 *
 * Used by the right-click menu (a blob with no model in it is a target: components/radial-menu)
 * and by go-to-blob (double click, and its shortcut: utils/goToBlob.ts).
 *
 * All of it is worked out here from the maps' own grids (MoorhenMap.getUnitCellGrid) and the
 * models' atoms: nothing is asked of the Coot worker.
 */
import { type MapUnitCellGrid, cellLengths } from "@/WebGPUComponents/mapContour/mapContourBox";
import type { RootState } from "@/store";
import { familyOf } from "@/store/mapLinksSlice";
import { selectPrimaryMapRepresentation } from "@/store/mapRepresentationsSlice";
import type { MoorhenMap } from "@/utils/MoorhenMap";
import type { MoorhenMolecule } from "@/utils/MoorhenMolecule";
import { currentRadius } from "@/utils/Representation/mapRepresentationData";
import { type AtomLookup, type SymmetryOp, makeAtomLookup } from "@/utils/atomLookup";
import {
    type ContourCrossing,
    type MapBlob,
    type MapPeak,
    firstContourCrossing,
    floodBlob,
    isolateBlob,
    localMaximum,
    segmentInsideSphere,
    unbuiltBlob,
} from "@/utils/mapBlob";
import type { MapGridSampler } from "@/utils/mapSlice/mapGridSampler";

type Point = [number, number, number];

/** The pointer's line through the scene, world coordinates: `front` is the viewer's end. */
export type PointerLine = { front: Point; back: Point };

/** Density with no model in it. */
export type UnbuiltDensity = {
    /** Its centre: where a ligand put here goes, and where "here" is to look at. */
    position: Point;
    /** The peak of density that was pointed at: where a single atom put here goes (a water, an ion). */
    peak: Point;
    /** 1: density above the level. -1: a difference map's negative density. */
    sign: 1 | -1;
    /** Å³; null for density that goes on with no model in it (nothing built there yet). */
    volume: number | null;
    /** At the level it is drawn at, it is joined to density of the model: it was cut from it (unbuiltBlob). */
    joined: boolean;
    /**
     * It is a blob of this map, the difference map linked to the map pointed at (mapLinks): what is not built in
     * the density pointed at. Null when it is the pointed map's own.
     */
    differenceMap: MoorhenMap | null;
    /** The model nearest it, which a water or a ligand placed here is added to; null with none loaded. */
    molecule: MoorhenMolecule | null;
};

export type PointedDensity = {
    /** The map whose contour the line goes into first. */
    map: MoorhenMap;
    /** Where the line goes into it, and the top of the first rise of density on the line from there. */
    crossing: ContourCrossing;
    /** How far along the line, from its front end, the contour is entered, Å. */
    distance: number;
    /** How far along the line that top is, Å: the depth of what is pointed at. */
    peakDistance: number;
    /** What of it has no model in it; null for density that is the model's (the peak pointed at is an atom's). */
    unbuilt: UnbuiltDensity | null;
    /**
     * Whether a point is in the density pointed at: in one of the contours the line goes into, with density all
     * the way from where the line enters it to the point. An atom the density is drawn round is; one behind it,
     * across a gap, is not.
     */
    covers: (point: Point) => boolean;
};

const subtract = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Point, b: Point): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/**
 * How much of a blob is followed, Å³. Well past the largest ligand; density that runs on beyond
 * it is a protein's (everything joins up at a low level), and is not worth walking through.
 */
const BLOB_MAX_VOLUME = 3000;

/**
 * A peak of density this close to an atom is that atom's, Å: shorter than any bond, so the peak
 * of an atom not yet built next to one that is stays its own.
 */
const PEAK_MODELLED_DISTANCE = 1.2;
/**
 * Density further than this from every atom is no atom's, Å, whatever peak it runs up to: an
 * atom not built right next to one that is has no peak of its own. In 5a3h (1.8 Å) with nothing
 * missing, 1% of the density at 1 σ is this far out, in slivers; with its ligand taken out, the
 * whole of the ligand is - and both hardly change from 1.2 to 1.5 Å.
 */
const UNEXPLAINED_DISTANCE = 1.3;
/**
 * A blob that is only such density, with no peak of its own, must reach this far from every atom
 * somewhere, Å: further than an atom's own density does. The shell of a broad atom's density
 * past UNEXPLAINED_DISTANCE does not; what is unbuilt in 5a3h all does.
 */
const UNEXPLAINED_CLEAR_DISTANCE = 1.8;
/**
 * In density with the model in it, a blob of the difference map counts as clicked when it is
 * within this of the pointer's line, Å: about what the pointer can aim at. (It is usually inside
 * the map's own contour, which the line meets first.) In a blob with an outline and no atom in
 * it, any of the difference map's blobs inside it does: the nearest to the line.
 */
const DIFFERENCE_PICK_DISTANCE = 0.5;
/** How far round the point clicked the difference map is looked at for that, Å. */
const DIFFERENCE_SEARCH_RADIUS = 2.5;

type ModelAtoms = { molecule: MoorhenMolecule; atoms: { x: number; y: number; z: number }[] }[];

/** How far a model's cell edges can be from a map's and still be the same crystal. */
const SAME_CELL_TOLERANCE = 0.02;

const spaceGroupOps = new Map<string, SymmetryOp[] | null>();

/** The operations of a space group, by its Hermann-Mauguin name; null for no name, or one gemmi does not know. */
const opsOfSpaceGroup = (name: string): SymmetryOp[] | null => {
    if (!name) return null;
    if (spaceGroupOps.has(name)) return spaceGroupOps.get(name);
    let ops: SymmetryOp[] | null = null;
    let spaceGroup: ReturnType<typeof window.gemmiModule.get_spacegroup_by_name> | null = null;
    try {
        // Throws for a name it does not know. What it gives is an entry of gemmi's table, not ours to delete.
        spaceGroup = window.gemmiModule.get_spacegroup_by_name(name);
    } catch {
        spaceGroup = null;
    }
    if (spaceGroup) {
        const group = spaceGroup.operations();
        const all = group.all_ops_sorted();
        ops = [];
        for (let index = 0; index < all.size(); index++) {
            const op = all.get(index);
            const seitz = op.float_seitz();
            ops.push({
                rot: [seitz[0][0], seitz[0][1], seitz[0][2], seitz[1][0], seitz[1][1], seitz[1][2], seitz[2][0], seitz[2][1], seitz[2][2]],
                tran: [seitz[0][3], seitz[1][3], seitz[2][3]],
            });
            op.delete();
        }
        all.delete();
        group.delete();
    }
    spaceGroupOps.set(name, ops);
    return ops;
};

/**
 * The crystal a model's copies are made with in a map: the map's cell and the model's space
 * group. Null if the map does not repeat (EM), or the model is not of the map's crystal: no
 * space group, or a cell that is not the map's (a monomer loaded on its own, a model from
 * another crystal form). Then the model is its atoms and no more.
 */
const crystalOf = (molecule: MoorhenMolecule, grid: MapUnitCellGrid): { orth: number[]; ops: SymmetryOp[]; key: string } | null => {
    if (grid.isEM) return null;
    const structure = molecule.gemmiStructure;
    if (!structure || structure.isDeleted()) return null;
    const name = structure.spacegroup_hm;
    const ops = opsOfSpaceGroup(name);
    if (!ops) return null;
    const cell = structure.cell;
    const edges = [cell.a, cell.b, cell.c];
    cell.delete();
    const mapEdges = cellLengths(grid.orth);
    if (edges.some((edge, axis) => Math.abs(edge - mapEdges[axis]) > SAME_CELL_TOLERANCE * mapEdges[axis])) return null;
    return { orth: grid.orth, ops, key: `${name}|${grid.orth.join(",")}` };
};

/** The lookups made, by the atom list they were made from: a molecule keeps its list until its atoms change. */
const atomLookups = new WeakMap<object, Map<string, AtomLookup>>();

/** A model's atoms, with the copies the map's crystal makes of them, to ask about points of the map. */
const atomLookupFor = (molecule: MoorhenMolecule, atoms: ModelAtoms[number]["atoms"], grid: MapUnitCellGrid): AtomLookup => {
    const crystal = crystalOf(molecule, grid);
    const key = crystal?.key ?? "";
    let made = atomLookups.get(atoms);
    if (!made) {
        made = new Map();
        atomLookups.set(atoms, made);
    }
    let lookup = made.get(key);
    if (!lookup) {
        lookup = makeAtomLookup(atoms, crystal);
        made.set(key, lookup);
    }
    return lookup;
};

/**
 * The blob of the difference map that says where, in the density clicked, there is something not
 * built: the one nearest the pointer's line among those inside the blob clicked (`whole`: a
 * blob with an outline and no atom in it), or for density with the model in it or that goes on,
 * among those right under the pointer.
 *
 * A map shows that there is density; its difference map shows what of it the model does not
 * account for, and in how many pieces. Two waters whose density is one blob in the map are two
 * peaks in the difference map.
 */
const differenceBlobAt = async (
    differenceMap: MoorhenMap,
    level: number,
    whole: MapBlob | null,
    crossing: ContourCrossing,
    ray: PointerLine
): Promise<{ blob: MapBlob; peak: MapPeak } | null> => {
    const sampler = await differenceMap.getGridSampler();
    if (!sampler) return null;
    const along = subtract(ray.back, ray.front);
    const length = Math.sqrt(dot(along, along));
    const offLine = (x: number, y: number, z: number): number => {
        const to: Point = [x - ray.front[0], y - ray.front[1], z - ray.front[2]];
        const t = dot(to, along) / length;
        return Math.sqrt(Math.max(0, dot(to, to) - t * t));
    };

    let nearest: Point | null = null;
    let nearestDistance = Infinity;
    const consider = (x: number, y: number, z: number, within: number): void => {
        const distance = offLine(x, y, z);
        if (distance < nearestDistance && distance <= within && sampler.value(x, y, z) >= level) {
            nearest = [x, y, z];
            nearestDistance = distance;
        }
    };
    if (whole) {
        whole.forEachPoint((x, y, z) => consider(x, y, z, Infinity));
    } else {
        const step = sampler.spacing;
        const reach = Math.ceil(DIFFERENCE_SEARCH_RADIUS / step);
        for (let i = -reach; i <= reach; i++) {
            for (let j = -reach; j <= reach; j++) {
                for (let k = -reach; k <= reach; k++) {
                    if (i * i + j * j + k * k > reach * reach) continue;
                    consider(
                        crossing.peak[0] + i * step,
                        crossing.peak[1] + j * step,
                        crossing.peak[2] + k * step,
                        DIFFERENCE_PICK_DISTANCE
                    );
                }
            }
        }
    }
    if (!nearest) return null;

    const grid = await differenceMap.getUnitCellGrid();
    const peak = localMaximum(grid, sampler, nearest, level, 1);
    const blob = peak && isolateBlob(grid, peak, level, 1, BLOB_MAX_VOLUME);
    return blob ? { blob, peak } : null;
};

/**
 * The density the pointer is on, if any.
 *
 * The pointer's line is followed through every map that is displayed as a contour, each inside
 * the sphere it is drawn in and at the level it is drawn at: what counts is the contour that is
 * seen. The first one the line goes into, from the front, is the one pointed at.
 *
 * What of it has no model in it is then worked out from the map and its family
 * (store/mapLinksSlice):
 *
 *  - a map with a difference map linked to it: the difference map's blob there, if it has one
 *    (differenceBlobAt). That is density the model does not account for, whatever is built
 *    around it;
 *  - else the peak pointed at (localMaximum), and the density round it that no atom accounts
 *    for (unbuiltBlob): the density is shared out among its peaks, a peak with an atom on it is
 *    the model's, and the blob is what is left joined to the peak pointed at. A ligand's density
 *    joined to the protein's is cut from it there.
 *
 * Density whose peak is an atom's has nothing unbuilt. In a crystal's map the model is every
 * copy the crystal makes of it (atomLookupFor): a symmetry mate's density has its atoms in it
 * too.
 */
export const densityUnderPointer = async (line: PointerLine, state: RootState): Promise<PointedDensity | null> => {
    const maps = state.maps as unknown as MoorhenMap[];
    const origin = state.sceneSettings.origin;
    const { front, back } = line;

    let hit: { map: MoorhenMap; level: number; crossing: ContourCrossing; distance: number } | null = null;
    const entered: { sampler: MapGridSampler; level: number; crossing: ContourCrossing }[] = [];
    for (const representation of Object.values(state.mapRepresentations.representations)) {
        if (!representation.visible || representation.style === "slice") continue;
        const map = maps.find(candidate => candidate.uniqueId === representation.mapUid);
        if (!map) continue;
        // The scene origin is the view centre negated; a lock centre is in world coordinates
        const centre: Point = representation.originLock ? [...representation.originLock.centre] : [-origin[0], -origin[1], -origin[2]];
        const ray = segmentInsideSphere(front, back, centre, currentRadius(representation));
        if (!ray) continue;
        const sampler = await map.getGridSampler();
        if (!sampler) continue;
        const crossing = firstContourCrossing(sampler, ray[0], ray[1], representation.contourLevel, map.isDifference);
        if (!crossing) continue;
        entered.push({ sampler, level: representation.contourLevel, crossing });
        const toCrossing = subtract(crossing.point, front);
        const distance = Math.sqrt(dot(toCrossing, toCrossing));
        if (!hit || distance < hit.distance) hit = { map, level: representation.contourLevel, crossing, distance };
    }
    if (!hit) return null;

    const covers = (point: Point): boolean =>
        entered.some(({ sampler: density, level: contour, crossing: entry }) => {
            const across = subtract(point, entry.point);
            const steps = Math.max(1, Math.ceil(Math.sqrt(dot(across, across)) / (0.5 * density.spacing)));
            for (let step = 0; step <= steps; step++) {
                const t = step / steps;
                const value = density.value(entry.point[0] + across[0] * t, entry.point[1] + across[1] * t, entry.point[2] + across[2] * t);
                // Not NaN either: outside an EM map's data
                if (!(entry.sign * value >= contour)) return false;
            }
            return true;
        });

    const { map, crossing, distance } = hit;
    const toPeak = subtract(crossing.peak, front);
    const unbuilt = await unbuiltDensityAt(hit.map, hit.level, crossing, line, state);
    return { map, crossing, distance, peakDistance: Math.sqrt(dot(toPeak, toPeak)), unbuilt, covers };
};

/** What of the density entered at `crossing` has no model in it: see densityUnderPointer. */
const unbuiltDensityAt = async (
    map: MoorhenMap,
    level: number,
    crossing: ContourCrossing,
    line: PointerLine,
    state: RootState
): Promise<UnbuiltDensity | null> => {
    const maps = state.maps as unknown as MoorhenMap[];
    const sign = crossing.sign;
    const grid = await map.getUnitCellGrid();
    const sampler = await map.getGridSampler();

    const molecules = state.molecules.moleculeList as unknown as MoorhenMolecule[];
    const models: ModelAtoms = [];
    for (const molecule of molecules) {
        models.push({ molecule, atoms: await molecule.gemmiAtomsForCid("/*/*/*/*") });
    }
    const lookups = models.map(({ molecule, atoms }) => atomLookupFor(molecule, atoms, grid));
    const atomWithin = (x: number, y: number, z: number, radius: number): boolean =>
        lookups.some(lookup => lookup.anyWithin(x, y, z, radius));
    // An atom is in a blob when it is nearer one of its grid points than any other: within half a grid cell's diagonal
    const edges = cellLengths(grid.orth);
    const inPoint = 0.5 * Math.hypot(edges[0] / grid.nu, edges[1] / grid.nv, edges[2] / grid.nw);
    const noAtomIn = (blob: MapBlob): boolean => {
        let none = true;
        blob.forEachPoint((x, y, z) => {
            if (none && atomWithin(x, y, z, inPoint)) none = false;
        });
        return none;
    };

    let found: Pick<UnbuiltDensity, "position" | "peak" | "volume" | "joined" | "differenceMap"> | null = null;

    // The family's difference map first: what it shows here is not built, whatever is around it
    const family = familyOf(state.mapLinks.parents, map.uniqueId);
    const differenceMap = maps.find(candidate => candidate !== map && candidate.isDifference && family.includes(candidate.uniqueId));
    const differenceRecord = differenceMap && selectPrimaryMapRepresentation(state, differenceMap.uniqueId);
    if (sign === 1 && !map.isDifference && differenceMap && differenceRecord) {
        // A blob with an outline and no atom in it is all unbuilt: whatever the difference map has in it counts.
        // In density with the model in it, only what is right under the pointer does.
        const whole = floodBlob(grid, crossing.peak, level, sign, BLOB_MAX_VOLUME);
        const empty = whole?.complete && noAtomIn(whole) ? whole : null;
        const difference = await differenceBlobAt(differenceMap, differenceRecord.contourLevel, empty, crossing, line);
        if (difference) {
            found = {
                position: difference.blob.centre,
                peak: difference.peak.point,
                volume: difference.blob.volume,
                joined: false,
                differenceMap,
            };
        }
    }

    if (!found) {
        const peak = sampler && localMaximum(grid, sampler, crossing.peak, level, sign);
        if (!peak) return null;
        if (sign === 1) {
            const isBuilt = (x: number, y: number, z: number): boolean => atomWithin(x, y, z, PEAK_MODELLED_DISTANCE);
            const own = unbuiltBlob(grid, crossing.peak, level, sign, BLOB_MAX_VOLUME, isBuilt, {
                isFar: (x, y, z) => !atomWithin(x, y, z, UNEXPLAINED_DISTANCE),
                isClear: (x, y, z) => !atomWithin(x, y, z, UNEXPLAINED_CLEAR_DISTANCE),
            });
            if (!own) return null;
            // The peak uphill from the point clicked is an atom's when that point is on the shoulder
            // of one: the blob's own highest point then
            const top = own.blob.contains(peak.point[0], peak.point[1], peak.point[2]) ? peak.point : own.blob.peak;
            // Density that goes on with no model in it (nothing built there yet) has no centre worth the name
            found = own.blob.complete
                ? { position: own.blob.centre, peak: top, volume: own.blob.volume, joined: own.joined, differenceMap: null }
                : { position: top, peak: top, volume: null, joined: true, differenceMap: null };
        } else {
            // A difference map's negative density is on the model: the atoms in it are no reason to leave it
            const blob = isolateBlob(grid, peak, level, sign, BLOB_MAX_VOLUME);
            if (!blob) return null;
            found = { position: blob.centre, peak: peak.point, volume: blob.volume, joined: blob.level > level, differenceMap: null };
        }
    }

    // The model nearest the blob is what a water or a ligand placed here is added to. A ligand
    // loaded on its own (to be fitted, say) is not a model to add to.
    let nearest: MoorhenMolecule | null = null;
    let nearestDistance = Infinity;
    for (const { molecule, atoms } of models) {
        if (molecule.isLigand) continue;
        for (const atom of atoms) {
            const distance = (atom.x - found.position[0]) ** 2 + (atom.y - found.position[1]) ** 2 + (atom.z - found.position[2]) ** 2;
            if (distance < nearestDistance) {
                nearest = molecule;
                nearestDistance = distance;
            }
        }
    }

    return { ...found, sign, molecule: nearest };
};
