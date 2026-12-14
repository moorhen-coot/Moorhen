/*
 * getMonomerMolecule (src/utils/monomers.ts): a monomer made in Coot from its code, its dictionary
 * looked up as Get Monomer does. Shared by the Get Monomer menu and by fitting a ligand by its code.
 */
import { dictionaryCompoundName } from "@/utils/dictionaries";
import { getMonomerMolecule, loadedSuggestionsFirst, monomerSuggestions } from "@/utils/monomers";
import { FIT_CLUSTER_VOLUME_KEY, FIT_CORRELATION_KEY } from "@/utils/MoorhenMolecule";
import { createCloudInstance, flush, jobUrl, loadCootModules, readTestData, resetFetch, type CloudInstance } from "./cloudHost/cloudHostHarness";

jest.setTimeout(120_000);

const LIBRARY = "http://monomers.test";

let cloud: CloudInstance;
let originalFetch: typeof fetch;
let fetched: string[];

beforeAll(loadCootModules);
beforeEach(async () => {
    resetFetch();
    cloud = await createCloudInstance();
    cloud.instance.setPaths(cloud.instance.paths.urlPrefix, LIBRARY);
    // A local monomer library serving the committed <CODE>.cif files; nothing else is reachable
    originalFetch = globalThis.fetch;
    fetched = [];
    globalThis.fetch = (async (input: string | URL | Request) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        fetched.push(url);
        return originalFetch(url.startsWith(LIBRARY) ? jobUrl(url.split("/").pop()) : input);
    }) as typeof fetch;
});
afterEach(async () => {
    globalThis.fetch = originalFetch;
    await cloud.cleanup();
});

const atoms = async (molNo: number) =>
    (await cloud.commandCentre.cootCommand({ returnType: "int", command: "get_number_of_atoms", commandArgs: [molNo] }, false)).data.result
        .result as number;

describe("getMonomerMolecule", () => {
    test("default: a code Coot does not know is looked up, read for every molecule, and made", async () => {
        const monomer = await getMonomerMolecule(cloud.instance, "bgc");
        expect(monomer).not.toBeNull();
        expect(await atoms(monomer.molNo)).toBeGreaterThan(0);
        expect(fetched).toContain(`${LIBRARY}/b/BGC.cif`);
        await flush();
        expect(Object.values(cloud.store.getState().dictionaries.loaded).map(entry => [entry.compId, entry.moleculeUid])).toEqual([["BGC", null]]);
    });

    test("one source: its dictionary only, returned with the monomer", async () => {
        const monomer = await getMonomerMolecule(cloud.instance, "BGC", { source: "local-monomer-library" });
        expect(monomer?.dictionary).toContain("data_comp_BGC");
        expect(await atoms(monomer.molNo)).toBeGreaterThan(0);
    });

    test("imported dictionaries only: nothing is looked up", async () => {
        expect(await getMonomerMolecule(cloud.instance, "BGC", { source: "libcoot-api" })).toBeNull();
        expect(fetched).toEqual([]);
    });

    test("a dictionary loaded for one molecule only is found, with no molecule chosen", async () => {
        // The session's dictionary list is looked up first: the monomer is made with the number of
        // the molecule the dictionary was read for, so Coot uses it as it is
        const [entry] = await cloud.instance.files.loadFiles(jobUrl("5a3h.pdb"));
        await cloud.instance.getMolecule(entry.uniqueID).addDict(readTestData("BGC.cif") as string);
        await flush();
        fetched.length = 0;
        const monomer = await getMonomerMolecule(cloud.instance, "BGC", { source: "libcoot-api" });
        expect(monomer).not.toBeNull();
        expect(monomer.dictionary).toContain("data_comp_BGC");
        expect(await atoms(monomer.molNo)).toBeGreaterThan(0);
        expect(fetched).toEqual([]);
    });

    test("a code no source has gives null", async () => {
        expect(await getMonomerMolecule(cloud.instance, "ZZZ", { source: "local-monomer-library" })).toBeNull();
    });

    test("a monomer made from its code is a template fitLigand can use, without being in the store", async () => {
        const [model] = await cloud.instance.files.loadFiles(jobUrl("5a3h_no_ligand.pdb"));
        const protein = cloud.instance.getMolecule(model.uniqueID);
        const maps = await cloud.instance.files.loadFiles(jobUrl("5a3h_sigmaa.mtz"));
        const map = maps.find(entry => entry.type === "map");
        expect(map).toBeDefined();
        const mapMolNo = map.molNo;

        const template = await getMonomerMolecule(cloud.instance, "BGC");
        expect(template).not.toBeNull();
        const poses = await protein.fitLigand(mapMolNo, template.molNo, false, false, false, 10);
        expect(poses.length).toBeGreaterThan(0);
        for (const pose of poses) expect(await atoms(pose.molNo)).toBeGreaterThan(0);
        // Each pose carries its correlation with the map, best first (Coot lists them by density cluster)
        const correlations = poses.map(pose => Number(pose.metadata[FIT_CORRELATION_KEY]));
        for (const correlation of correlations) expect(Number.isFinite(correlation)).toBe(true);
        expect(correlations).toEqual([...correlations].sort((a, b) => b - a));
        for (const pose of poses) expect(pose.metadata[FIT_CLUSTER_VOLUME_KEY]).toMatch(/^\d+ Å³$/);
        await Promise.all(poses.map(pose => pose.delete()));
    });
});

