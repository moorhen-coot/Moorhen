import { parseFasta } from "./fasta";
import { drawDefaultRepresentation } from "./Representation/defaultRepresentation";
import { centreOfObject } from "../store/threeDObjectsSlice";
import pako from "pako";
import type { Dispatch, Store } from "redux";
import { MoorhenInstance } from "@/InstanceManager";
import { CootCommandError } from "@/InstanceManager/CommandCentre/CootCommandError";
import type { GltfGroupsJS } from "@/InstanceManager/CommandCentre/WorkerWrapper";
import type { LoadFileSettings } from "@/InstanceManager/MoorhenInstance";
import { MoorhenReduxStoreType, enqueueSnackbar, setSeqViewerOption, setShownBottomPanel } from "@/store";
import { moorhensession } from "../protobuf/MoorhenSession";
import { setActiveMap } from "../store/generalStatesSlice";
import { setValidationJson } from "../store/jsonValidation";
import { addMap } from "../store/mapsSlice";
import { showModal } from "../store/modalsSlice";
import { addCustomRepresentation, addMoleculeList, removeMolecule } from "../store/moleculesSlice";
import { setAfJson, setEsmJson, setHomologsJson, setMrParseModels, setTargetSequence } from "../store/mrParseSlice";
import { moorhen } from "../types/moorhen";
import { MoorhenMap } from "./MoorhenMap";
import { MoorhenMolecule } from "./MoorhenMolecule";
import { CubeFormatError } from "./cubeFile";
import { isCubeFileName, loadCubeFile } from "./loadCubeFile";
import { loadMtzMaps } from "./MtzLoading";
import { processNEFFileAutoLoader } from "./NEFFileAutoLoader"
import { MoorhenTimeCapsule } from "./MoorhenTimeCapsule";
import { modalKeys } from "./enums";
import { MOVIE_EXTENSION } from "./movieContainer";
import { openMovieFile } from "./openMovieFile";
import { decompressDracoGltf } from "./gltfDraco";
import { createDracoDecode } from "./gltfDracoDecoder";
import { gltfExternalUris, gltfIsDracoCompressed, gltfUnsupportedFeature, isRemoteUri } from "./gltfInspect";
import { gltfMaterials } from "./gltfTextures";
import { moleculeNameFromFileName } from "./utils";
import { readDictionary } from "./dictionaries";
import { drawLigandBonds } from "./Representation/defaultRepresentation";
import { addTransformation } from "@/store/conformationalChangesSlice";
import type { ConformationalChange } from "@/utils/conformationalChange";
import { setMoleculeListVisible } from "./moleculeVisibility";
// import { pdbqtToPdb } from "./pdbqtToPdb";

interface MrParsePDBModelJson {
    chain_id: string;
    ellg: number;
    frac_scat: null | number;
    length: number;
    molecular_weight: number;
    name: string;
    ncopies: null | number;
    pdb_file: null | string;
    pdb_id: string;
    pdb_url: string;
    query_start: number;
    query_stop: number;
    range: string;
    region_id: number;
    region_index: number;
    resolution: number;
    rmsd: null | number;
    score: number;
    seq_ident: number;
    total_frac_scat: null | number;
    total_frac_scat_known: null | number;
}

interface MrParseAFModelJson {
    chain_id: string;
    ellg: number;
    frac_scat: null | number;
    length: number;
    molecular_weight: number;
    name: string;
    ncopies: any;
    pdb_file: null | string;
    pdb_id: string;
    pdb_url: string;
    query_start: number;
    query_stop: number;
    range: string;
    region_id: number;
    region_index: number;
    resolution: number;
    rmsd: null | number;
    score: number;
    seq_ident: number;
    total_frac_scat: null | number;
    total_frac_scat_known: null | number;
}

export const parseCifDict = async (file: File) => {
    const result: { comp_id: string; dict_contents: string }[] = [];
    const fileContent = await file.text();
    const compIdsVector = window.gemmiModule.parse_ligand_dict_info(fileContent);
    const compIdsVectorSize = compIdsVector.size();
    for (let i = 0; i < compIdsVectorSize; i++) {
        const ligandInfo = compIdsVector.get(i);
        if (ligandInfo.comp_id.length > 0) {
            result.push({ ...ligandInfo });
        }
    }
    compIdsVector.delete();
    return result;
};

const readCoordsString = async (
    fileString: string,
    fileName: string,
    moorhenInstance: MoorhenInstance,
    backgroundColor: [number, number, number, number],
    defaultBondSmoothness: number | null,
    uniqueId?: string
): Promise<moorhen.Molecule> => {
    const newMolecule = new MoorhenMolecule(moorhenInstance);
    // Before the load: the dictionaries it fetches are recorded against the molecule's unique ID
    if (uniqueId) {
        newMolecule.uniqueId = uniqueId;
    }
    newMolecule.setBackgroundColour(backgroundColor);
    newMolecule.defaultBondOptions.smoothness = defaultBondSmoothness;
    await newMolecule.loadToCootFromString(fileString, fileName);
    return newMolecule;
};

const loadConformationalChange = async (file: File) => {
    const json = JSON.parse(await file.text()) as ConformationalChange;

    if (
        json.format !== "moorhen-conformational-change" ||
        json.version !== 1 ||
        typeof json.uniqueId !== "string" ||
        !Array.isArray(json.displacements) ||
        !Array.isArray(json.alignmentAtomKeys)
    ) {
        throw new Error("Invalid or unsupported conformational transformation file");
    }

    return json;
};

export const drawModels = async (newMolecules: MoorhenMolecule[], moorhenInstance: MoorhenInstance) => {

    for (const newMolecule of newMolecules) {
        const hasLongSequence = newMolecule.sequences.some(item => item.sequence.length > 10);
        // The shown scene's default style; a short chain (a peptide, a ligand) as bonds
        const style = hasLongSequence ? moorhenInstance.representation.defaultStyle : "CBs";
        await drawDefaultRepresentation(moorhenInstance, newMolecule.uniqueId, style, true);
    }
};

