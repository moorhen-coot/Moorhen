/**
 * A change that changed nothing (.roadmaps/worker-state.md, decision 5). The revision of a molecule is raised by
 * every command said to change its atoms, also one that failed or found nothing to do. When the gemmi structure
 * reads the worker's atoms back and they are the ones it has, the structure is left as it is, the revision stays
 * (never stepped back: a number is not used for other atoms), the file the molecule was read from is still what
 * it writes, and those who listen for molecule changes are not told.
 */
import { version } from "@/version";
import { MoorhenMolecule } from "@/utils/MoorhenMolecule";
import { categoriesOf, moorhenRows, normalised } from "./cifText";
import { createCloudInstance, flush, jobUrl, loadCootModules, readTestData, type CloudInstance } from "./cloudHost/cloudHostHarness";

jest.setTimeout(180_000);

let cloud: CloudInstance;
let changed: string[];

beforeAll(loadCootModules);
beforeEach(async () => {
    cloud = await createCloudInstance();
    changed = [];
    cloud.instance.newMoleculeChangedCallback(uid => changed.push(uid));
});
afterEach(() => {
    jest.restoreAllMocks();
    return cloud.cleanup();
});

const load = async (fileName: string): Promise<MoorhenMolecule> => {
    const [entry] = await cloud.instance.files.loadFiles({ url: jobUrl(fileName), filename: fileName }, "cloud");
    await flush(50);
    return cloud.instance.getMolecule(entry.uniqueID);
};

/** A command said to change the molecule that changes nothing: it has no such chain */
const changeNothing = (molecule: MoorhenMolecule) => cloud.instance.workerCommand.delete_using_cid(molecule.molNo, "//zz/99999", "LITERAL");

const firstSerial = (molecule: MoorhenMolecule) => {
    const model = molecule.gemmiStructure.first_model();
    const chains = model.chains;
    const chain = chains.get(0);
    const residues = chain.residues;
    const residue = residues.get(residues.size() - 1);
    const atoms = residue.atoms;
    const atom = atoms.get(0);
    const serial = atom.serial;
    [atom, atoms, residue, residues, chain, chains, model].forEach(object => object.delete());
    return serial;
};

describe.each(["5a3h.mmcif", "5a3h.pdb", "7avk.cif"])("%s", fileName => {
    test("the atoms the worker gives back for the file are the ones the structure read from it", async () => {
        const molecule = await load(fileName);
        const incoming = window.gemmiModule.read_structure_from_string(await molecule.getAtoms(), molecule.name);
        const diff = window.gemmiModule.replace_structure_record(molecule.gemmiStructure, incoming);
        try {
            expect(diff.changed).toBe(false);
        } finally {
            diff.delete();
            incoming.delete();
        }
    });

    test("a command that changed nothing: nobody is told, and the file written is the one read", async () => {
        const molecule = await load(fileName);
        const [structure, serial] = [molecule.gemmiStructure, firstSerial(molecule)];
        const before = await molecule.writeStructure();

        await changeNothing(molecule);
        // Counted like any change, until the atoms are read back
        expect([molecule.revision, molecule.gemmiStructureStale]).toEqual([1, true]);
        await cloud.instance.whenMoleculesResolved();
        // The revision is not stepped back; both copies are at it
        expect([molecule.revision, molecule.gemmiStructureStale, molecule.workerCopyStale]).toEqual([1, false, false]);
        expect(changed).toEqual([]);
        // The structure was left as it is: not the worker's rendition of it, whose atoms are numbered afresh
        expect(molecule.gemmiStructure).toBe(structure);
        expect(firstSerial(molecule)).toBe(serial);

        const after = await molecule.writeStructure();
        expect(after).toBe(before);
        expect(moorhenRows(categoriesOf(after))).toEqual([]);

        // And again, drawn by the caller this time
        await changeNothing(molecule);
        await molecule.redraw();
        expect(molecule.revision).toBe(2);
        expect(changed).toEqual([]);
        expect(await molecule.writeStructure()).toBe(before);
    });
});

test("an mmCIF file nothing changed is still written as it was read, after a command that changed nothing", async () => {
    const molecule = await load("5a3h.mmcif");
    await changeNothing(molecule);
    await cloud.instance.whenMoleculesResolved();
    expect(normalised(await cloud.instance.files.save(molecule.uniqueId, { format: "mmcif" }))).toBe(normalised(readTestData("5a3h.mmcif") as string));
});