describe("what Get Monomer suggests", () => {
    const LIBRARY_LIST = [
        { three_letter_code: "ATP", name: "adenosine-5-triphosphate" },
        { three_letter_code: "BGC", name: "beta-d-glucopyranose" },
        { three_letter_code: "GOL", name: "glycerol" },
    ];
    const entry = (compId: string, moleculeUid: string | null, content: string, source?: string) => ({ compId, moleculeUid, content, source });

    test("a compound's name is read from its dictionary", () => {
        // The data_comp_list table (monomer library, AceDRG), quotes and padding dropped
        expect(dictionaryCompoundName(readTestData("BGC.cif") as string, "BGC")).toBe("BETA-D-GLUCOSE");
        expect(dictionaryCompoundName(readTestData("BGC.cif") as string, "GLC")).toBeUndefined();
        // A single value (PDBe), on its line, on the next one, or as a text field
        expect(dictionaryCompoundName("data_ATP\n_chem_comp.id ATP\n_chem_comp.name \"ADENOSINE-5'-TRIPHOSPHATE\"\n", "ATP")).toBe("ADENOSINE-5'-TRIPHOSPHATE");
        expect(dictionaryCompoundName("data_XYZ\n_chem_comp.name\n'a long name'\n_chem_comp.type NON-POLYMER\n", "XYZ")).toBe("a long name");
        expect(dictionaryCompoundName("data_XYZ\n_chem_comp.name\n;a very\nlong name\n;\n_chem_comp.type NON-POLYMER\n", "XYZ")).toBe("a very long name");
        // Not said
        expect(dictionaryCompoundName("data_comp_LIG\nloop_\n_chem_comp_atom.comp_id\n_chem_comp_atom.atom_id\nLIG C1\n", "LIG")).toBeUndefined();
        expect(dictionaryCompoundName("data_XYZ\n_chem_comp.name ?\n", "XYZ")).toBeUndefined();
    });

    test("the session's dictionaries come first, one per code, the library's entry for that code left out", () => {
        const loaded = {
            "uid-1|LIG": entry("LIG", "uid-1", "data_comp_LIG\n", "LIG.cif"),
            "uid-1|BGC": entry("BGC", "uid-1", "data_comp_BGC\n", "monomer library"),
            "*|BGC": entry("BGC", null, readTestData("BGC.cif") as string, "BGC.cif"),
            "uid-1|GOL": entry("GOL", "uid-1", "data_comp_GOL\n"),
            "gone|ATP": entry("ATP", "gone", "data_comp_ATP\n"),
        };
        const suggestions = monomerSuggestions(loaded, LIBRARY_LIST, uniqueId => (uniqueId === "uid-1" ? 3 : undefined));
        expect(suggestions).toEqual([
            // Read for every molecule and for one: the one for every molecule; named by its own text
            { three_letter_code: "BGC", name: "beta-d-glucose", loaded: { source: "BGC.cif", molNo: -999999 } },
            // Its text has no name: the library's
            { three_letter_code: "GOL", name: "glycerol", loaded: { source: undefined, molNo: 3 } },
            // Nor has the library: its code
            { three_letter_code: "LIG", name: "LIG", loaded: { source: "LIG.cif", molNo: 3 } },
            // Read for a molecule that is not listed: left to the library
            { three_letter_code: "ATP", name: "adenosine-5-triphosphate" },
        ]);
        // Nothing loaded: the library's list as it is
        expect(monomerSuggestions({}, LIBRARY_LIST, () => undefined)).toBe(LIBRARY_LIST);
    });

    test("hits from the session's dictionaries are listed before the library's, each in the order found", () => {
        const suggestions = monomerSuggestions(
            { "*|BGC": entry("BGC", null, "data_comp_BGC\n"), "*|LIG": entry("LIG", null, "data_comp_LIG\n") },
            LIBRARY_LIST,
            () => undefined
        );
        const hits = ["ATP", "LIG", "GOL", "BGC"].map(code => suggestions.find(item => item.three_letter_code === code));
        expect(loadedSuggestionsFirst(hits).map(item => item.three_letter_code)).toEqual(["LIG", "BGC", "ATP", "GOL"]);
    });

    test("Coot draws a loaded dictionary's compound, for the suggestion's picture", async () => {
        const [model] = await cloud.instance.files.loadFiles(jobUrl("5a3h.pdb"));
        await cloud.instance.getMolecule(model.uniqueID).addDict(readTestData("BGC.cif") as string);
        await flush();
        const [suggestion] = monomerSuggestions(cloud.store.getState().dictionaries.loaded, [], uniqueId => cloud.instance.getMolecule(uniqueId)?.molNo);
        expect(suggestion).toMatchObject({ three_letter_code: "BGC", name: "beta-d-glucose" });
        const svg = (
            await cloud.commandCentre.cootCommand(
                {
                    returnType: "string",
                    command: "get_svg_for_residue_type",
                    commandArgs: [suggestion.loaded.molNo, "BGC", true, "dark-bonds/transparent-bg"],
                },
                false
            )
        ).data.result.result as string;
        // What the picker's resizing needs: an <svg> with a viewBox
        expect(svg).toContain("<svg");
        expect(svg).toMatch(/viewBox=['"]/);
    });
});