export const loadCoordFiles = async (
    files: File[],
    moorhenInstance: MoorhenInstance,
    backgroundColor: [number, number, number, number],
    defaultBondSmoothness: number | null
): Promise<Promise<moorhen.Molecule>[]> => {
    const loadPromises: Promise<moorhen.Molecule>[] = [];
    for (const file of files) {
        const lowerName = file.name.toLowerCase();
        if (lowerName.endsWith(".pdb") || lowerName.endsWith(".ent") || lowerName.endsWith(".cif") || lowerName.endsWith(".mmcif")) {
            const contents = await file.text();
            loadPromises.push(
                readCoordsString(contents, file.name, moorhenInstance, backgroundColor, defaultBondSmoothness)
            );
        }
    }
    return loadPromises;
};

const loadSession = async (session: string | object, moorhenInstance: MoorhenInstance) => {
    moorhenInstance.commandCentre.history.reset();
    let status = -1;
    if (typeof session === "string") {
        status = await MoorhenTimeCapsule.loadSessionFromJsonString(session as string, moorhenInstance);
    } else {
        status = await MoorhenTimeCapsule.loadSessionFromProtoMessage(session, moorhenInstance);
    }
    if (status === MoorhenTimeCapsule.NEWER_VERSION_STATUS) {
        throw new Error(MoorhenTimeCapsule.NEWER_VERSION_MESSAGE);
    }
    if (status === MoorhenTimeCapsule.MOVIE_PLAYING_STATUS) {
        throw new Error(MoorhenTimeCapsule.MOVIE_PLAYING_MESSAGE);
    }
    if (status === -1) {
        throw new Error("Failed to read backup (deprecated format)");
    }
};

export const handleSessionUpload = async (file: File, moorhenInstance: MoorhenInstance) => {
    const arrayBuffer = await file.arrayBuffer();
    const bytes = new Uint8Array(arrayBuffer);
    const sessionMessage = moorhensession.Session.decode(bytes, undefined, undefined);
    await loadSession(sessionMessage, moorhenInstance);
};

const parseJSONAndGetModelFiles = (json_contents, dispatch) => {
    const fastaContents = json_contents.fastaContents;
    const afModelContents = json_contents.afModelContents;
    const esmModelContents = json_contents.esmModelContents;
    const homologsContents = json_contents.homologsContents;

    const modelFiles: string[] = [];
    if (fastaContents) {
        try {
            const seqs = parseFasta(fastaContents);
            dispatch(setTargetSequence(seqs[0].seq));
        } catch (e) {
            console.log("Failed to extract sequence from input.fasta");
        }
    }
    if (afModelContents) {
        const json = JSON.parse(afModelContents);
        dispatch(setAfJson(json));
        for (const iter of Object.entries(json)) {
            const key: string = iter[0];
            const value: MrParseAFModelJson = iter[1] as MrParseAFModelJson;
            const fullName = value["pdb_file"];
            console.log(fullName);
            if (fullName) {
                const relName = fullName.substring(fullName.lastIndexOf("models/") + "models/".length);
                modelFiles.push(fullName);
            }
        }
    }
    if (esmModelContents) {
        const json = JSON.parse(esmModelContents);
        dispatch(setEsmJson(json));
        for (const iter of Object.entries(json)) {
            const key: string = iter[0];
            const value: any = iter[1];
            //console.log(value)
        }
    }
    if (homologsContents) {
        const json = JSON.parse(homologsContents);
        dispatch(setHomologsJson(json));
        for (const iter of Object.entries(json)) {
            const key: string = iter[0];
            const value: MrParsePDBModelJson = iter[1] as MrParsePDBModelJson;
            const fullName = value["pdb_file"];
            if (fullName) {
                const relName = fullName.substring(fullName.lastIndexOf("homologs/") + "homologs/".length);
                modelFiles.push(fullName);
            }
        }
    }
    return modelFiles;
};

const loadMrParseJson = async (files: File[]) => {
    if (files.length === 0) return;

    let fastaContents = "";
    let afModelContents = "";
    let esmModelContents = "";
    let homologsContents = "";

    for (const file of files) {
        const lowerName = file.name.toLowerCase();
        if (lowerName.endsWith("input.fasta")) {
            fastaContents = await file.text();
        }
        if (lowerName.endsWith("af_models.json")) {
            afModelContents = await file.text();
        }
        if (lowerName.endsWith("esm_models.json")) {
            esmModelContents = await file.text();
        }
        if (lowerName.endsWith("homologs.json")) {
            homologsContents = await file.text();
        }
    }

    return { fastaContents, afModelContents, esmModelContents, homologsContents };
};

const loadCoordinateFilesFromFileList = async (
    files: File[],
    modelFiles: string[],
    moorhenInstance: MoorhenInstance,
    backgroundColor,
    defaultBondSmoothness
) => {
    let newMolecules: moorhen.Molecule[] = [];

    const loadPromises: Promise<moorhen.Molecule>[] = [];
    for (const file of files) {
        for (const modelFile of modelFiles) {
            if (file.webkitRelativePath.includes(modelFile) || (file.webkitRelativePath.length === 0 && modelFile.includes(file.name))) {
                const contents = await file.text();
                loadPromises.push(
                    readCoordsString(contents, file.name, moorhenInstance, backgroundColor, defaultBondSmoothness)
                );
            }
        }
    }

    if (loadPromises.length === 0) return newMolecules;

    newMolecules = await Promise.all(loadPromises);
    if (!newMolecules.every(molecule => molecule.molNo !== -1)) {
        //dispatch(enqueueSnackbar({ message:"Failed to read molecule",  variant: "warning" }))
        console.log("Failed to read molecule");
        newMolecules = newMolecules.filter(molecule => molecule.molNo !== -1);
    }

    return newMolecules;
};

export const loadMrParseFiles = async (
    files: File[],
    moorhenInstance: MoorhenInstance,
    backgroundColor,
    defaultBondSmoothness,
    dispatch,
) => {
    const json_contents = await loadMrParseJson(files);
    const modelFiles: string[] = parseJSONAndGetModelFiles(json_contents, moorhenInstance.store.dispatch);
    const newMolecules: moorhen.Molecule[] = await loadCoordinateFilesFromFileList(
        files,
        modelFiles,
        moorhenInstance,
        backgroundColor,
        defaultBondSmoothness
    );
    await dispatch(addMoleculeList(newMolecules));
    await drawModels(newMolecules, moorhenInstance); 
    newMolecules.at(-1).centreOn("/*/*/*/*", true);

    moorhenInstance.store.dispatch(setMrParseModels(newMolecules));
};

