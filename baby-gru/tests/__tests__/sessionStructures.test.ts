/**
 * Sessions, backups and copies hold the file the one writer gives (.roadmaps/structure-record.md, phase 6):
 * molecule.writeStructureForSession(), not the worker's text of the atoms. A molecule that comes back from a
 * session, or a copy of one, has what its file said beside the atoms, and is written with it in turn.
 *
 * The dictionaries of the instance's list are not in those files: a session saves the list itself, with the
 * molecule each dictionary was read for, and restores from it alone.
 */
import { version } from "@/version";
import { readDictionary } from "@/utils/dictionaries";
import { MoorhenTimeCapsule } from "@/utils/MoorhenTimeCapsule";
import { blocks, categoriesOf, keptOnceEdited, moorhenRows, normalised } from "./cifText";
import { createCloudInstance, flush, jobUrl, loadCootModules, readTestData, type CloudInstance } from "./cloudHost/cloudHostHarness";

jest.setTimeout(180_000);

let first: CloudInstance;
let second: CloudInstance;

beforeAll(loadCootModules);
beforeEach(async () => {
    first = await createCloudInstance();
});
afterEach(async () => {
    jest.restoreAllMocks();
    await first?.cleanup();
    await second?.cleanup();
    first = undefined;
    second = undefined;
});

const loadModel = async (cloud: CloudInstance, fileName: string) => {
    const [entry] = await cloud.instance.files.loadFiles({ url: jobUrl(fileName), filename: fileName }, "cloud");
    const molecule = cloud.instance.getMolecule(entry.uniqueID);
    if (molecule.gemmiStructureStale) await molecule.updateAtoms();
    await flush(50);
    return molecule;
};

/** The session of the first instance, as a backup or a session file holds it, restored into a second one */
const saveAndRestore = async () => {
    const session = await first.instance.getTimeCapsuleRef().current.fetchSession(false);
    second = await createCloudInstance();
    expect(await MoorhenTimeCapsule.loadSessionFromJsonString(JSON.stringify(session), second.instance)).toBe(0);
    await flush(50);
    return { session, restored: second.instance.getMoleculeList() };
};

const atomCount = (cloud: CloudInstance, molNo: number) => cloud.instance.workerCommand.get_number_of_atoms(molNo);

/** The atoms the worker has, as PDB lines without their serial numbers: which atoms, where, in which order */
const workerAtoms = async (cloud: CloudInstance, molNo: number) =>
    ((await cloud.instance.workerCommand.molecule_to_PDB_string(molNo)) as string)
        .split("\n")
        .filter(line => /^(ATOM|HETATM)/.test(line))
        .map(line => line.slice(0, 6) + line.slice(11, 66));

const listed = (cloud: CloudInstance) =>
    Object.values(cloud.store.getState().dictionaries.loaded)
        .map(dictionary => `${dictionary.compId}:${dictionary.moleculeUid ?? "every molecule"}`)
        .sort();