test("a change and the change back, with nothing read in between, are no change", async () => {
    const molecule = await load("5a3h.mmcif");
    const { workerCommand } = cloud.instance;
    const before = await molecule.writeStructure();
    await workerCommand.set_occupancy(molecule.molNo, "//A/10", 0.5);
    await workerCommand.set_occupancy(molecule.molNo, "//A/10", 1);
    await cloud.instance.whenMoleculesResolved();
    expect(molecule.revision).toBe(2);
    expect(changed).toEqual([]);
    expect(await molecule.writeStructure()).toBe(before);
});

test("after an edit that emptied chains of the structure, a command that changed nothing tells nobody", async () => {
    const molecule = await load("5a3h.pdb");
    // The ligands are a chain of their own, the waters another: both are left with no residue
    await molecule.editStructureRecord(record => window.gemmiModule.remove_ligands_and_waters_structure(record));
    await cloud.instance.whenMoleculesResolved();
    expect(changed).toEqual([molecule.uniqueId]);
    const structure = molecule.gemmiStructure;
    const written = await molecule.writeStructure();

    await changeNothing(molecule);
    await cloud.instance.whenMoleculesResolved();
    expect(changed).toEqual([molecule.uniqueId]);
    expect(molecule.gemmiStructure).toBe(structure);
    expect(await molecule.writeStructure()).toBe(written);
});

test("after a change that did change the atoms, one that changed nothing leaves the file an edited one and tells nobody again", async () => {
    const molecule = await load("5a3h.mmcif");
    await molecule.deleteCid("//A/10", true);
    expect(changed).toEqual([molecule.uniqueId]);
    const edited = await molecule.writeStructure();
    expect(moorhenRows(categoriesOf(edited))).toEqual([`Moorhen 'model building' ${version} ? 6`]);

    await changeNothing(molecule);
    await cloud.instance.whenMoleculesResolved();
    expect(molecule.revision).toBe(2);
    expect(changed).toEqual([molecule.uniqueId]);
    expect(await molecule.writeStructure()).toBe(edited);
});

test("a change that came while the atoms that changed nothing were being read is not lost", async () => {
    const molecule = await load("5a3h.mmcif");
    const atoms = await molecule.getAtoms();
    let release: (text: string) => void;
    jest.spyOn(molecule, "getAtoms").mockImplementationOnce(() => new Promise<string>(resolve => (release = resolve)));
    await changeNothing(molecule);
    const reading = molecule.updateAtoms();
    await flush();
    // Read at revision 1, from before this one
    await cloud.instance.workerCommand.delete_using_cid(molecule.molNo, "//A/10", "LITERAL");
    release(atoms);
    await reading;
    expect([molecule.revision, molecule.gemmiStructureStale]).toEqual([2, true]);
    expect(changed).toEqual([]);
    await cloud.instance.whenMoleculesResolved();
    expect(changed).toEqual([molecule.uniqueId]);
    expect(await molecule.gemmiAtomsForCid("//A/10")).toHaveLength(0);
});

test("an edit of the structure record that left it as it was is not recorded", async () => {
    const molecule = await load("5a3h.mmcif");
    await molecule.editStructureRecord(() => {});
    expect([molecule.revision, molecule.workerCopyStale]).toEqual([0, false]);
    await cloud.instance.whenMoleculesResolved();
    expect(changed).toEqual([]);
});

test("a file gemmi could not read and Coot could: the structure is made from the worker's atoms when it is needed", async () => {
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    jest.spyOn(MoorhenMolecule.prototype, "updateGemmiStructure").mockRejectedValueOnce(new Error("gemmi cannot read this"));
    // Loaded and nothing else: not drawn, which would read the atoms for its own needs
    const molecule = new MoorhenMolecule(cloud.instance);
    await molecule.loadToCootFromString(readTestData("5a3h.pdb") as string, "5a3h");
    warn.mockRestore();
    expect(molecule.molNo).toBeGreaterThanOrEqual(0);
    expect(molecule.gemmiStructure).toBeFalsy();
    // Not said to be current, so whoever needs it reads it from the worker: here the writer
    expect(molecule.gemmiStructureStale).toBe(true);
    expect(categoriesOf(await molecule.writeStructure()).has("atom_site")).toBe(true);
    expect(molecule.gemmiStructureStale).toBe(false);
    expect(molecule.sequences.length).toBeGreaterThan(0);
    await molecule.delete(true);
});