const loadMrParseJsonUrl = async urlBase => {
    let fastaContents = "";
    let afModelContents = "";
    let esmModelContents = "";
    let homologsContents = "";

    let response = await fetch(urlBase + "/input.fasta");
    if (response.ok) {
        fastaContents = await response.text();
    }
    response = await fetch(urlBase + "/af_models.json");
    if (response.ok) {
        afModelContents = await response.text();
    }
    response = await fetch(urlBase + "/esm_models.json");
    if (response.ok) {
        esmModelContents = await response.text();
    }
    response = await fetch(urlBase + "/homologs.json");
    if (response.ok) {
        homologsContents = await response.text();
    }

    return { fastaContents, afModelContents, esmModelContents, homologsContents };
};

const loadCoordinateFilesFromURL = async (
    url: string,
    modelFiles: string[],
    moorhenInstance,
    backgroundColor,
    defaultBondSmoothness
) => {
    let newMolecules: moorhen.Molecule[];

    const loadPromises: Promise<moorhen.Molecule>[] = [];
    for (const modelFile of modelFiles) {
        const response = await fetch(url + "/" + modelFile);
        if (response.ok) {
            const contents = await response.text();
            loadPromises.push(
                readCoordsString(
                    contents,
                    modelFile.split("/").reverse()[0],
                    moorhenInstance,
                    backgroundColor,
                    defaultBondSmoothness
                )
            );
        }
    }

    if (loadPromises.length === 0) return newMolecules;

    newMolecules = await Promise.all(loadPromises);
    if (!newMolecules.every(molecule => molecule.molNo !== -1)) {
        //dispatch(enqueueSnackbar({ message:"Failed to read molecule",  variant: "warning" }))
        newMolecules = newMolecules.filter(molecule => molecule.molNo !== -1);
    }

    return newMolecules;
};

export const loadMrParseUrl = async (
    urlBase,
    moorhenInstance: MoorhenInstance,
    backgroundColor,
    defaultBondSmoothness,
    dispatch,
) => {
    const json_contents = await loadMrParseJsonUrl(urlBase);
    const modelFiles: string[] = parseJSONAndGetModelFiles(json_contents, dispatch);
    const newMolecules: moorhen.Molecule[] = await loadCoordinateFilesFromURL(
        urlBase,
        modelFiles,
        moorhenInstance,
        backgroundColor,
        defaultBondSmoothness
    );

    dispatch(addMoleculeList(newMolecules));
    await drawModels(newMolecules, moorhenInstance);

    newMolecules.at(-1).centreOn("/*/*/*/*", true);

    dispatch(setMrParseModels(newMolecules));
};

const readCifDictionary = async (
    file: File,
    moorhenInstance: MoorhenInstance,
    backgroundColor: [number, number, number, number],
    defaultBondSmoothness: number,
    uniqueId?: string
) => {
    const dictionary = await parseCifDict(file);
    if (dictionary.length === 0) {
        return null;
    }
    const newMonomers: MoorhenMolecule[] = [];
    for (const dict of dictionary) {
        const newMonomer = new MoorhenMolecule(moorhenInstance);
        // Only for a file of one monomer, and before addDict, which records the dictionary against it
        if (uniqueId && dictionary.length === 1) {
            newMonomer.uniqueId = uniqueId;
        }
        await readDictionary(moorhenInstance, dict.dict_contents, null, file.name);
        // dictionaryFilesContent.push(content);
        // const compIdsVector = window.gemmiModule.parse_ligand_dict_info(content);

        const origin = moorhenInstance.store.getState().sceneSettings.origin;
        let molNo = -1;
        try {
            molNo = await moorhenInstance.workerCommand.get_monomer_and_position_at(dict.comp_id, -999999, -origin[0], -origin[1], -origin[2]);
        } catch (err) {
            if (!(err instanceof CootCommandError)) throw err;
        }
        // Coot answers -1 when it could not make the monomer - a CIF that is not really a
        // dictionary, or one with no coordinates to place - and a molecule built on -1 has no
        // atoms to fetch: drawing it failed with a gemmi binding error when its coordinates came
        // back as nothing.
        if (molNo !== -1) {
            newMonomer.molNo = molNo;
            newMonomer.name = moleculeNameFromFileName(file.name);
            newMonomer.setBackgroundColour(backgroundColor);
            newMonomer.defaultBondOptions.smoothness = defaultBondSmoothness;
            newMonomer.coordsFormat = "mmcif";
            await newMonomer.addDict(dict.dict_contents);
            newMonomers.push(newMonomer);
            // Only molecules containing this residue type draw differently with the new dictionary.
            await Promise.all(
                moorhenInstance
                    .getMoleculeList()
                    .filter(molecule => molecule.ligands?.some(ligand => ligand.resName === dict.comp_id))
                    .flatMap(molecule => molecule.representations.filter(representation => representation.style === "CBs"))
                    .map(representation => representation.redraw())
            );
        }
    }
    // None made is a failure, as no dictionary is: the caller tells the user only on null.
    return newMonomers.length > 0 ? newMonomers : null;
};

/**
 * Load a map to moorhen from a map file data blob
 * @param {File} source - The map file
 * @param {boolean} [isDiffMap=false] - Indicates whether the new map is a difference map
 * @param {boolean} [decompress=false] - Indicates whether the new map should be decompressed before being passed to libcoot api
 * @returns {Promise<moorhen.Map>} This moorhenMap instance
 */
const loadMapFile = async (
    source: File,
    isDiffMap: boolean = false,
    decompress: boolean = false,
    moorhenInstance: MoorhenInstance,
    store: MoorhenReduxStoreType
): Promise<moorhen.Map> => {
    const arrayBuffer = await source.arrayBuffer();
    let mapData: ArrayBuffer | Uint8Array;
    let mapName: string;
    if (decompress) {
        mapData = pako.inflate(arrayBuffer);
        mapName = source.name.replace(".gz", "");
    } else {
        mapData = new Uint8Array(arrayBuffer);
        mapName = source.name;
    }

    try {
        const molNo = await moorhenInstance.workerCommand.read_ccp4_map(mapData, mapName, isDiffMap);
        if (molNo === -1) {
            console.warn("Returned map has molNo -1");
            return Promise.reject("Returned map has molNo -1");
        }
        const isDifference = isDiffMap;
    } catch (err) {
        console.warn(err);
        return Promise.reject(err);
    }
    // const newMap = new MoorhenMap(

    // );
    return;
};