describe("a session", () => {
    test("holds the file of a molecule nothing changed, and the molecule restored writes it again", async () => {
        const file = readTestData("5a3h.mmcif") as string;
        const molecule = await loadModel(first, "5a3h.mmcif");
        const { session, restored } = await saveAndRestore();

        expect(session.moleculeData[0].coordFormat).toBe("mmcif");
        expect(normalised(session.moleculeData[0].coordString)).toBe(normalised(file));
        expect(categoriesOf(session.moleculeData[0].coordString).size).toBe(75);

        expect(restored).toHaveLength(1);
        expect(restored[0].uniqueId).toBe(molecule.uniqueId);
        expect(restored[0].revision).toBe(0);
        expect(normalised(await restored[0].writeStructure())).toBe(normalised(file));
        expect(await atomCount(second, restored[0].molNo)).toBe(await atomCount(first, molecule.molNo));
    });

    test("holds an edited molecule with the rest of its file, named as edited by Moorhen once", async () => {
        const before = categoriesOf(readTestData("5a3h.mmcif") as string);
        const molecule = await loadModel(first, "5a3h.mmcif");
        await first.instance.workerCommand.delete_using_cid(molecule.molNo, "//A/10", "LITERAL");
        const { session, restored } = await saveAndRestore();

        const saved = categoriesOf(session.moleculeData[0].coordString);
        // Without what described the atoms as they were (cifText.ts), as any file of an edited molecule
        expect([...saved.keys()].sort()).toEqual(keptOnceEdited(before, "5a3h"));
        expect([...saved.keys()].filter(category => saved.get(category) !== before.get(category)).sort()).toEqual(["atom_site", "refine", "software"]);
        expect(moorhenRows(saved)).toEqual([`Moorhen 'model building' ${version} ? 6`]);

        // The molecule restored: the same atoms in the worker, and the file it was saved as while nothing changes
        expect(await workerAtoms(second, restored[0].molNo)).toEqual(await workerAtoms(first, molecule.molNo));
        expect(normalised(await restored[0].writeStructure())).toBe(normalised(session.moleculeData[0].coordString));

        // Edited again after the restore: its file still, and still one row for this Moorhen
        await second.instance.workerCommand.delete_using_cid(restored[0].molNo, "//A/11", "LITERAL");
        const again = categoriesOf(await restored[0].writeStructure());
        expect([...again.keys()].sort()).toEqual(keptOnceEdited(before, "5a3h"));
        expect(moorhenRows(again)).toHaveLength(1);
        expect(again.get("atom_site")).not.toMatch(/ A 1 1[01] /);
    });

    test("holds a molecule read from a PDB file as mmCIF, with its remarks", async () => {
        const molecule = await loadModel(first, "5a3h.pdb");
        expect(molecule.coordsFormat).toBe("pdb");
        const remarks = (readTestData("5a3h.pdb") as string).split("\n").filter(line => line.startsWith("REMARK"));
        const { session, restored } = await saveAndRestore();

        expect(session.moleculeData[0].coordFormat).toBe("mmcif");
        const saved = categoriesOf(session.moleculeData[0].coordString);
        expect(saved.has("database_PDB_remark")).toBe(true);
        expect(remarks.length).toBeGreaterThan(200);

        expect(restored[0].coordsFormat).toBe("mmcif");
        expect(await workerAtoms(second, restored[0].molNo)).toEqual(await workerAtoms(first, molecule.molNo));
        expect(restored[0].sequences.map(sequence => [sequence.chain, sequence.sequence.length])).toEqual(
            molecule.sequences.map(sequence => [sequence.chain, sequence.sequence.length])
        );
        // The remarks are in the file the restored molecule writes too
        const written = categoriesOf(await restored[0].writeStructure());
        expect(written.get("database_PDB_remark")).toBe(saved.get("database_PDB_remark"));
        // One row per remark number: the crystallisation remark among them
        expect(written.get("database_PDB_remark")).toMatch(/^280$/m);
    });

    test("a molecule the writer cannot write is saved as the worker writes it", async () => {
        const molecule = await loadModel(first, "5a3h.pdb");
        jest.spyOn(molecule, "writeStructure").mockRejectedValue(new Error("no structure"));
        const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
        const session = await first.instance.getTimeCapsuleRef().current.fetchSession(false);

        expect(session.moleculeData[0].coordFormat).toBe("pdb");
        expect(session.moleculeData[0].coordString).toBe(await molecule.getAtoms());
        expect(session.moleculeData[0].coordString).toMatch(/^ATOM  /m);
        expect(warn.mock.calls.map(call => String(call[0])).join("\n")).toContain("saved as the worker writes it");
    });
});

