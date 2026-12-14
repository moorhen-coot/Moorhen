/**
 * Undo after "Fill partial residues" (Validation): the fill, and the refinement that follows it when
 * "refine after modification" is on, are a step of the history, which the molecule card's undo button and the
 * History menu are enabled by. The fill is undone in the gemmi structure and in the worker.
 *
 * Found on 11 Dec 2026 in the 64-bit build: StructureRecordDiff.atom_count() returned a size_t, which reaches
 * JavaScript there as a BigInt, and adding it up in StructureHistory threw. updateAtoms took that for coordinates
 * gemmi could not parse, freed the structure, and the molecule's history went with it. Run with
 * `npm run test64` too.
 */
import { MoorhenMolecule } from "@/utils/MoorhenMolecule";
import { type CloudInstance, createCloudInstance, flush, jobUrl, loadCootModules } from "./cloudHost/cloudHostHarness";

jest.setTimeout(180_000);

beforeAll(loadCootModules);

describe("filling a partial residue", () => {
    let cloud: CloudInstance;
    beforeEach(async () => {
        cloud = await createCloudInstance();
    });
    afterEach(() => {
        jest.restoreAllMocks();
        return cloud.cleanup();
    });

    const load = async (fileName = "5a3h.pdb"): Promise<MoorhenMolecule> => {
        const [entry] = await cloud.instance.files.loadFiles({ url: jobUrl(fileName), filename: fileName }, "cloud");
        await flush(50);
        return cloud.instance.getMolecule(entry.uniqueID);
    };
    const history = () => cloud.instance.structureHistory;
    const atoms = (molecule: MoorhenMolecule) => cloud.instance.workerCommand.get_number_of_atoms(molecule.molNo);

    test("is a step that can be undone, in the gemmi structure and in the worker", async () => {
        const molecule = await load();
        // Coot fills a residue only with a map to fit it into, as connecting a map gives it
        await cloud.instance.files.loadMtz(jobUrl("5a3h_sigmaa.mtz"), [{ name: "map", columns: { F: "FWT", PHI: "PHWT" }, active: true }], "cloud");
        await flush(100);
        const map = cloud.instance.store.getState().generalStates.activeMap;
        await cloud.instance.workerCommand.set_imol_refinement_map(map.molNo);

        // A partial residue: Met 32 without the end of its side chain
        await molecule.deleteCid("//A/32/CE", true);
        await cloud.instance.whenMoleculesResolved();
        const partial = await atoms(molecule);
        expect(history().steps).toHaveLength(1);

        // As the Fill button does (MoorhenFillMissingAtoms.fillPartialResidue), with the refinement after it
        await cloud.instance.workerCommand.fill_partial_residue(molecule.molNo, "A", 32, "");
        await cloud.instance.workerCommand.refine_residues_using_atom_cid(molecule.molNo, "//A/32", "TRIPLE", 4000);
        await molecule.redraw();
        await cloud.instance.whenMoleculesResolved();
        expect(await atoms(molecule)).toBe(partial + 1);

        // The molecule kept its structure, and the fill is its last step
        expect(molecule.gemmiStructure && !molecule.gemmiStructure.isDeleted()).toBe(true);
        expect(history().steps).toHaveLength(2);
        expect(history().steps[1].commands).toEqual(["fill_partial_residue", "refine_residues_using_atom_cid"]);
        expect(typeof history().steps[1].atoms).toBe("number");
        expect(history().canUndo(molecule.uniqueId)).toBe(true);

        await molecule.undo();
        expect(await atoms(molecule)).toBe(partial);
        expect(history().canRedo(molecule.uniqueId)).toBe(true);
    });
});