/**
 * A ligand-only molecule with several models (docking poses: a Vina PDBQT, conformers...) as one
 * ligand-only molecule per model, in model order, so that each pose is a ligand of its own in the
 * ligand list (to show, compare, take contacts of, merge). Any other molecule is returned as is: the
 * models of a protein (NMR, ensembles) belong together.
 * @returns The molecules to add: the poses, the original having been deleted; or the molecule itself.
 */
const splitLigandPoses = async (molecule: MoorhenMolecule, moorhenInstance: MoorhenInstance): Promise<MoorhenMolecule[]> => {
    if (!molecule.isLigandOnly() || molecule.numberOfModels < 2) return [molecule];
    // The dictionaries read for the file (its missing monomers), shared by the poses: read once for
    // every molecule, as batch loading does, rather than once more for each pose
    const dictionaries = Object.values(molecule.ligandDicts ?? {});
    const poses = (await molecule.splitMultiModels(false, false)) as MoorhenMolecule[] | undefined;
    if (!poses?.length) return [molecule];
    for (const dictionary of dictionaries) {
        await readDictionary(moorhenInstance, dictionary, null, molecule.name);
    }
    // Cached on each pose all the same: what sessions and exports save with a molecule
    poses.forEach(pose => dictionaries.forEach(dictionary => pose.cacheLigandDict(dictionary)));
    await molecule.delete();
    // Never in the molecule list, but its dictionary entries were recorded for it: removed with it
    moorhenInstance.store.dispatch(removeMolecule(molecule));
    // Their ligands read, so that they are listed as ligand-only molecules from the start
    await Promise.all(poses.map(pose => pose.updateAtoms()));
    return poses;
};

/** The metadata key of a pose's AutoDock Vina score (kcal/mol, lower is better) */
export const VINA_SCORE_KEY = "Vina score";

/**
 * The Vina score of each model of a PDBQT, in model order: the first value of its
 * `REMARK VINA RESULT:` line (the next two are RMSDs from the best pose). A file without MODEL
 * records is one model. undefined for a model without the remark.
 */
export const vinaScores = (pdbqtString: string): (string | undefined)[] => {
    const scores: (string | undefined)[] = [];
    let current = -1;
    for (const line of pdbqtString.split("\n")) {
        if (line.startsWith("MODEL")) {
            scores.push(undefined);
            current = scores.length - 1;
            continue;
        }
        const match = /^REMARK VINA RESULT:\s+(-?\d+(?:\.\d+)?)/.exec(line);
        if (!match) continue;
        if (current === -1) {
            scores.push(undefined);
            current = 0;
        }
        scores[current] ??= match[1];
    }
    return scores;
};

const pdbqtToPdb = (pdbqtString: string) => {
    const lines = pdbqtString.split("\n");
    const pdbLines = lines.map(line => !line.startsWith("TER") ? line.slice(0, 66) : "").join("\n");
    return pdbLines;
};


/**
 * Read a glTF or glb file and add it to the scene as a single 3D object.
 *
 * A mesh rather than a molecule: nothing is known about its chemistry, so it is not a
 * MoorhenMolecule and does not appear in the molecule list. It becomes one ThreeDObject, which
 * makes it one thing to select, centre on, recolour and delete - the same treatment a cavity
 * gets, and the reason the whole file is merged into one mesh on the way out of Coot.
 *
 * @param file - The .gltf or .glb file to read.
 * @param moorhenInstance - The instance to add the mesh to.
 * @param alsoSelected - The other files chosen at the same time, from which the buffers and
 *     images a .gltf refers to are taken. A self-contained .glb needs none of them.
 * @returns The uniqueId of the new object.
 */
