/**
 * instance.files.isModified(uniqueID): whether a molecule's atoms changed since it was last read from a file, for a
 * host that saves back only what the user changed (CCP4 Cloud's exit data). It follows the molecule's revision
 * against the revision its file was read at (MoorhenMolecule.fileRevision): undo back to the file, and
 * files.replace, make it unmodified again.
 */
import { type CloudInstance, createCloudInstance, flush, jobUrl, loadCootModules, readTestData } from "./cloudHost/cloudHostHarness";

jest.setTimeout(180_000);

let cloud: CloudInstance;

beforeAll(loadCootModules);
beforeEach(async () => {
    cloud = await createCloudInstance();
});
afterEach(() => {
    jest.restoreAllMocks();
    return cloud.cleanup();
});

const load = async (fileName = "5a3h.pdb") => {
    const [entry] = await cloud.instance.files.loadFiles({ url: jobUrl(fileName), filename: fileName }, "cloud");
    await flush(50);
    return entry.uniqueID;
};

test("a molecule just loaded is not modified, and is once its atoms change", async () => {
    const uniqueID = await load();
    expect(cloud.instance.files.isModified(uniqueID)).toBe(false);
    await cloud.instance.getMolecule(uniqueID).deleteCid("//A/10", true);
    expect(cloud.instance.files.isModified(uniqueID)).toBe(true);
});

test("undoing every change makes it unmodified again, redoing makes it modified", async () => {
    const uniqueID = await load();
    const molecule = cloud.instance.getMolecule(uniqueID);
    await molecule.deleteCid("//A/10", true);
    await molecule.undo();
    expect(cloud.instance.files.isModified(uniqueID)).toBe(false);
    await molecule.redo();
    expect(cloud.instance.files.isModified(uniqueID)).toBe(true);
});

test("files.replace makes it unmodified: the new file is what it was read from", async () => {
    const uniqueID = await load();
    await cloud.instance.getMolecule(uniqueID).deleteCid("//A/10", true);
    await cloud.instance.files.replace(uniqueID, readTestData("5a3h_no_ligand.pdb") as string);
    expect(cloud.instance.files.isModified(uniqueID)).toBe(false);
});

test("an unknown unique ID is refused", async () => {
    await load();
    expect(() => cloud.instance.files.isModified("no-such-molecule")).toThrow("No molecule with uniqueID no-such-molecule");
});