describe("the dictionaries of a session", () => {
    test("are in its list and not in the files of its molecules; a download after the restore has them", async () => {
        const molecule = await loadModel(first, "5a3h.mmcif");
        for (const name of ["BGC.cif", "G2F.cif"]) await readDictionary(first.instance, readTestData(name) as string, null, name);
        expect(blocks(await molecule.writeStructure()).map(([name]) => name)).toEqual(["5A3H", "comp_list", "comp_BGC", "comp_G2F"]);

        const { session, restored } = await saveAndRestore();
        expect(blocks(session.moleculeData[0].coordString).map(([name]) => name)).toEqual(["5A3H"]);
        expect(session.dictionaries.map(dictionary => dictionary.compId).sort()).toEqual(["BGC", "G2F"]);

        expect(listed(second)).toEqual(["BGC:every molecule", "G2F:every molecule"]);
        expect(blocks(await restored[0].writeStructure()).map(([name]) => name)).toEqual(["5A3H", "comp_list", "comp_BGC", "comp_G2F"]);
    });

    test("a file that came with a dictionary since replaced: the one of the list is restored, not the file's", async () => {
        // A file as Moorhen downloads it, with the dictionary of its glucose
        const bgc = readTestData("BGC.cif") as string;
        const writer = await loadModel(first, "5a3h.mmcif");
        await readDictionary(first.instance, bgc, null, "BGC.cif");
        const download = await writer.writeStructure();
        await first.cleanup();

        // Read by another Moorhen: its dictionary is read with it, for every molecule. Then another dictionary of
        // glucose is read for every molecule, and stands
        first = await createCloudInstance();
        await first.instance.files.loadCifString(download, "downloaded");
        const [molecule] = first.instance.getMoleculeList();
        const replaced = bgc.replace("data_comp_BGC", "data_comp_BGC\n# another glucose");
        expect(replaced).not.toBe(bgc);
        await readDictionary(first.instance, replaced, null, "another.cif");
        const standing = (cloud: CloudInstance) =>
            Object.values(cloud.store.getState().dictionaries.loaded).find(dictionary => dictionary.compId === "BGC" && dictionary.moleculeUid === null);
        expect(standing(first).content).toContain("# another glucose");

        // The molecule's file still has the block it came with, as a session saves it
        const { session, restored } = await saveAndRestore();
        expect(blocks(session.moleculeData[0].coordString).map(([name]) => name)).toContain("comp_BGC");
        expect(restored[0].uniqueId).toBe(molecule.uniqueId);
        // Which is not read over the list's on restore
        expect(listed(second)).toEqual(listed(first));
        expect(standing(second).content).toBe(standing(first).content);
    });
});

describe("a copy of a molecule", () => {
    test("has the file of the molecule, in a document of its own", async () => {
        const file = readTestData("5a3h.mmcif") as string;
        const molecule = await loadModel(first, "5a3h.mmcif");
        const copy = await molecule.copyMolecule(false);

        expect(copy.gemmiDocument).toBeTruthy();
        expect(copy.gemmiDocument).not.toBe(molecule.gemmiDocument);
        expect(copy.gemmiStructure).not.toBe(molecule.gemmiStructure);
        expect(copy.gemmiStructureStale).toBe(false);
        expect(await atomCount(first, copy.molNo)).toBe(await atomCount(first, molecule.molNo));
        expect(normalised(await copy.writeStructure())).toBe(normalised(file));

        // Its own: the molecule it was copied from can go
        await molecule.delete(true);
        expect(normalised(await copy.writeStructure())).toBe(normalised(file));
        await copy.delete(true);
    });

    test("of an edited molecule: the edited atoms, the rest of the file, Moorhen named once", async () => {
        const before = categoriesOf(readTestData("5a3h.mmcif") as string);
        const molecule = await loadModel(first, "5a3h.mmcif");
        await first.instance.workerCommand.delete_using_cid(molecule.molNo, "//A/10", "LITERAL");
        const copy = await molecule.copyMolecule(false);

        expect(await workerAtoms(first, copy.molNo)).toEqual(await workerAtoms(first, molecule.molNo));
        const written = categoriesOf(await copy.writeStructure());
        expect([...written.keys()].sort()).toEqual(keptOnceEdited(before, "5a3h"));
        expect(moorhenRows(written)).toHaveLength(1);
        expect(written.get("atom_site")).not.toMatch(/ A 1 10 /);
        await copy.delete(true);
    });

    test("of a molecule read from a PDB file: mmCIF, with its remarks", async () => {
        const molecule = await loadModel(first, "5a3h.pdb");
        const copy = await molecule.copyMolecule(false);

        expect(copy.coordsFormat).toBe("mmcif");
        expect(await workerAtoms(first, copy.molNo)).toEqual(await workerAtoms(first, molecule.molNo));
        expect(categoriesOf(await copy.writeStructure()).get("database_PDB_remark")).toMatch(/^280$/m);
        await copy.delete(true);
    });
});