export const loadGltfFile = async (
    file: File,
    moorhenInstance: MoorhenInstance,
    alsoSelected: File[] = []
): Promise<string> => {
    const arrayBuffer = await file.arrayBuffer();

    // A .gltf names its buffers and images as separate files, and they have to be in the
    // worker's filesystem under those names before tinygltf looks for them. They can only come
    // from the same selection, so they are gathered here and sent across with the file itself.
    const sidecars: { name: string; data: Uint8Array }[] = [];
    const missing: string[] = [];
    for (const uri of gltfExternalUris(arrayBuffer)) {
        // Matched on the full URI first, so that a selection made by choosing a folder - where a
        // File's name is the leaf but the layout is known - still resolves "textures/wood.png";
        // then on the leaf alone, which is what a flat multi-file pick gives.
        const leaf = uri.split("/").pop();
        const match = isRemoteUri(uri)
            ? undefined
            : alsoSelected.find(other => other.name === uri) ??
              alsoSelected.find(other => other.name === leaf);
        if (!match) {
            missing.push(uri);
            continue;
        }
        sidecars.push({ name: uri, data: new Uint8Array(await match.arrayBuffer()) });
    }
    if (missing.length > 0) {
        // Named, because "could not load" would leave someone staring at a file that is perfectly
        // fine. Nothing is fetched for them: a viewer that quietly went to the network for a file
        // dragged in from a desktop would be doing something nobody asked for.
        return Promise.reject(
            `${file.name} needs ${missing.join(", ")}, which ${missing.length === 1 ? "was" : "were"}` +
            ` not opened with it - select the glTF and its other files together`
        );
    }

    // What actually goes to the worker. Unchanged for an ordinary file; for a compressed one,
    // the rewritten document and the buffers it invented.
    // Annotated, because the rewritten document comes from a TextEncoder and so is a
    // Uint8Array over an ArrayBufferLike rather than over the ArrayBuffer this starts as.
    let payload: Uint8Array<ArrayBufferLike> = new Uint8Array(arrayBuffer);
    let payloadName = file.name;
    let payloadSidecars = sidecars;

    // Decompressed here rather than refused. It has to happen on this side: tinygltf's
    // post-parse pass rejects an index accessor with no bufferView - exactly what Draco
    // geometry has - so the file never parses and nothing in the importer gets a look at it.
    //
    // Asked before the decoder is fetched, so the 190 KB of WebAssembly is only downloaded for
    // the files that need it. After this, `gltfUnsupportedFeature` below sees a plain document.
    if (gltfIsDracoCompressed(arrayBuffer)) {
        try {
            const decode = await createDracoDecode(moorhenInstance.paths.urlPrefix);
            const rebuilt = decompressDracoGltf(
                arrayBuffer,
                new Map(sidecars.map(sidecar => [sidecar.name, sidecar.data])),
                decode
            );
            if (rebuilt) {
                payload = rebuilt.gltf;
                // Always .gltf now, whatever it arrived as: the rewrite emits JSON with its
                // buffers as files rather than a binary chunk, and the worker picks its parser
                // by extension.
                payloadName = `${file.name.replace(/\.(gltf|glb)$/i, "")}.gltf`;
                // The originals are still referenced - images, and any buffer that was already
                // a file - so they go too, alongside the ones the rewrite created.
                payloadSidecars = [...sidecars, ...rebuilt.sidecars];
            }
        } catch (e) {
            // The reason is worth passing on verbatim: it names the attribute that was missing,
            // the file that was not supplied, or that the decoder itself could not be fetched.
            const reason = (e instanceof Error ? e.message : String(e ?? "")).trim();
            return Promise.reject(
                reason ? `${file.name}: ${reason}`
                       : `${file.name}: the compressed geometry could not be decoded`
            );
        }
    }

    // Whatever is left that cannot be read - meshopt, sparse accessors - named rather than left
    // to arrive as a puzzling parse failure.
    const unsupported = gltfUnsupportedFeature(
        payload.buffer.slice(payload.byteOffset, payload.byteOffset + payload.byteLength) as ArrayBuffer
    );
    if (unsupported) {
        return Promise.reject(`${file.name}: ${unsupported}`);
    }

    // Each material's image, decoded here rather than in the worker: the browser decodes a PNG in
    // a line, and handing sixteen megabytes of pixels across the worker boundary per texture to
    // avoid that would be a poor trade. A material with no image, or one we could not decode,
    // simply gets no entry and its geometry draws in its base colour.
    const materials = await gltfMaterials(
        payload.buffer.slice(payload.byteOffset, payload.byteOffset + payload.byteLength) as ArrayBuffer,
        new Map(payloadSidecars.map(sidecar => [sidecar.name, sidecar.data]))
    );

    let mesh: GltfGroupsJS;
    try {
        mesh = await moorhenInstance.workerCommand.load_gltf_groups(payload, payloadName, payloadSidecars);
    } catch (err) {
        if (!(err instanceof CootCommandError)) throw err;
        return Promise.reject(err.consoleMessage);
    }

    /**
     * How a failure is worded, wherever it is noticed.
     *
     * The reason travels in the mesh's name, because status and name are the only two channels a
     * simple_mesh_t has. Every rejection below goes through here so that the reason cannot be
     * dropped by whichever check happens to fire first - which is exactly what went wrong once:
     * the status check was right, the worker was not forwarding `status` at all, and so a named
     * reason fell through to a generic "contained no triangles".
     */
    const refusal = (fallback: string): string => {
        const reason = mesh?.name?.replace(/^glTF import failed:\s*/, "").trim();
        return reason ? `${file.name}: ${reason}` : fallback;
    };

    // status 0 is Coot saying it could not build the mesh, which is a different thing from a
    // file that legitimately contained no triangles - and both are failures to report here.
    if (!mesh || mesh.status === 0) {
        return Promise.reject(refusal(`No mesh could be read from ${file.name}`));
    }

    // The buffers arrive as typed arrays; the object type wants plain number arrays, and
    // Array.from on an untyped buffer gives unknown[] without the annotation.
    const asNumbers = (data: ArrayLike<number> | undefined): number[] => Array.from(data ?? []);

    // One part per material, each with the texture that material named. One object still: the
    // whole file is one thing to select, centre on and delete, which is why these are parts
    // rather than objects of their own.
    const parts = (mesh.groups ?? [])
        .filter(group => group.vertices.length > 0 && group.indices.length >= 3)
        .map(group => {
            const material = materials.get(group.material);
            const vertexCount = group.vertices.length / 3;
            return {
                vertices: asNumbers(group.vertices),
                indices: asNumbers(group.indices),
                normals: asNumbers(group.normals),
                colours: asNumbers(group.colours),
                // Both or neither: coordinates with no texture leave the attribute enabled for
                // nothing, and a texture with no coordinates would paint the part one flat colour.
                // Any of the material's textures needs them - a normal map as much as an image.
                ...(material && group.texCoords.length === vertexCount * 2
                    ? {
                        texCoords: asNumbers(group.texCoords),
                        ...(material.baseColour ? { texture: material.baseColour } : {}),
                        ...(material.maps ? { maps: material.maps } : {}),
                    }
                    : {}),
            };
        });

    if (parts.length === 0) {
        return Promise.reject(refusal(`${file.name} contained no triangles`));
    }

    const uniqueId = moorhenInstance.object.create({
        type: "mesh",
        // Not read when parts are given, but the type asks for them.
        vertices: [],
        indices: [],
        parts,
        // The file's own name, so a scene with several imports can be told apart, and a tag
        // saying where it came from, so every imported mesh can be found or cleared together.
        tags: { source: "gltf", file: file.name },
    });

    // Look at it, rather than leaving it wherever the camera happened to be. An imported mesh
    // carries the coordinates its author gave it, which for a file from another program is
    // usually nowhere near the current view - so without this a successful import looks like
    // nothing happening.
    //
    // The centroid, not the origin: centreOfObject averages the vertices for a mesh, because
    // an imported file's placement point is rarely in the middle of its geometry.
    const created = moorhenInstance.object.get(uniqueId);
    if (created) {
        const [x, y, z] = centreOfObject(created);
        // Unnegated: centerOnCoordinate takes the point to look at and negates it itself.
        moorhenInstance.centerOnCoordinate(x, y, z);
    }

    return uniqueId;
};

/**
 * The first `length` bytes of a gzipped file, decompressed. The file is read and inflated a few kB at a
 * time, stopping once there are enough, so a large gzipped map is not read or decompressed whole just to
 * see what it is. Null if the data are not valid gzip.
 */
const gunzipHead = async (file: File, length: number): Promise<Uint8Array | null> => {
    const head = new Uint8Array(length);
    let filled = 0;
    // An output chunk of `length`: the first chunk handed over is then all that is needed
    const inflator = new pako.Inflate({ chunkSize: length });
    inflator.onData = (chunk: Uint8Array) => {
        const count = Math.min(chunk.length, length - filled);
        head.set(chunk.subarray(0, count), filled);
        filled += count;
    };
    const step = 4096;
    try {
        for (let offset = 0; offset < file.size && filled < length && !inflator.ended; offset += step) {
            const input = new Uint8Array(await file.slice(offset, offset + step).arrayBuffer());
            // The last piece finishes the stream, so a file that inflates to less than `length` still hands it over
            inflator.push(input, offset + step >= file.size);
            if (inflator.err) return null;
        }
    } catch {
        return null;
    }
    return head.subarray(0, filled);
};

/**
 * What a file is, from its first bytes: an MTZ ("MTZ " at the start), a CCP4/MRC map ("MAP " at byte
 * 208, gzipped or not), or text, read as coordinates. Null for anything else.
 */
export const fileKindFromContents = async (file: File): Promise<"structure" | "map" | "mtz" | null> => {
    let head: Uint8Array = new Uint8Array(await file.slice(0, 1024).arrayBuffer());
    const isGzip = head.length > 2 && head[0] === 0x1f && head[1] === 0x8b;
    if (isGzip) {
        head = await gunzipHead(file, 1024);
        if (head === null) return null;
    }
    const tagAt = (offset: number) => String.fromCharCode(...head.subarray(offset, offset + 4));
    if (tagAt(208) === "MAP ") return "map";
    // Only maps are read gzipped
    if (isGzip) return null;
    if (tagAt(0) === "MTZ ") return "mtz";
    if (head.length > 0 && !head.includes(0)) return "structure";
    return null;
};

/**
 * Open files of any kind Moorhen reads, deciding from each file name what it is, or from its
 * contents if the name has no extension or the file has options (see {@link fileKindFromContents}).
 * @param fileOptions - For some of the files, what they are and what to call them, which then
 * wins over what the file name says (see {@link LoadFileOptions}).
 */
export const autoOpenFiles = async (
    files: File[],
    moorhenInstance: MoorhenInstance,
    backgroundColor: [number, number, number, number],
    defaultBondSmoothness: number,
    fileOptions?: Map<File, LoadFileSettings>
) => {
    const areThereMolecules = moorhenInstance.getMoleculeList().length > 0
    const store = moorhenInstance.store;
    const dispatch = moorhenInstance.dispatch;
    const monomerLibraryPath = moorhenInstance.paths.monomerLibraryPath;

    const molecules = store.getState().molecules.moleculeList;
    const maps = store.getState().maps;

    const state = store.getState();

    let isMrParse = false;
    let isRelionLocresFolder = false;
    const fileNames = files.map(file => file.name.toLowerCase());

    // Check for MrParse directory
    if (fileNames.some(name => name.endsWith("input.fasta"))) {
        isMrParse = true;
    }
    // Check for RELION local resolution maps
    else if (fileNames.some(name => name.endsWith("_locres.mrc")) && fileNames.some(name => name.endsWith("_locres_filtered.mrc"))) {
        isRelionLocresFolder = true;
    }

    if (isMrParse) {
        console.log("I think this is an MrParse directory....");
        dispatch(showModal({ key: modalKeys.MRPARSE }));
        loadMrParseFiles(
            files,
            moorhenInstance,
            backgroundColor,
            defaultBondSmoothness,
            dispatch,
            
        );
        return;
    }

    const moleculesCreated: MoorhenMolecule[] = [];
    const mapsCreated: MoorhenMap[] = [];
    const returnValues: { type: "molecule" | "map"; uniqueID: string; molNo: number; fileName: string }[] = [];

    // Names that belong to a glTF in this selection. Collected only so that the fall-through at
    // the end of the loop does not report a buffer or a texture as a file Moorhen did not
    // recognise - loadGltfFile picks them up itself, from the same array.
    const gltfSidecarNames = new Set<string>();
    for (const file of files) {
        if (!/\.(gltf|glb)$/i.test(file.name)) continue;
        try {
            for (const uri of gltfExternalUris(await file.arrayBuffer())) {
                gltfSidecarNames.add(uri);
                const leaf = uri.split("/").pop();
                if (leaf) gltfSidecarNames.add(leaf);
            }
        } catch (e) {
            // Unreadable, or not glTF at all. The load itself will say so properly.
            console.warn(e);
        }
    }

    for (const file of files) {
        // Extensions compared in lower case, so TEST.PDB or MAP.MRC load like test.pdb and map.mrc
        const lowerName = file.name.toLowerCase();
        const options = fileOptions?.get(file);
        const isStructureName =
            lowerName.endsWith(".pdb") || lowerName.endsWith(".pdbqt") || lowerName.endsWith(".ent") || lowerName.endsWith(".cif") || lowerName.endsWith(".mmcif");
        const isMapName =
            lowerName.endsWith(".mrc") || lowerName.endsWith(".map") || lowerName.endsWith(".ccp4") || lowerName.endsWith(".mrc.gz") || lowerName.endsWith(".map.gz");
        const kindFromName = isStructureName ? "structure" : isMapName ? "map" : lowerName.endsWith(".mtz") ? "mtz" : null;
        const isOtherKnownName =
            lowerName.endsWith(".pb") ||
            lowerName.endsWith(MOVIE_EXTENSION) ||
            /\.(gltf|glb|json|nef|nef\.gz)$/.test(lowerName) ||
            isCubeFileName(file.name) ||
            gltfSidecarNames.has(file.name);
        // From the contents when the name does not say, but only for a file with no extension or one
        // given with options: any other unknown file (a log in a dropped folder) is left alone
        const hasExtension = /\.[^./]+$/.test(lowerName);
        const kind =
            kindFromName ?? (!isOtherKnownName && (!hasExtension || fileOptions?.has(file)) ? await fileKindFromContents(file) : null);

        const uniqueId = options?.uniqueId;
        // Hidden: loaded and drawn, then hidden as the eye button of its card does, and not centred on
        const hidden = options?.visible === false;
        if (uniqueId && (moorhenInstance.getMolecule(uniqueId) || moorhenInstance.getMap(uniqueId))) {
            dispatch(enqueueSnackbar({ message: `Unique ID ${uniqueId} already in use, ${file.name} not loaded`, variant: "warning" }));
            continue;
        }
        if (options?.maps && kind !== "mtz") {
            const message = `${file.name} is not an MTZ file: the maps requested for it are ignored`;
            console.warn(message);
            dispatch(enqueueSnackbar({ message, variant: "warning" }));
        }
        /** For a file that made several objects: they have new unique IDs, not the one asked for */
        const warnUniqueIdNotUsed = (count: number, hint = "") => {
            if (!uniqueId) return;
            const message = `${file.name} made ${count} objects, given new unique IDs instead of ${uniqueId}${hint}`;
            console.warn(message);
            dispatch(enqueueSnackbar({ message, variant: "warning" }));
        };

        //Structures
        if (kind === "structure") {
            let content = await file.text();
            // Docking scores, read before the remarks go with the conversion to PDB
            const scores = lowerName.endsWith(".pdbqt") ? vinaScores(content) : [];
            if (lowerName.endsWith(".pdbqt")) {
                // keep only the first 66 characters of each line to make a kinda pdb
                content = pdbqtToPdb(content);
            }
            const newMolecule = await readCoordsString(
                content,
                file.name,
                moorhenInstance,
                backgroundColor,
                defaultBondSmoothness,
                uniqueId
            );
            if (options?.name) {
                newMolecule.name = options.name;
            }

            if (newMolecule.molNo === -1) {
                console.log("Failed to read molecule from file " + file.name + " trying to read as cif dictionary...");
                const newMonomer = await readCifDictionary(
                    file,
                    moorhenInstance,
                    backgroundColor,
                    defaultBondSmoothness,
                    uniqueId
                );
                if (newMonomer === null) {
                    console.log(`Failed to read molecule ${file.name} as a cif dictionary, skipping...`);
                    dispatch(
                        enqueueSnackbar({
                            message: `Failed to read molecule ${file.name} as a structure or cif dictionary`,
                            variant: "warning",
                        })
                    );
                    continue;
                }
                if (newMonomer.length === 1) {
                    if (options?.name) newMonomer[0].name = options.name;
                } else {
                    warnUniqueIdNotUsed(newMonomer.length);
                }
                // Drawn with their default colour rules, fetched by the representation
                await Promise.all(newMonomer.map(monomer => drawLigandBonds(monomer)));
                dispatch(addMoleculeList(newMonomer));
                if (hidden) {
                    setMoleculeListVisible(newMonomer, false);
                } else {
                    moleculesCreated.push(...newMonomer);
                }
                // Reported like any other loaded molecule (ligandFromSmiles and loadCifString return this too)
                returnValues.push(
                    ...newMonomer.map(monomer => ({
                        type: "molecule" as const,
                        uniqueID: monomer.uniqueId,
                        molNo: monomer.molNo,
                        fileName: file.name,
                    }))
                );
            } else if (newMolecule.atomCount === 0) {
                console.log(`Molecule ${file.name} has no atoms, skipping...`);
                dispatch(enqueueSnackbar({ message: `Failed to read molecule ${file.name}, no atoms found`, variant: "warning" }));
                continue;
            } else {
                console.log(`Successfully read molecule ${file.name} molno ${newMolecule.molNo}`);
                const loaded = await splitLigandPoses(newMolecule, moorhenInstance);
                if (loaded.length > 1) {
                    warnUniqueIdNotUsed(loaded.length);
                }
                // One score per pose (the poses are in model order); none if they do not match up
                if (scores.length === loaded.length) {
                    loaded.forEach((molecule, index) => {
                        if (scores[index] !== undefined) molecule.metadata[VINA_SCORE_KEY] = scores[index];
                    });
                }
                dispatch(addMoleculeList(loaded));
                await drawModels(loaded, moorhenInstance);
                if (hidden) {
                    setMoleculeListVisible(loaded, false);
                } else {
                    moleculesCreated.push(...loaded);
                }
                returnValues.push(
                    ...loaded.map(molecule => ({
                        type: "molecule" as const,
                        uniqueID: molecule.uniqueId,
                        molNo: molecule.molNo,
                        fileName: file.name,
                    }))
                );
            }
        } else if (kind === "map") {
            try {
                const isDiff = options?.isDifference ?? /fofc|diff|delfwt|mfo-?dfc/i.test(file.name);
                const isLocres = lowerName.includes("_locres.mrc");
                let newMap: MoorhenMap = null;
                try {
                    newMap = await MoorhenMap.loadToCootFromMapFile(file, moorhenInstance, isDiff, lowerName.endsWith(".gz"), options?.name, uniqueId);
                } catch (err) {
                    console.warn(err);
                    throw new Error("Cannot read the fetched map...");
                }
                if (newMap.molNo === -1) {
                    throw new Error("Cannot read the map file!");
                }

                // A local-resolution map is hidden unless asked for
                newMap.showOnLoad = options?.visible ?? !isLocres;
                if (molecules.length === 0 && newMap.showOnLoad) {
                    await newMap.centreOnMap();
                }
                dispatch(addMap(newMap));
                // Difference maps are never made active by default
                if (!isLocres && !newMap.isDifference) {
                    dispatch(setActiveMap(newMap));
                }
                mapsCreated.push(newMap);
                returnValues.push({ type: "map", uniqueID: newMap.uniqueId, molNo: newMap.molNo, fileName: file.name });
            } catch (err) {
                console.warn(err);
                dispatch(enqueueSnackbar({ message: `Failed to read map ${file.name}`, variant: "warning" }));
            } finally {
                globalThis.document?.body.click();
            }
        } else if (kind === "mtz" && options?.maps) {
            // The maps asked for. A file that cannot give them (missing columns, a unique ID in use)
            // loads nothing, said in a message, and the other files go on loading
            try {
                returnValues.push(...(await loadMtzMaps(moorhenInstance, file, options.maps)));
            } catch (err) {
                console.warn(err);
            }
        } else if (kind === "mtz") {
            const mtzMaps = await loadMtzMaps(moorhenInstance, file, undefined, !hidden);
            warnUniqueIdNotUsed(mtzMaps.length, ": give each map its own with `maps`");
            returnValues.push(...mtzMaps);
        } else if (lowerName.endsWith(".pb")) {
            //Session file
            try {
                await handleSessionUpload(file, moorhenInstance);
            } catch (e) {
                const message =
                    e instanceof Error && e.message === MoorhenTimeCapsule.NEWER_VERSION_MESSAGE
                        ? e.message
                        : `Failed to load session ${file.name}`;
                dispatch(enqueueSnackbar({ message, variant: "warning" }));
            }
            break; //We only load the first session.
        } else if (lowerName.endsWith(MOVIE_EXTENSION)) {
            // A movie file, which is a movie description plus the session it was made against.
            // Handled like a session and for the same reason: it rebuilds the whole scene, so
            // there is nothing sensible to do with a second one, or with anything opened after it.
            const opened = await openMovieFile(file, moorhenInstance);
            dispatch(enqueueSnackbar({
                message: opened.message,
                variant: opened.ok ? "info" : "warning",
            }));
            break;
        } else if (lowerName.endsWith(".gltf") || lowerName.endsWith(".glb")) {
            try {
                // The whole selection, not just this file: a .gltf takes its buffers and images
                // from whatever was opened alongside it.
                await loadGltfFile(file, moorhenInstance, files);
            } catch (e) {
                // Shown rather than only logged. The rejection names the unsupported feature, and
                // a console message is not where someone who has just dragged a file in is
                // looking. A rejection with no message still gets the generic wording.
                const reason = (e instanceof Error ? e.message : String(e ?? "")).trim();
                dispatch(enqueueSnackbar({
                    message: reason || `Failed to load mesh ${file.name}`,
                    variant: "warning"
                }));
                console.warn(e);
            }
            } 
            else if (lowerName.endsWith(".moorhen-transform")) {
                try {
                    const fileContents = await file.text();
                    const json = JSON.parse(fileContents);

                    dispatch(showModal({
                        key: "load-conformational-change",
                        modalProps: {
                            transformationJson: JSON.stringify(json),
                        },
                    }));
                } catch (e) {
                    dispatch(enqueueSnackbar({
                        message: `Failed to load conformational transformation ${file.name}`,
                        variant: "warning",
                    }));
                }
            
        } else if (lowerName.endsWith(".json")) {
            try {
                const fileContents = await file.text();
                const json = JSON.parse(fileContents);
                dispatch(setValidationJson(json));
                dispatch(showModal({ key: modalKeys.JSON_VALIDATION }));
            } catch (e) {
                dispatch(enqueueSnackbar({ message: `Failed to load json validation ${file.name}`, variant: "warning" }));
            }
        } else if (lowerName.endsWith(".nef") || lowerName.endsWith(".nef.gz")) {
            const molecules = store.getState().molecules.moleculeList;

            await processNEFFileAutoLoader(file, molecules, dispatch);
        } else if (isCubeFileName(file.name)) {
            // A Gaussian Cube. Parsed here and converted to a map per field, so a file of several
            // orbitals opens as several maps - one card each, named for the orbital.
            try {
                const cubeMaps = await loadCubeFile(file, moorhenInstance);
                if (cubeMaps.length === 1) {
                    if (options?.name) cubeMaps[0].name = options.name;
                    if (uniqueId) cubeMaps[0].uniqueId = uniqueId;
                } else {
                    warnUniqueIdNotUsed(cubeMaps.length);
                }
                for (const newMap of cubeMaps) {
                    if (newMap.molNo === -1) {
                        throw new Error("Cannot read the cube file!");
                    }
                    newMap.showOnLoad = !hidden;
                    dispatch(addMap(newMap));
                    mapsCreated.push(newMap);
                    returnValues.push({
                        type: "map", uniqueID: newMap.uniqueId, molNo: newMap.molNo,
                        fileName: file.name,
                    });
                }
                // Centred on only when there is nothing else to look at, and only on the first -
                // the fields of one cube share a grid, so they would all centre on the same place.
                if (molecules.length === 0 && cubeMaps.length > 0 && !hidden) {
                    await cubeMaps[0].centreOnMap();
                }
                // Deliberately no setActiveMap: an orbital is not something to refine against, and
                // making one active would take the active map away from a real map already open.
            } catch (err) {
                console.warn(err);
                dispatch(enqueueSnackbar({
                    message: err instanceof CubeFormatError
                        ? `${file.name}: ${err.message}`
                        : `Failed to load cube file ${file.name}`,
                    variant: "warning",
                }));
            } finally {
                document.body.click();
            }
        } else if (gltfSidecarNames.has(file.name)) {
            // A buffer or an image belonging to a glTF opened alongside it. Already loaded with
            // it, so saying "unknown file type" here would be both wrong and alarming.
            console.log(`${file.name} loaded as part of a glTF in the same selection`);
        } else {
            console.log("File unknown file type, skipping... " + file.name);
        }
    }
    if (moleculesCreated.length > 0) {
        moleculesCreated.at(-1).centreOn("/*/*/*/*", true);
        if (!areThereMolecules) {
            dispatch(setShownBottomPanel("sequences-viewer"));
        }
        const oldOption = store.getState().bottomPanels.seqviewerOption
        dispatch(setSeqViewerOption({...oldOption,  selectedMolecule: moleculesCreated.at(-1).uniqueId }));
        
    }
    if (isRelionLocresFolder) {
        // Set up there: the density coloured by the local resolution (MoorhenColourMapByOtherMapModal)
        dispatch(showModal({ key: "colour-map-by-map", openDocked: "right", modalProps: { localResolutionFolder: true } }));
    }
    return returnValues;
};
