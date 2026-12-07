import { Store } from "@reduxjs/toolkit";
import { gpuMapContourSetting, notifyMapDataChanged } from "../WebGPUComponents/mapContour/setting";
import { correctExportedGltf } from "./gltfWinding";
import pako from "pako";
import { appendOtherData, buildBuffers } from "../WebGLgComponents/buildBuffers";
import { setDisplayBuffers, setMapSlice, setOrigin, setRequestDrawScene, setZoom } from "../store";
import type { MapStyle } from "../store/mapContourSettingsSlice";
import type { MapUnitCellGrid } from "../WebGPUComponents/mapContour/mapContourBox";
import { makeMapGridSampler, type MapGridSampler } from "./mapSlice/mapGridSampler";
import { DEFAULT_SLICE_CONTOUR_SPACING, SLICE_NODAL_MIN_FRACTION, contourMapSlice, newMapSlice, sliceHalfSize, sliceLevels, sliceLinearLevels, sliceLinesObject, sliceRange } from "./mapSlice/mapSlice";
import { libcootApi } from "../types/libcoot";
import { moorhen } from "../types/moorhen";
import { MoorhenMtzWrapper } from "./MoorhenMtzWrapper";
import { guid, hsvToRgb, rgbToHsv } from "./utils";
import { MRCHeaderJson, MTZHeaderJson, readMRCHeader, readMTZHeader } from "./mapHeaders";
import { spaceGroupList } from "@/utils/spaceGroupList"
import { CommandCentre } from "@/InstanceManager/CommandCentre";
import { MoorhenInstance } from "@/InstanceManager";

const _DEFAULT_CONTOUR_LEVEL = 0.8;
const _DEFAULT_RADIUS = 13;
const _DEFAULT_STYLE = "lines";
const _DEFAULT_ALPHA = 1.0;
const _DEFAULT_MAP_COLOUR = { r: 0.30000001192092896, g: 0.30000001192092896, b: 0.699999988079071 };
const _DEFAULT_POSITIVE_MAP_COLOUR = { r: 0.4000000059604645, g: 0.800000011920929, b: 0.4000000059604645 };
const _DEFAULT_NEGATIVE_MAP_COLOUR = { r: 0.800000011920929, g: 0.4000000059604645, b: 0.4000000059604645 };

/**
 * Represents a map
 * @property {string} name - The name assigned to this map instance
 * @property {number} molNo - The imol assigned to this map instance
 * @property {string} style - Indicates whether the rendered map is drawn as lines, lit lines or a solid surphace
 * @property {boolean} isDifference - Indicates whether this is a difference map instance
 * @property {boolean} hasReflectionData - Indicates whether this map instance has been associated with observed reflection data
 * @property {React.RefObject<moorhen.CommandCentre>} commandCentre - A react reference to the command centre instance
 * @constructor
 * @param {React.RefObject<moorhen.CommandCentre>} commandCentre - A react reference to the command centre instance
 * @param {Store} [store=undefined] - A Redux store. By default Moorhen Redux store will be used
 * @example
 * import { MoorhenMap } from "moorhen";
 *import { MoorhenInstance } from '.';

 * // Create a new map
 * const map = new MoorhenMap(commandCentre, glRef);
 *
 * // Load file from a URL
 * const selectedColumns = { F: "FWT", PHI: "PHWT", Fobs: "FP", SigFobs: "SIGFP",
                            FreeR: "FREE", isDifference: false, useWeight: false,
                            calcStructFact: true }
 * map.loadToCootFromMtzURL("/uri/to/file.mtz", "map-1", selectedColumns);
 *
 * // Draw map and set view on map centre
 * map.drawMapContour();
 * map.centreOnMap();
 *
 * // Delete map
 * map.delete();
*/

// CCP4 numbers non-standard settings as base + 1000*n (e.g. 3018 = P 2 21 21), which spaceGroupList
// doesn't cover; fall back to the base group so these aren't mistaken for P1 (and hence EM).
const spaceGroupNameFromNumber = (spNum: number): string | undefined =>
    spaceGroupList[`${spNum}`] ?? (spNum > 1000 ? spaceGroupList[`${spNum % 1000}`] : undefined);

export type BasicMapHeaderInfo = {}

export type mapHeaderInfo = {
    spacegroup: string;
    cell: libcootApi.mapCellJS;
    resolution: number;
};

export class MoorhenMap {
    type: "map";
    name: string;
    fileHeader: MRCHeaderJson | MTZHeaderJson | BasicMapHeaderInfo;
    headerInfo: mapHeaderInfo;
    isEM: boolean;
    molNo: number;
    store: Store;
    commandCentre: CommandCentre | null;
    isOriginLocked: boolean;
    drawOrigin: [number, number, number];
    mapCentre: [number, number, number];
    suggestedContourLevel: number;
    suggestedRadius: number;
    levelRange: [number, number];
    webMGContour: boolean;
    showOnLoad: boolean;
    displayObjects: any;
    cellCentre: [number, number, number];
    isDifference: boolean;
    /**
     * True when this map was made from a Gaussian Cube rather than read from a map file.
     *
     * Kept as a flag of its own rather than as a third `dataOrigin`: the data really did arrive
     * through the map-file path and `getSimpleHeaderInfo` only knows the two origins, so inventing
     * a third would leave `headerInfo` null and take the cell with it. This only tells the UI to
     * offer the cut-down orbital card instead of the full map card.
     */
    isCube: boolean;
    hasReflectionData: boolean;
    selectedColumns: moorhen.selectedMtzColumns;
    associatedReflectionFileName: string;
    uniqueId: string;
    mapRmsd: number;
    mapMean: number;
    suggestedMapWeight: number;
    mapWeight: number;
    otherMapForColouring: { molNo: number; min: number; max: number };
    diffMapColourBuffers: { positiveDiffColour: number[]; negativeDiffColour: number[] };
    defaultMapColour: { r: number; g: number; b: number };
    defaultPositiveMapColour: { r: number; g: number; b: number };
    defaultNegativeMapColour: { r: number; g: number; b: number };
    autoReadMtz: (source: File, commandCentre: React.RefObject<moorhen.CommandCentre | null>, store: Store) => Promise<moorhen.Map[]>;
    dataOrigin: "mtz" | "mapFile";
    originShift: [number, number, number];
    moorhenInstance: MoorhenInstance
    /**
     * Goes up whenever the map's data may have changed in Coot (markDataChanged), for anything
     * that keeps its own copy of the map: the GPU contours fetch the unit cell again.
     */
    dataRevision: number;
    /** The map sampled for its 2D slice (mapSlice.ts), and the dataRevision it was fetched at. */
    private sliceSampler: { revision: number; sampler: Promise<MapGridSampler | null> } | null = null;
    /** What the slice was last contoured from, so that the same slice is not contoured twice. */
    private sliceDrawnKey: string | null = null;
    /** Counts drawMapSlice calls: one still waiting for the map's grid gives way to a later one. */
    private sliceDrawCount = 0;

    constructor(moorhenInstance: MoorhenInstance) {
        this.type = "map";
        this.headerInfo = null;
        this.moorhenInstance = moorhenInstance;
        this.store = moorhenInstance.store;
        this.isEM = false;
        this.molNo = null;
        this.commandCentre = moorhenInstance.commandCentre;
        this.levelRange = null;
        this.webMGContour = false;
        this.showOnLoad = true;
        // Coot: the 3D contours. Slice: the 2D contour slice (drawMapSlice).
        this.displayObjects = { Coot: [], Slice: [] };
        this.isDifference = false;
        this.isCube = false;
        this.hasReflectionData = false;
        this.selectedColumns = null;
        this.associatedReflectionFileName = null;
        this.uniqueId = guid();
        this.mapRmsd = null;
        this.mapMean = null;
        this.suggestedMapWeight = null;
        this.mapWeight = null;
        this.suggestedContourLevel = null;
        this.suggestedRadius = null;
        this.mapCentre = null;
        this.isOriginLocked = false;
        this.drawOrigin = null;
        this.cellCentre = null;
        this.otherMapForColouring = null;
        this.diffMapColourBuffers = { positiveDiffColour: [], negativeDiffColour: [] };
        this.defaultMapColour = _DEFAULT_MAP_COLOUR;
        this.defaultPositiveMapColour = _DEFAULT_POSITIVE_MAP_COLOUR;
        this.defaultNegativeMapColour = _DEFAULT_NEGATIVE_MAP_COLOUR;
        this.dataRevision = 0;
    }

    /**
     * Note that the map's data may have changed in Coot, so copies of it are out of date.
     *
     * Contouring through Coot needs no such note - every contour reads Coot's map as it is - but
     * the GPU contours keep the map's unit cell on the GPU and contour from that.
     */
    markDataChanged(): void {
        this.dataRevision++;
        notifyMapDataChanged();
    }

    /**
     * Helper function to set this map instance as the "active" map for refinement
     */
    private _isActive: boolean;
    async setActive(activate: boolean) {
        if (activate) {
            this._isActive = true;
            await this.commandCentre.cootCommand(
                {
                    returnType: "status",
                    command: "set_imol_refinement_map",
                    commandArgs: [this.molNo],
                },
                false
            );
            if (this.suggestedMapWeight === null) {
                await this.estimateMapWeight();
            }
            if (!this.mapWeight) {
                this.mapWeight = this.suggestedMapWeight;
            }
            await this.setMapWeight();
            
        } else {
            this._isActive = false;
        }
    }

    get active() {
        return this._isActive;
    }

    /**
     * Delete the map instance
     */
    async delete(): Promise<void> {
        const displayBuffers = this.store.getState().glRef.displayBuffers;
        let newBuffers = displayBuffers;
        Object.getOwnPropertyNames(this.displayObjects).forEach(displayObject => {
            if (this.displayObjects[displayObject].length > 0) {
                newBuffers = this.clearBuffersOfStyle(displayObject, newBuffers);
            }
        });
        const promises = [
            this.commandCentre.cootCommand(
                {
                    returnType: "status",
                    command: "close_molecule",
                    commandArgs: [this.molNo],
                },
                true
            ),
            this.hasReflectionData
                ? this.commandCentre.postMessage({
                      message: "delete_file_name",
                      fileName: this.associatedReflectionFileName,
                  })
                : Promise.resolve(true),
        ];
        this.store.dispatch(setDisplayBuffers([...newBuffers]));
        await Promise.all(promises);
    }

    /**
     * Replace the current map with the contents of a MTZ file
     * @param {string} fileUrl - The uri to the MTZ file
     * @param {moorhen.selectedMtzColumns} selectedColumns - Object indicating the selected MTZ columns
     * @returns {Promise<void>}
     */
    async replaceMapWithMtzFile(fileUrl: RequestInfo | URL, selectedColumns: moorhen.selectedMtzColumns): Promise<void> {
        let mtzData: Uint8Array;
        let fetchResponse: Response;

        try {
            fetchResponse = await fetch(fileUrl);
        } catch (err) {
            return Promise.reject(`Unable to fetch file ${fileUrl}`);
        }

        if (fetchResponse.ok) {
            const reflectionData = await fetchResponse.blob();
            const arrayBuffer = await reflectionData.arrayBuffer();
            mtzData = new Uint8Array(arrayBuffer);
        } else {
            return Promise.reject(`Error fetching data from url ${fileUrl}`);
        }

        const cootResponse = (await this.commandCentre.cootCommand(
            {
                returnType: "status",
                command: "shim_replace_map_by_mtz_from_file",
                commandArgs: [this.molNo, mtzData, selectedColumns],
            },
            true
        )) as moorhen.WorkerResponse<number>;

        if (cootResponse.data.result.status === "Completed") {
            return this.redrawWithNewData();
        }

        return Promise.reject(cootResponse.data.result.status);
    }

    /**
     * Replace the current map with one calculated from new MTZ data, from the same columns as
     * before. If the map had reflection data associated, it is replaced by the new file's too.
     * @param {Uint8Array} mtzData - The contents of the new MTZ file
     * @returns {Promise<void>}
     */
    async replaceMapWithMtzData(mtzData: Uint8Array): Promise<void> {
        const cootResponse = (await this.commandCentre.cootCommand(
            {
                returnType: "status",
                command: "shim_replace_map_by_mtz_from_file",
                commandArgs: [this.molNo, mtzData, this.selectedColumns],
            },
            true
        )) as moorhen.WorkerResponse<number>;

        if (cootResponse.data.result.status !== "Completed") {
            return Promise.reject(cootResponse.data.result.consoleMessage || cootResponse.data.result.status);
        }
        if (this.hasReflectionData) {
            await this.associateToReflectionData(this.selectedColumns, mtzData);
        }
        const header = await readMTZHeader(mtzData);
        if (typeof header !== "number") {
            this.fileHeader = header;
        }
        await this.refreshAfterNewData();
        return this.redrawWithNewData();
    }

    /**
     * After the map's MTZ data were replaced: its header information, rmsd and mean, read again.
     * Colours and contour level are the user's, and are kept.
     */
    private async refreshAfterNewData(): Promise<void> {
        const headerInfo = this.getSimpleHeaderInfo();
        if (headerInfo) {
            this.headerInfo = headerInfo;
        }
        await Promise.all([this.fetchMapRmsd(), this.fetchMapMean()]);
    }

    /** 
     * @deprecated This is used to direct load to coot worker for test only
     * Load map to moorhen using a MTZ url
     * @param {string} url - The url to the MTZ file
     * @param {string} name - The name that will be assigned to the map
     * @param {moorhen.selectedMtzColumns} selectedColumns - Object indicating the selected MTZ columns
     * @param {object} [options] - Options passed to fetch API
     * @returns {Pormise<moorhen.Map>} This moorhenMap instance
     */
    async loadToCootFromMtzURL(
        url: RequestInfo | URL,
        name: string,
        selectedColumns: moorhen.selectedMtzColumns,
        options?: RequestInit
    ): Promise<moorhen.Map> {
        try {
            const response = await fetch(url, options);
            if (!response.ok) {
                return Promise.reject(`Error fetching data from url ${url}`);
            }
            const reflectionData: Blob = await response.blob();
            const arrayBuffer: ArrayBuffer = await reflectionData.arrayBuffer();
            const asUIntArray: Uint8Array = new Uint8Array(arrayBuffer);

            const reply = await this.commandCentre.cootCommand(
                {
                    returnType: "status",
                    command: "shim_read_mtz",
                    commandArgs: [asUIntArray, name, selectedColumns],
                },
                true
            );
            if (reply.data.result.status === "Exception") {
                return Promise.reject(reply.data.result.consoleMessage);
            }
            this.molNo = reply.data.result.result;
            this.selectedColumns = selectedColumns;
            if (Object.keys(selectedColumns).includes("isDifference")) {
                this.isDifference = selectedColumns.isDifference;
            }
            
            if (selectedColumns.calcStructFact) {
                await this.associateToReflectionData(selectedColumns, asUIntArray);
            }
            this.dataOrigin = "mtz";
            const file = new File([arrayBuffer], "map.mtz");// this is idiotic, but just for testing anyways

            const header = await readMTZHeader(file); 
            this.fileHeader = header;
            await this.initialise()
            return this;
        } catch (err) {
            console.log(err);
            return Promise.reject(err);
        }
    }

    /**
     * Load map to moorhen using MTZ data
     * @param {Uint8Array} data - The mtz data
     * @param {string} name - The name that will be assigned to the map
     * @param {moorhen.selectedMtzColumns} selectedColumns - Object indicating the selected MTZ columns
     * @param {string} [uniqueId] - The unique ID of the new map; a new one by default
     * @returns {Pormise<moorhen.Map>} This moorhenMap instance
     */
    static async loadToCootFromMtzData(
        data: Uint8Array,
        name: string,
        selectedColumns: moorhen.selectedMtzColumns,
        moorhenInstance: MoorhenInstance,
        uniqueId?: string
    ): Promise<moorhen.Map> {
        const map = new MoorhenMap(moorhenInstance);
        map.name = name;
        if (uniqueId) {
            map.uniqueId = uniqueId;
        }
        try {
            const reply = await moorhenInstance.commandCentre.cootCommand(
                {
                    returnType: "status",
                    command: "shim_read_mtz",
                    commandArgs: [data, name, selectedColumns],
                },
                true
            );
            if (reply.data.result.status === "Exception") {
                return Promise.reject(reply.data.result.consoleMessage);
            }
            map.molNo = reply.data.result.result;
            map.selectedColumns = selectedColumns;
            if (Object.keys(selectedColumns).includes("isDifference")) {
                map.isDifference = selectedColumns.isDifference;
            }
            map.dataOrigin = "mtz";
            const header = await readMTZHeader(data);
            if (typeof header !== "number") {
                map.fileHeader = header;
                await map.initialise();
            } else {
                console.warn("Could not read MTZ header; skipping map.initialise() (contour stats may be unset)");
            }
            return map;
        } catch (err) {
            return Promise.reject(err);
        }
    }

    /**
     * Load map to moorhen from a MTZ file
     * @param {File} source - The MTZ file
     * @param {moorhen.selectedMtzColumns} selectedColumns - Object indicating the selected MTZ columns
     * @returns {Promise<moorhen.Map>} This moorhenMap instance
     */
    static loadToCootFromMtzFile = async (source: File, selectedColumns: moorhen.selectedMtzColumns, moorhenInstance: MoorhenInstance): Promise<moorhen.Map> => {
        const reflectionData = await source.arrayBuffer();
        const asUIntArray = new Uint8Array(reflectionData);
        const map = await this.loadToCootFromMtzData(asUIntArray, source.name, selectedColumns, moorhenInstance);
        if (selectedColumns.calcStructFact) {
            await map.associateToReflectionData(selectedColumns, asUIntArray);
        }
        return map;
    };

    /** 
     * Load map to moorhen from a map file url - prefer using MoorhenInstance.file.loadFiles() instead
     * @param {string} url - The url to the MTZ file
     * @param {string} name - The name that will be assigned to the map
     * @param {boolean} [isDiffMap=false] - Indicates whether the new map is a difference map
     * @param {boolean} [decompress=false] - Indicates whether the new map should be decompressed before being passed to libcoot api
     * @param {object} [options] - Options passed to fetch API
     * @returns {Promise<moorhen.Map>} This moorhenMap instance
     */
    static async loadToCootFromMapURL(
        url: RequestInfo | URL,
        name: string,
        moorhenInstance: MoorhenInstance,
        isDiffMap: boolean = false,
        decompress: boolean = false,
        options?: RequestInit,
        uniqueId?: string
    ): Promise<moorhen.Map> {
        try {
            const response = await fetch(url, options);
            if (response.ok) {
                const blobData = await response.blob();
                const arrayBuffer = await blobData.arrayBuffer();
                let mapData: ArrayBuffer | Uint8Array;
                if (decompress) {
                    mapData = pako.inflate(arrayBuffer);
                } else {
                    mapData = new Uint8Array(arrayBuffer);
                }
                return this.loadToCootFromMapData(mapData, name, isDiffMap, moorhenInstance, uniqueId);
            } else {
                return Promise.reject(`Requested ${url} and response was not OK...`);
            }
        } catch (err) {
            return Promise.reject(err);
        }
    }

    /**
     * Load map to moorhen from map data
     * @param {ArrayBuffer | Uint8Array} data - The map data in the form of a array buffer
     * @param {string} name - The name that will be assigned to the map
     * @param {boolean} isDiffMap - Indicates whether the new map is a difference map
     * @returns {Promise<moorhen.Map>} This moorhenMap instance
     */
    static async loadToCootFromMapData(data: ArrayBuffer | Uint8Array, name: string, isDiffMap: boolean, moorhenInstance: MoorhenInstance, uniqueId?: string): Promise<MoorhenMap> {
        const newMap = new MoorhenMap(moorhenInstance)
        try {
            const reply = await moorhenInstance.commandCentre.cootCommand(
                {
                    returnType: "status",
                    command: "shim_read_ccp4_map",
                    commandArgs: [data, name, isDiffMap],
                },
                true
            );
            if (reply.data.result?.status === "Exception") {
                console.warn("Exception raised when reading map");
                return Promise.reject(reply.data.result.consoleMessage);
            } else if (reply.data.result?.result === -1) {
                console.warn("Returned map has molNo -1");
                return Promise.reject(reply.data.result.consoleMessage);
            }
            newMap.molNo = reply.data.result.result;
            newMap.isDifference = isDiffMap;
            newMap.fileHeader = await readMRCHeader(data);
            newMap.dataOrigin = "mapFile"
            newMap.name = name;
            if (uniqueId) {
                newMap.uniqueId = uniqueId;
            }
            await newMap.initialise()
            return newMap
        } catch (err) {
            console.warn(err);
            return Promise.reject(err);
        }
    }

    /**
     * Load a map to moorhen from a map file data blob
     * @param {File} source - The map file
     * @param {boolean} [isDiffMap=false] - Indicates whether the new map is a difference map
     * @param {boolean} [decompress=false] - Indicates whether the new map should be decompressed before being passed to
     * libcoot api. Gzipped data is decompressed anyway: it is recognised from its first bytes.
     * @param {string} [name] - The name of the map; by default the file name without its extensions
     * @param {string} [uniqueId] - The unique ID of the new map; a new one by default
     * @returns {Promise<moorhen.Map>} This moorhenMap instance
     */
    static async loadToCootFromMapFile(
        file: File,
        moorhenInstance: MoorhenInstance,
        isDiffMap: boolean = false,
        decompress: boolean = false,
        name?: string,
        uniqueId?: string
    ): Promise<MoorhenMap> {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const isGzip = bytes.length > 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
        const mapData = decompress || isGzip ? pako.inflate(bytes) : bytes;
        const newName = name ?? file.name.replace(".gz", "").replace(".map", "").replace(".mrc", "").replace(".ccp4", "");
        return this.loadToCootFromMapData(mapData, newName, isDiffMap, moorhenInstance, uniqueId);
    }

    /**
     * Static method used to automatically read multiple maps from a single mtz file
     * @param {File} source - The mtz file
     * @param {moorhenInstance} - The instance
     * @param {Store} store - The redux store
     * @returns {moorhen.Map[]} A list of maps resulting from reading the mtz file
     */
    static async autoReadMtz(
        source: File,
        moorhenInstance: MoorhenInstance
    ): Promise<moorhen.Map[]> {
        const mtzWrapper = new MoorhenMtzWrapper();
        await mtzWrapper.loadHeaderFromFile(source);
        const header = await readMTZHeader(source);
        
        if (header === -1) {
            moorhenInstance.snackbar.enqueueSnackbar({message: "Error reading mtz file, this doesn't look like a mtz...", variant: "error"})
        }

        const response = (await moorhenInstance.commandCentre.cootCommand(
            {
                returnType: "auto_read_mtz_info_array",
                command: "shim_auto_read_mtz",
                commandArgs: [mtzWrapper.reflectionData],
            },
            true
        )) as moorhen.WorkerResponse<libcootApi.AutoReadMtzInfoJS[]>;

        if (response.data.result.status === "Exception" || response.data.result.result.length === 0) {
            console.log(response.data.consoleMessage);
            console.warn("There was a problem with auto-open mtz...");
            return [];
        }

        const validMaps = response.data.result.result.filter(item => item.idx !== -1);

        const isDiffMapResponses = await Promise.all(
            validMaps.map(autoReadInfo => {
                return moorhenInstance.commandCentre.cootCommand(
                    {
                        returnType: "status",
                        command: "is_a_difference_map",
                        commandArgs: [autoReadInfo.idx],
                    },
                    false
                ) as Promise<moorhen.WorkerResponse<boolean>>;
            })
        );

        if (isDiffMapResponses.some(result => result.data.result.status == "Exception")) {
            console.log(isDiffMapResponses.find(result => result.data.result.status === "Exception").data.consoleMessage);
            console.warn("There was a problem with auto-open mtz...");
            return [];
        }

        const newMaps = await Promise.all(
            validMaps
                .map(async (autoReadInfo, index) => {
                    const newMap = new MoorhenMap(moorhenInstance);
                    newMap.molNo = autoReadInfo.idx;
                    newMap.name = `${source.name.replace("mtz", "")}-map-${index}`;
                    newMap.isDifference = isDiffMapResponses[index].data.result.result;
                    newMap.selectedColumns = {
                        F: autoReadInfo.F,
                        Fobs: autoReadInfo.F_obs,
                        FreeR: autoReadInfo.Rfree,
                        SigFobs: autoReadInfo.sigF_obs,
                        PHI: autoReadInfo.phi,
                        isDifference: newMap.isDifference,
                        useWeight: autoReadInfo.weights_used,
                        calcStructFact: true,
                    };
                    await newMap.associateToReflectionData(newMap.selectedColumns, mtzWrapper.reflectionData);
                    newMap.dataOrigin = "mtz";
                    // await newMap.init();
                    return newMap;
                })
        );

        for (const map in newMaps) {
            newMaps[map].fileHeader = header;
            newMaps[map].dataOrigin = "mtz"
            await newMaps[map].initialise()
        }

        return newMaps;
    }

    /**
     * Get the current map
     * @returns {Promise<moorhen.WorkerResponse>} A worker response with the map arrayBuffer
     */
    getMap(): Promise<moorhen.WorkerResponse> {
        return this.commandCentre.postMessage({
            message: "get_map",
            molNo: this.molNo,
        });
    }

    /**
     * Set the map weight
     * @param {number} [weight=moorhen.Map.suggestedMapWeight] - The new map weight
     * @returns {Promise<moorhen.WorkerResponse>} Void worker response
     */
    setMapWeight(weight?: number) {
        let newWeight: number;
        if (typeof weight !== 'undefined') {
            newWeight = weight;
        } else {
            newWeight = this.mapWeight ?? this.suggestedMapWeight;
        }
        if (this.active) {
            this.commandCentre.cootCommand(
                {
                    returnType: "status",
                    command: "set_map_weight",
                    commandArgs: [newWeight],
                },
                false
            );
        } else {
            console.warn("Map is not active, cannot set map weight");
        }
    }

    /**
     * Set the map weight 
     * @param {number} [weight=moorhen.Map.suggestedMapWeight] - The new map weight
     * @returns {Promise<moorhen.WorkerResponse>} Void worker response
     */
    scaleMap(scale: number): Promise<moorhen.WorkerResponse> {
        return this.commandCentre.cootCommand(
            {
                returnType: "status",
                command: "scale_map",
                commandArgs: [this.molNo, scale],
            },
            false
        ).then(response => {
            this.markDataChanged();
            return response;
        });
    }

    /**
     * Get the current map weight
     * @returns {Promise<number>} The current map weight
     */
    async getMapWeight(): Promise<number> {
        const result = (await this.commandCentre.cootCommand(
            {
                returnType: "status",
                command: "get_map_weight",
                commandArgs: [],
            },
            false
        )) as moorhen.WorkerResponse<number>;
        return result.data.result.result;
    }

    /**
     * Get map contour parameters from the redux store
     * @returns {object} A description of map contour parameters as described in the redux store
     */
    getMapContourParams(): {
        mapRadius: number;
        contourLevel: number;
        mapAlpha: number;
        mapStyle: MapStyle;
        mapColour: { r: number; g: number; b: number };
        positiveMapColour: { r: number; g: number; b: number };
        negativeMapColour: { r: number; g: number; b: number };
        /** Whether the surface thickens where it is seen edge-on. */
        viewDependentTransparency: boolean;
    } {
        const state = this.store.getState();
        const radius = state.mapContourSettings.mapRadii.find(item => item.molNo === this.molNo)?.radius;
        const level = state.mapContourSettings.contourLevels.find(item => item.molNo === this.molNo)?.contourLevel;
        const alpha = state.mapContourSettings.mapAlpha.find(item => item.molNo === this.molNo)?.alpha;
        const style = state.mapContourSettings.mapStyles.find(item => item.molNo === this.molNo)?.style;
        const mapColour = state.mapContourSettings.mapColours.find(item => item.molNo === this.molNo)?.rgb;
        const negativeMapColour = state.mapContourSettings.negativeMapColours.find(item => item.molNo === this.molNo)?.rgb;
        const positiveMapColour = state.mapContourSettings.positiveMapColours.find(item => item.molNo === this.molNo)?.rgb;
        return {
            mapRadius: radius ? radius : _DEFAULT_RADIUS,
            contourLevel: level ? level : _DEFAULT_CONTOUR_LEVEL,
            mapAlpha: alpha ? alpha : _DEFAULT_ALPHA,
            mapStyle: style ? style : _DEFAULT_STYLE,
            mapColour: mapColour ? { r: mapColour.r / 255, g: mapColour.g / 255, b: mapColour.b / 255 } : this.defaultMapColour,
            negativeMapColour: negativeMapColour
                ? { r: negativeMapColour.r / 255, g: negativeMapColour.g / 255, b: negativeMapColour.b / 255 }
                : this.defaultNegativeMapColour,
            positiveMapColour: positiveMapColour
                ? { r: positiveMapColour.r / 255, g: positiveMapColour.g / 255, b: positiveMapColour.b / 255 }
                : this.defaultPositiveMapColour,
            viewDependentTransparency:
                state.mapContourSettings.mapViewDependentTransparency?.includes(this.molNo) ?? false,
        };
    }

    /**
     * Contour the map with parameters from the redux store.
     *
     * The map's data is taken to be as it was: the GPU contours keep their copy of it. After a
     * command that changes the data, call redrawWithNewData instead, or markDataChanged where the
     * map is not to be contoured now (a hidden map). Moving the origin or changing the level does
     * not come here.
     */
    async drawMapContour(): Promise<void> {
        const originState = this.store.getState().sceneSettings.origin;
        const { mapRadius, contourLevel, mapStyle } = this.getMapContourParams();
        if (mapStyle === "slice") {
            if (this.displayObjects["Coot"].length > 0) this.hideMapContour();
            return this.drawMapSlice();
        }
        const [x, y, z] = originState.map(coord => -coord) as [number, number, number];
        return this.doCootContour(x, y, z, mapRadius, contourLevel, mapStyle);
    }

    /**
     * Contour the map again after its data has changed in Coot (a new MTZ, a new sampling rate,
     * updating maps after a model change): the GPU contours, which keep a copy of the map, fetch it
     * again (markDataChanged), and Coot contours it as drawMapContour does.
     */
    async redrawWithNewData(): Promise<void> {
        if (gpuMapContourSetting.enabled) {
            const [x, y, z] = this.store.getState().sceneSettings.origin.map(coord => -coord) as [number, number, number];
            await this.bringUpdatingMapsUpToDate(x, y, z, this.getMapContourParams().contourLevel);
        }
        // Only now: a frame in between would fetch the map before Coot had brought it up to date,
        // and keep that.
        this.markDataChanged();
        return this.drawMapContour();
    }

    /**
     * Have Coot recalculate the updating maps (2Fo-Fc and Fo-Fc after a model change), if they
     * are out of date.
     *
     * Coot does that lazily: a model change only notes that the maps need it, and the maps are
     * recalculated when a contour mesh is next asked for (molecules_container_t::
     * get_map_contours_mesh), the flag and update_updating_maps being private. Contouring through
     * Coot always asks; with the maps contoured on the GPU nothing does, so the map fetched would
     * be the old one, and the R-factors read after this (UpdatingMapsManager) the old ones too.
     * So ask for a token mesh, half an ångström across. Nothing to do if the maps are up to date.
     */
    private async bringUpdatingMapsUpToDate(x: number, y: number, z: number, contourLevel: number): Promise<void> {
        await this.commandCentre.cootCommand(
            {
                returnType: "lines_mesh",
                command: "get_map_contours_mesh",
                commandArgs: [this.molNo, x, y, z, 0.5, contourLevel],
            },
            false
        );
    }

    /**
     * Hide the map contour
     */
    hideMapContour(): void {
        const displayBuffers = this.store.getState().glRef.displayBuffers;
        const oldBuffers = this.clearBuffersOfStyle("Coot", displayBuffers);
        this.store.dispatch(setDisplayBuffers([...oldBuffers]));
    }

    /** The map sampled anywhere, for its 2D slice: from its whole unit cell, fetched once per dataRevision. */
    private getSliceSampler(): Promise<MapGridSampler | null> {
        if (!this.sliceSampler || this.sliceSampler.revision !== this.dataRevision) {
            const sampler = this.commandCentre
                .cootCommand({ returnType: "unit_cell_grid", command: "shim_get_map_unit_cell_grid", commandArgs: [this.molNo] }, false)
                .then(response => {
                    const result = response.data.result as { status: string; result?: MapUnitCellGrid };
                    if (result.status !== "Completed" || !result.result) {
                        console.warn(`Map ${this.molNo}: the Coot worker could not export its grid for a 2D slice`);
                        return null;
                    }
                    return makeMapGridSampler(result.result);
                })
                .catch(err => {
                    console.warn(err);
                    return null;
                });
            this.sliceSampler = { revision: this.dataRevision, sampler };
        }
        return this.sliceSampler.sampler;
    }

    /**
     * Draw the map as a 2D slice: contour lines across a square in a plane (mapSlice.ts), as
     * placed in the store (mapSlices). The first time, there is no slice yet: one is made through
     * the centre of the view, facing down z, and kept there for next time.
     *
     * The square is twice the map's radius across. Contoured at the map's level - the outermost
     * contour - and in equal steps from there up to the slice's largest value, or doubling up to
     * the map's (the slice's contour spacing, mapSlice.ts), positive and negative for a
     * difference map in its two colours (as an orbital's lobes are in 3D), otherwise positive only
     * in the map's colour. A difference map can also show its nodal lines (zero), in grey.
     */
    async drawMapSlice(): Promise<void> {
        const call = ++this.sliceDrawCount;
        const state = this.store.getState();
        let slice = state.mapContourSettings.mapSlices.find(item => item.molNo === this.molNo);
        if (!slice) {
            const origin = state.sceneSettings.origin.map(coord => -coord) as [number, number, number];
            slice = { molNo: this.molNo, ...newMapSlice(origin) };
            this.store.dispatch(setMapSlice(slice));
        }
        const { contourLevel, mapAlpha, mapColour, positiveMapColour, negativeMapColour } = this.getMapContourParams();
        const halfSize = sliceHalfSize(state.mapContourSettings, this.molNo, this.suggestedRadius);
        const nodalLines = this.isDifference && state.mapContourSettings.mapSliceNodalLines.includes(this.molNo);
        const spacing = state.mapContourSettings.mapSliceContourSpacings.find(item => item.molNo === this.molNo)?.spacing
            ?? DEFAULT_SLICE_CONTOUR_SPACING;
        const colours = this.isDifference
            ? { positive: positiveMapColour, negative: negativeMapColour }
            : { positive: mapColour, negative: mapColour };
        const key = JSON.stringify([this.dataRevision, slice.origin, slice.orientation, halfSize, contourLevel, spacing, nodalLines, colours, mapAlpha]);
        if (key === this.sliceDrawnKey && this.displayObjects["Slice"].length > 0) return;

        const sampler = await this.getSliceSampler();
        if (call !== this.sliceDrawCount || !sampler) return;
        // Asked to stop being a slice, or hidden, while the grid was on its way.
        const now = this.store.getState().mapContourSettings;
        if (!now.visibleMaps.includes(this.molNo) || this.getMapContourParams().mapStyle !== "slice") return;

        // Up to the largest value in the slice, or the map: known only once the grid is here.
        const levels = spacing === "linear"
            ? sliceLinearLevels(contourLevel, this.isDifference, sliceRange(sampler, slice, halfSize))
            : sliceLevels(contourLevel, this.isDifference, sampler.maxAbs);
        if (nodalLines && levels.length > 0) levels.push(0);
        const nodalMinMagnitude = nodalLines ? SLICE_NODAL_MIN_FRACTION * Math.abs(contourLevel) : undefined;
        const contours = contourMapSlice(sampler, slice, halfSize, levels, nodalMinMagnitude);
        const buffers = appendOtherData(sliceLinesObject(slice, halfSize, levels, contours, colours, mapAlpha), this.store, true);
        buffers.forEach(buffer => {
            if (mapAlpha < 0.99) buffer.transparent = true;
            buffer.statsLabel = "map slice";
        });
        buildBuffers(buffers, this.store);
        const oldBuffers = this.clearBuffersOfStyle("Slice", this.store.getState().glRef.displayBuffers);
        this.displayObjects["Slice"] = buffers;
        this.sliceDrawnKey = key;
        this.store.dispatch(setDisplayBuffers([...oldBuffers, ...buffers]));
    }

    /** Take the 2D slice off the screen (it stays where it is in the store, for next time). */
    hideMapSlice(): void {
        this.sliceDrawCount++;
        this.sliceDrawnKey = null;
        if (this.displayObjects["Slice"].length === 0) return;
        const oldBuffers = this.clearBuffersOfStyle("Slice", this.store.getState().glRef.displayBuffers);
        this.store.dispatch(setDisplayBuffers([...oldBuffers]));
    }

    /**
     * Clear MGWebGL buffers of a given style for this map
     * @param {string} style - The map style that will be cleared
     */
    clearBuffersOfStyle(style: string, displayBuffers: any[]): any[] {
        //Empty existing buffers of this type
        let newBuffers = displayBuffers;
        this.displayObjects[style].forEach(buffer => {
            buffer.clearBuffers(this.store.getState().glRef.glCtx);
            newBuffers = newBuffers?.filter(glBuffer => glBuffer.id !== buffer.id);
        });
        this.displayObjects[style] = [];
        return newBuffers;
    }

    setupContourBuffers(objects: any[], keepCootColours: boolean = false) {
        const displayBuffers = this.store.getState().glRef.displayBuffers;
        const {
            mapAlpha, mapColour, positiveMapColour, negativeMapColour, viewDependentTransparency,
        } = this.getMapContourParams();
        const print_timing = false;
        const t1 = performance.now();
        const oldBuffers = this.clearBuffersOfStyle("Coot", displayBuffers);
        let newBuffers = [];

        try {
            const diffMapColourBuffers = { positiveDiffColour: [], negativeDiffColour: [] };
            objects
                .filter(object => typeof object !== "undefined" && object !== null)
                .forEach(object => {
                    let object_positive;
                    let object_negative;
                    if (this.isDifference) {
                        object_positive = structuredClone(object);
                        object_negative = structuredClone(object);
                        object_positive.idx_tri = [];
                        object_negative.idx_tri = [];
                        const tc = performance.now();
                        if (print_timing) console.log("End clone", tc - t1);
                        let i = 0;
                        object.idx_tri.forEach((idxss: number[][]) => {
                            let j = 0;
                            const pos_idx = [];
                            const neg_idx = [];
                            idxss.forEach((idxs: number[]) => {
                                const this_pos_idx = [];
                                const this_neg_idx = [];
                                for (let idx = 0; idx < idxs.length; idx++) {
                                    const col = object.col_tri[i][j][idxs[idx] * 4];
                                    if (col < 0.5) {
                                        this_pos_idx.push(idxs[idx]);
                                        diffMapColourBuffers.positiveDiffColour.push(idxs[idx] * 4);
                                        object_positive.col_tri[i][j][idxs[idx] * 4] = positiveMapColour.r;
                                        object_positive.col_tri[i][j][idxs[idx] * 4 + 1] = positiveMapColour.g;
                                        object_positive.col_tri[i][j][idxs[idx] * 4 + 2] = positiveMapColour.b;
                                        object_positive.col_tri[i][j][idxs[idx] * 4 + 3] = mapAlpha;
                                    } else {
                                        this_neg_idx.push(idxs[idx]);
                                        diffMapColourBuffers.negativeDiffColour.push(idxs[idx] * 4);
                                        object_negative.col_tri[i][j][idxs[idx] * 4] = negativeMapColour.r;
                                        object_negative.col_tri[i][j][idxs[idx] * 4 + 1] = negativeMapColour.g;
                                        object_negative.col_tri[i][j][idxs[idx] * 4 + 2] = negativeMapColour.b;
                                        object_negative.col_tri[i][j][idxs[idx] * 4 + 3] = mapAlpha;
                                    }
                                }
                                pos_idx.push(this_pos_idx);
                                neg_idx.push(this_neg_idx);
                                j++;
                            });
                            object_positive.idx_tri.push(pos_idx);
                            object_negative.idx_tri.push(neg_idx);
                            i++;
                        });
                        const tl = performance.now();
                        if (print_timing) console.log("End loop", tl - t1);
                    } else if (!keepCootColours) {
                        if (mapAlpha < 0.98) {
                            object.col_tri.forEach((cols: number[][]) => {
                                cols.forEach((col: number[]) => {
                                    for (let idx = 0; idx < col.length; idx += 4) {
                                        col[idx] = mapColour.r;
                                        col[idx + 1] = mapColour.g;
                                        col[idx + 2] = mapColour.b;
                                        col[idx + 3] = mapAlpha;
                                    }
                                });
                            });
                        }
                        const tl = performance.now();
                        if (print_timing) console.log("End loop", tl - t1);
                    }
                    if (this.isDifference) {
                        const a = appendOtherData(object_positive, this.store, true);
                        const b = appendOtherData(object_negative, this.store, true);
                        if (mapAlpha < 0.99) {
                            a[0].transparent = true;
                            b[0].transparent = true;
                        }
                        buildBuffers(a, this.store);
                        buildBuffers(b, this.store);
                        newBuffers = [...newBuffers, ...a, ...b];
                        const ta = performance.now();
                        if (print_timing) console.log("End _appendOtherData", ta - t1);
                        this.diffMapColourBuffers.positiveDiffColour = this.diffMapColourBuffers.positiveDiffColour.concat(
                            diffMapColourBuffers.positiveDiffColour
                        );
                        this.diffMapColourBuffers.negativeDiffColour = this.diffMapColourBuffers.negativeDiffColour.concat(
                            diffMapColourBuffers.negativeDiffColour
                        );
                        this.displayObjects["Coot"] = this.displayObjects["Coot"].concat(a);
                        this.displayObjects["Coot"] = this.displayObjects["Coot"].concat(b);
                    } else if (!keepCootColours) {
                        //console.log("DEBUG: Old buffers?", object.vert_tri[0][0],object.norm_tri[0][0])
                        if (
                            this.displayObjects["Coot"].length > 0 &&
                            object.prim_types[0][0] === this.displayObjects["Coot"][0].bufferTypes[0]
                        ) {
                            //This may be broken!!!
                            this.displayObjects["Coot"][0].triangleVertices[0] = object.vert_tri[0][0];
                            this.displayObjects["Coot"][0].triangleNormals[0] = object.norm_tri[0][0];
                            if (mapAlpha > 0.98) {
                                //console.log("DEBUG: Old buffers setCustomColour")
                                this.displayObjects["Coot"][0].setCustomColour([mapColour.r, mapColour.g, mapColour.b, 1.0]);
                            } else {
                                this.displayObjects["Coot"][0].triangleColours[0] = object.col_tri[0][0];
                            }
                            this.displayObjects["Coot"][0].triangleIndexs[0] = object.idx_tri[0][0];
                            this.displayObjects["Coot"][0].isDirty = true;
                            buildBuffers(this.displayObjects["Coot"], this.store);
                            newBuffers = [...newBuffers, ...this.displayObjects["Coot"]];
                        } else {
                            const a = appendOtherData(object, this.store, true);
                            if (mapAlpha > 0.98) {
                                a[0].setCustomColour([mapColour.r, mapColour.g, mapColour.b, 1.0]);
                            }
                            this.displayObjects["Coot"] = this.displayObjects["Coot"].concat(a);
                            buildBuffers(a, this.store);
                            newBuffers = [...newBuffers, ...a];
                        }

                        const ta = performance.now();
                        if (print_timing) console.log("End _appendOtherData", ta - t1);
                        this.diffMapColourBuffers.positiveDiffColour = this.diffMapColourBuffers.positiveDiffColour.concat(
                            diffMapColourBuffers.positiveDiffColour
                        );
                        this.diffMapColourBuffers.negativeDiffColour = this.diffMapColourBuffers.negativeDiffColour.concat(
                            diffMapColourBuffers.negativeDiffColour
                        );
                    } else {
                        //console.log("MOORHEN MAP do what keepCootColours wants")
                        const a = appendOtherData(object, this.store, true);
                        this.displayObjects["Coot"] = this.displayObjects["Coot"].concat(a);
                        buildBuffers(a, this.store);
                        newBuffers = [...newBuffers, ...a];
                    }
                });
            const ts = performance.now();
            if (print_timing) console.log("After _drawScene", ts - t1);
        } catch (err) {
            console.log(err);
        }
        const t2 = performance.now();
        if (print_timing) console.log("Finished setupContourBuffers", t2 - t1);
        // Labelled here rather than in each of the three branches above, which is the one point
        // they all converge on. Descriptive only - see DisplayBuffer.statsLabel.
        newBuffers.forEach(buf => { buf.statsLabel = this.isDifference ? "map (difference)" : "map"; });
        // Here for the same reason as the label above: the one point the three branches converge
        // on, so a buffer cannot be built down one of them and miss it. The shader ignores it
        // unless the surface is actually transparent.
        newBuffers.forEach(buf => { buf.viewDependentTransparency = viewDependentTransparency; });
        this.store.dispatch(setDisplayBuffers([...oldBuffers, ...newBuffers]));
    }

    /**
     * Draw the map contour around a given origin
     * @param {number} x - Origin coord. X
     * @param {number} y - Origin coord. Y
     * @param {number} z - Origin coord. Z
     * @param {number} radius - Radius around the origin that will be drawn
     * @param {number} contourLevel - The map contour level
     */
    async doCootContour(
        x: number,
        y: number,
        z: number,
        radius: number,
        contourLevel: number,
        style: MapStyle
    ): Promise<void> {
        // Drawn as a 2D slice now (drawMapSlice), whatever this was asked for when it was queued.
        if (style === "slice" || this.getMapContourParams().mapStyle === "slice") {
            if (this.displayObjects["Coot"].length > 0) this.hideMapContour();
            return;
        }
        if (gpuMapContourSetting.enabled) {
            // Contoured on the GPU and drawn by the WebGPU main view instead (mapContour/setting.ts):
            // nothing to ask Coot for, and nothing for the WebGL view.
            if (this.displayObjects["Coot"].length > 0) this.hideMapContour();
            return;
        }
        if (this.isOriginLocked) {
            if (this.drawOrigin === null) {
                this.drawOrigin = [-x, -y, -z];
            } else {
                x = -this.drawOrigin[0];
                y = -this.drawOrigin[1];
                z = -this.drawOrigin[2];
            }
        }

        let returnType: string;
        if (style === "solid") {
            returnType = "mesh_perm";
        } else if (style === "lit-lines") {
            returnType = "lit_lines_mesh";
        } else {
            returnType = "lines_mesh";
        }

        let response: moorhen.WorkerResponse<any>;
        if (this.otherMapForColouring !== null) {
            response = await this.commandCentre.cootCommand(
                {
                    returnType: returnType,
                    command: "get_map_contours_mesh_using_other_map_for_colours",
                    commandArgs: [
                        this.molNo,
                        this.otherMapForColouring.molNo,
                        x,
                        y,
                        z,
                        radius,
                        contourLevel,
                        this.otherMapForColouring.min,
                        this.otherMapForColouring.max,
                        false,
                    ],
                },
                false
            );
        } else {
            response = await this.commandCentre.cootCommand(
                {
                    returnType: returnType,
                    command: "get_map_contours_mesh",
                    commandArgs: [this.molNo, x, y, z, radius, contourLevel],
                },
                false
            );
        }

        const objects = [response.data.result.result];
        this.setupContourBuffers(objects, this.otherMapForColouring !== null);
    }

    /**
     * Set colouring for this map instance based on another map
     * @param {number} molNo - The imol for the other map
     * @param {number} min - The min value
     * @param {number} max - The max value
     */
    setOtherMapForColouring(molNo: number, min: number = -0.9, max: number = 0.9) {
        if (molNo === null) {
            this.otherMapForColouring = null;
        } else {
            this.otherMapForColouring = { molNo, min, max };
        }
    }

    /**
     * Fetch the colours for a difference map using values from redux store and redraw the map
     * @param {'positiveDiffColour' | 'negativeDiffColour'} type - Indicates whether the negative or positive colours will be set
     * @returns {Promise<void>}
     */
    async fetchDiffMapColourAndRedraw(type: "positiveDiffColour" | "negativeDiffColour"): Promise<void> {
        if (!this.isDifference) {
            console.error(
                "Cannot use moorhen.Map.fetchDiffMapColourAndRedraw to change non-diff map colour. Use moorhen.Map.fetchColourAndRedraw instead..."
            );
            return;
        }

        const { mapAlpha, positiveMapColour, negativeMapColour } = this.getMapContourParams();
        const mapColour = type === "positiveDiffColour" ? positiveMapColour : negativeMapColour;

        if (mapAlpha < 0.99) {
            this.displayObjects["Coot"].forEach((buffer, bufferIdx) => {
                buffer.customColour = null;
                buffer.transparent = true;
                buffer.triangleColours.forEach((colbuffer, colBufferIdx) => {
                    for (const idx of this.diffMapColourBuffers[type]) {
                        colbuffer[idx] = mapColour.r;
                        colbuffer[idx + 1] = mapColour.g;
                        colbuffer[idx + 2] = mapColour.b;
                    }
                });
                buffer.isDirty = true;
                buffer.alphaChanged = true;
            });
        } else {
            if (this.displayObjects["Coot"].length === 2) {
                if (type === "positiveDiffColour") {
                    this.displayObjects["Coot"][0].setCustomColour([mapColour.r, mapColour.g, mapColour.b, 1.0]);
                    this.displayObjects["Coot"][0].transparent = false;
                } else {
                    this.displayObjects["Coot"][1].setCustomColour([mapColour.r, mapColour.g, mapColour.b, 1.0]);
                    this.displayObjects["Coot"][1].transparent = false;
                }
            }
        }
    }

    /**
     * Set the colours for a non-difference map using values from redux store
     */
    async fetchColourAndRedraw(): Promise<void> {
        if (this.isDifference) {
            console.error(
                "Cannot use moorhen.Map.fetchColourAndRedraw to change difference map colour. Use moorhen.Map.fetchDiffMapColourAndRedraw instead..."
            );
            return;
        }

        if (this.otherMapForColouring !== null) {
            this.otherMapForColouring = null;
        }

        const { mapAlpha, mapColour } = this.getMapContourParams();

        this.displayObjects["Coot"].forEach(buffer => {
            if (mapAlpha < 0.99) {
                buffer.transparent = true;
                buffer.alphaChanged = true;
                buffer.setCustomColour([mapColour.r, mapColour.g, mapColour.b, mapAlpha]);
            } else {
                buffer.setCustomColour([mapColour.r, mapColour.g, mapColour.b, 1.0]);
                buffer.transparent = false;
            }
        });
    }

    /**
     * Fetch the map alpha (transparency) for this map using values from redux store and redraw the map
     */
    /**
     * Apply the view-dependent transparency setting to the buffers that are already drawn.
     *
     * A uniform, so there is nothing to rebuild: the contours stay exactly as they are and the
     * next frame reads the new value. Recontouring to turn a switch on would be a round trip to
     * Coot for a picture that is not changing shape.
     */
    applyViewDependentTransparency(): void {
        const { viewDependentTransparency } = this.getMapContourParams();
        this.displayObjects["Coot"].forEach(buffer => {
            buffer.viewDependentTransparency = viewDependentTransparency;
        });
        this.store.dispatch(setRequestDrawScene(true));
    }

    async fetchMapAlphaAndRedraw(): Promise<void> {
        const { mapAlpha, mapColour } = this.getMapContourParams();
        this.displayObjects["Coot"].forEach(buffer => {
            buffer.triangleColours.forEach(colbuffer => {
                if (this.isDifference) {
                    console.log("Setting alpha", mapAlpha);
                }
                for (let idx = 3; idx < colbuffer.length; idx += 4) {
                    colbuffer[idx] = mapAlpha;
                }
            });
            buffer.isDirty = true;
            buffer.alphaChanged = true;
            if (mapAlpha < 0.99) {
                buffer.transparent = true;
                if (buffer.customColour && buffer.customColour.length === 4) {
                    buffer.customColour = null;
                    if (this.isDifference) {
                        console.log("Setting colours to", mapColour);
                    }
                    buffer.triangleColours.forEach(colbuffer => {
                        for (let idx = 0; idx < colbuffer.length; idx += 4) {
                            colbuffer[idx] = mapColour.r;
                            colbuffer[idx + 1] = mapColour.g;
                            colbuffer[idx + 2] = mapColour.b;
                        }
                    });
                }
            } else {
                buffer.transparent = false;
                if (buffer.customColour && buffer.customColour.length === 4) {
                    buffer.setCustomColour([mapColour.r, mapColour.g, mapColour.b, 1.0]);
                }
            }
        });
        buildBuffers(this.displayObjects["Coot"], this.store);
        this.store.dispatch(setRequestDrawScene(true));
    }

    /**
     * Associate this map with a set of observed reflections
     * @param {moorhen.selectedMtzColumns} selectedColumns - Object indicating the selected MTZ columns
     * @param {Uint8Array} reflectionData - The reflection data that will be associates to this map
     * @returns {Promise<moorhen.WorkerResponse>} - Void promise
     */
    async associateToReflectionData(selectedColumns: moorhen.selectedMtzColumns, reflectionData: Uint8Array | ArrayBuffer): Promise<void> {
        if (!selectedColumns.Fobs || !selectedColumns.SigFobs || !selectedColumns.FreeR) {
            console.warn("WARNING: Missing column data, cannot associate reflection data with map");
            return Promise.resolve();
        }

        const commandArgs = [
            this.molNo,
            { fileName: this.uniqueId, data: reflectionData },
            selectedColumns.Fobs,
            selectedColumns.SigFobs,
            selectedColumns.FreeR,
        ];

        const response = (await this.commandCentre.cootCommand(
            {
                command: "shim_associate_data_mtz_file_with_map",
                commandArgs: commandArgs,
                returnType: "status",
            },
            false
        )) as moorhen.WorkerResponse<string>;

        if (response.data.result.status === "Completed") {
            this.hasReflectionData = true;
            this.selectedColumns = {
                ...this.selectedColumns,
                ...selectedColumns,
            };
            this.associatedReflectionFileName = response.data.result.result;
        } else {
            console.warn("Unable to associate reflection data with map");
        }
    }

    /**
     * Fetch the reflection data associated with this map
     * @returns {Promise<moorhen.WorkerResponse<Uint8Array>>} The reflection data
     */
    async fetchReflectionData(): Promise<moorhen.WorkerResponse<Uint8Array>> {
        if (this.hasReflectionData) {
            return await this.commandCentre.postMessage({
                molNo: this.molNo,
                message: "get_mtz_data",
                fileName: this.associatedReflectionFileName,
            });
        } else {
            console.log("Map has no reflection data associated...");
        }
    }

    /**
     * Create a copy of the map
     * @returns {Promise<moorhen.Map>} New map instance
     */
    async copyMap(): Promise<moorhen.Map> {
        const reply = await this.getMap();
        const newMap =  await MoorhenMap.loadToCootFromMapData(reply.data.result.mapData, `Copy of ${this.name}`, this.isDifference, this.moorhenInstance);
        this.copyMapParametersTo(newMap);
        
        return newMap;
    }

    private static readonly COPYABLE_KEYS = [
        "fileHeader",
        "isDifference",
        "isCube",
        "type",
        "dataOrigin",
        "showOnLoad",
        "mapCentre",
        "suggestedContourLevel",
        "suggestedRadius",
        "suggestedMapWeight",
        "mapRmsd",
        "selectedColumns",
        "hasReflectionData",
        "associatedReflectionFileName",
    ] as const satisfies readonly (keyof MoorhenMap)[];

    copyMapParametersTo(newMap: MoorhenMap): void {
        type CopyableKey = (typeof MoorhenMap.COPYABLE_KEYS)[number];

        const copyKey = <K extends CopyableKey>(key: K): void => {
            const value = this[key];
            const copiedValue =
                value && typeof value === "object"
                    ? structuredClone(value)
                    : value;

            newMap[key] = copiedValue as MoorhenMap[K];
        };

        MoorhenMap.COPYABLE_KEYS.forEach(key => copyKey(key));
    }

    /**
     * Blur the map
     * @param {number} bFactor - The b-factor used for blurring
     * @returns {Promise<moorhen.WorkerResponse<number>>} Status (-1 if failure)
     */
    blur(bFactor: number): Promise<moorhen.WorkerResponse> {
        return (this.commandCentre.cootCommand(
            {
                command: "sharpen_blur_map",
                commandArgs: [this.molNo, bFactor, true],
                returnType: "status",
            },
            true
        ) as Promise<moorhen.WorkerResponse<number>>).then(response => {
            // In place (the last argument).
            this.markDataChanged();
            return response;
        });
    }

    /**
     * Get the current map RMSD
     * @returns {number} The map RMSD
     */
    async fetchMapRmsd(): Promise<number> {
        const result = (await this.commandCentre.cootCommand(
            {
                command: "get_map_rmsd_approx",
                commandArgs: [this.molNo],
                returnType: "float",
            },
            false
        )) as moorhen.WorkerResponse<number>;
        this.mapRmsd = result.data.result.result;
        return result.data.result.result;
    }

    /**
     * Get the suggested level for this map instance (only for MX maps)
     * @returns {number} The suggested map contour level
     */
    async fetchSuggestedLevelXtal(): Promise<number> {
        const result = (await this.commandCentre.cootCommand(
            {
                command: "get_suggested_initial_contour_level",
                commandArgs: [this.molNo],
                returnType: "float",
            },
            false
        )) as moorhen.WorkerResponse<number>;

        if (result.data.result.result !== -1) {
            this.suggestedContourLevel = result.data.result.result;
        } else {
            console.log("Problem getting suggested intial map level");
            this.suggestedContourLevel = null;
        }

        return result.data.result.result;
    }

    async guessMapRangeAndLevel(): Promise<[number, number, number]> {
        const n_bins = 400;
        const histogram = await this.getHistogram(n_bins, 1);
        const maxRange = histogram.bin_width * n_bins - histogram.base;
        const precison = Math.pow(10, -Math.abs(Math.floor(Math.log10(maxRange / 200))));
        this.levelRange = [precison, maxRange];

        //** this is quite an empirical approach but it looks like it works reasonably well */
        // Filter out bins with negative density values
        const filteredData = histogram.counts.reduce<{ counts: number[]; labels: string[] }>(
            (acc, count, index) => {
                const binValue = histogram.base + histogram.bin_width * (index + 1);
                if (binValue >= 0) {
                    acc.counts.push(count);
                    acc.labels.push(binValue.toFixed(this.isEM ? 4 : 2));
                }
                return acc;
            },
            { counts: [], labels: [] }
        );

        // Convert counts to log10 scale
        const logData = filteredData.counts.map(count => (count > 0 ? Math.log10(count) : 0));

        // Find the density level where a third of the total log counts are below and two-thirds above
        const totalLogCount = logData.reduce((sum, value) => sum + value, 0);
        const halfTotal = totalLogCount / 3;
        let cumulative = 0;
        let halfLevelIndex = 0;
        for (let i = 0; i < logData.length; i++) {
            cumulative += logData[i];
            if (cumulative >= halfTotal) {
                halfLevelIndex = i;
                break;
            }
        }
        const halfLevel = histogram.bin_width * (halfLevelIndex + 1);

        if (this.isEM) {
            this.suggestedContourLevel = halfLevel;
        }

        return [precison, maxRange, halfLevel];
    }

    /**
     * Get the suggested map centre for this map instance (it will also fetch suggested level for EM maps)
     * @returns {number[]} The map centre
     */
    async fetchMapCentre(): Promise<[number, number, number]> {
        const response = (await this.commandCentre.cootCommand(
            {
                command: "get_map_molecule_centre",
                commandArgs: [this.molNo],
                returnType: "map_molecule_centre_info_t",
            },
            false
        )) as moorhen.WorkerResponse<libcootApi.MapMoleculeCentreInfoJS>;

        if (response.data.result.result.success) {
            this.mapCentre = response.data.result.result.updated_centre.map(coord => -coord) as [number, number, number];
        } else {
            console.log("Problem finding map centre from coot, using cell centre instead");
            this.mapCentre = this.cellCentre;
        }

        return this.mapCentre;
    }

    /**
     * Estimate the map weight based on the map rmsd
     */
    estimateMapWeight():number {
        // if (this.mapRmsd === null) {
        //     await this.fetchMapRmsd();
        // }
        const weight = (50 * 0.3) / this.mapRmsd;
        this.suggestedMapWeight = weight;
        if (!this.mapWeight) this.mapWeight = weight
        return weight;
    }

    getSimpleHeaderInfo(): mapHeaderInfo {
        let headerInfo: mapHeaderInfo
        if (this.dataOrigin === "mtz"){
            const fileHeader = this.fileHeader as MTZHeaderJson
            const cell = fileHeader.records.dcell[0].cell ?? fileHeader.records.cell ?? [1, 1, 1, 90, 90, 90]
            const spNum = fileHeader.records.syminf?.spaceGroupNumber ?? 1
            headerInfo = {
                cell: { a: cell[0], b: cell[1], c: cell[2], alpha: cell[3], beta: cell[4], gamma: cell[5] },   
                spacegroup: fileHeader.records.syminf?.spaceGroupName ?? spaceGroupNameFromNumber(spNum),
                resolution: fileHeader.records.reso?.high ?? -1
            }
        } else if (this.dataOrigin === "mapFile" ) {
            const fileHeader = this.fileHeader as MRCHeaderJson
            const spNum = fileHeader.spaceGroup.ispg ?? 1
            headerInfo = {
                cell: {
                    a: fileHeader.unitCell.cella.x,
                    b: fileHeader.unitCell.cella.y,
                    c: fileHeader.unitCell.cella.z,
                    alpha: fileHeader.unitCell.cellb.alpha,
                    beta: fileHeader.unitCell.cellb.beta,
                    gamma: fileHeader.unitCell.cellb.gamma,
                },
                spacegroup: spaceGroupNameFromNumber(spNum),
                resolution: fileHeader.sampling.mx
            }
        }

        return headerInfo
    }



    /**
     * Get suggested contour level, radius and map centre for this map instance
     */
    async initialise(): Promise<void> {
        const headerInfo = this.getSimpleHeaderInfo();
        console.log("header info", headerInfo);
        if (headerInfo === undefined) {
            throw new Error("Header info is not defined");
        }
        this.headerInfo = headerInfo;

        this.cellCentre = [-headerInfo.cell.a / 2, -headerInfo.cell.b / 2, -headerInfo.cell.c / 2];
        console.log("headerInfo", headerInfo);
        if (
            (headerInfo.spacegroup === "P 1" || headerInfo.spacegroup === undefined || headerInfo.spacegroup === "No space group") &&
            headerInfo.cell.alpha < 90 + 0.0001 &&
            headerInfo.cell.alpha > 90 - 0.0001 &&
            headerInfo.cell.beta < 90 + 0.0001 &&
            headerInfo.cell.beta > 90 - 0.0001 &&
            headerInfo.cell.gamma < 90 + 0.0001 &&
            headerInfo.cell.gamma > 90 - 0.0001
        ) {
            this.isEM = true;
        }
        if (this.isEM) {
            this.isOriginLocked = true;
        }
        await Promise.all([
            this.fetchMapRmsd(),
            this.setDefaultColour(),
            this.fetchMapCentre(),
            this.fetchMapMean(),
            !this.isEM && this.fetchSuggestedLevelXtal(),
            this.guessMapRangeAndLevel(),
        ]);

        await this.estimateMapWeight()

        if (this.isEM) {

        if (this.isEM) {          
            if (this.dataOrigin === "mtz")
                {   console.log("Trying to find density centre of mass for EM map with MTZ origin");
                    const densityCenter = await this.get_map_density_center_of_mass();
                    
                    this.originShift = densityCenter.map(coord => -coord) as [number, number, number];
                    this.drawOrigin = densityCenter.map(coord => -coord) as [number, number, number];
                    this.mapCentre = densityCenter.map(coord => -coord) as [number, number, number];

                    //This is not great but get map bounding sphere doesn't work on repetitive cells
                    this.suggestedRadius = Math.min(headerInfo.cell.a, headerInfo.cell.b, headerInfo.cell.c) / 2 - 1;
                } else {
                    console.log("Trying to find bounding sphere for EM map with non-MTZ origin");
                    const result = await this.getMapBoundingSphere(this.suggestedContourLevel);
                    this.mapCentre = result.center.map(coord => -coord) as [number, number, number];
                    this.drawOrigin = result.center.map(coord => -coord) as [number, number, number];
                this.suggestedRadius = result.radius;}
        }
    }}

    async getMapBoundingSphere(thresold: number): Promise<{ center: [number, number, number]; radius: number }> {
        const result = this.commandCentre.cootCommand(
            {
                command: "get_map_bounding_sphere",
                commandArgs: [this.molNo, thresold],
            },
            false
        );

        const response = await result;
        const results = response.data.result.result;
        return { center: [results.position[0], results.position[1], results.position[2]], radius: results.value };
    }

    async get_map_density_center_of_mass(positive_only: boolean = true): Promise<[number, number, number]> {
            const response = (await this.commandCentre.cootCommand(
                {
                    command: "find_density_center_of_mass",
                    commandArgs: [this.molNo, positive_only],
                },
                false
            )) as moorhen.WorkerResponse<number[]>;

            const results = response.data.result.result;
            return [results[0], results[1], results[2]];
    }

    async fetchMapMean() {
        const result = await this.commandCentre.cootCommand(
            {
                command: "get_map_mean",
                commandArgs: [this.molNo],
                returnType: "float",
            },
            false
        );

        if (result.data.result.status !== "Exception") {
            this.mapMean = result.data.result.result;
        } else {
            console.warn(`Unable to fetch map meap for imol ${this.molNo}`);
        }
        return result.data.result?.result;
    }

    /**
     * Set the view in the centre of this map instance
     */
    async centreOnMap(): Promise<void> {
        if (this.isOriginLocked) {
            this.store.dispatch(setOrigin(this.drawOrigin ?? this.mapCentre ?? this.cellCentre));
            const currentRadius = this.store.getState().mapContourSettings.mapRadii.find(map => map.molNo === this.molNo)?.radius ?? this.suggestedRadius ?? 20 /22
            this.store.dispatch(setZoom(currentRadius /22))
            return;
        }
        if (this.mapCentre === null) {
            await this.fetchMapCentre();
            if (this.mapCentre === null) {
                console.log("Problem finding map centre");
                return;
            }
        }
        this.store.dispatch(setOrigin(this.mapCentre));
    }

    /**
     * Get the histogram data for this map instance
     * @returns {object} - An object with the histogram data
     */
    async getHistogram(nBins: number = 200, zoomFactor: number = 1): Promise<libcootApi.HistogramInfoJS> {
        const response = (await this.commandCentre.cootCommand(
            {
                command: "get_map_histogram",
                commandArgs: [this.molNo, nBins, zoomFactor],
                returnType: "histogram_info_t",
            },
            false
        )) as moorhen.WorkerResponse<any>;
        return response.data.result.result;
    }0

    async getVerticesHistogram(map2: number, nBins: number = 200): Promise<libcootApi.HistogramInfoJS> {
        let posX: number, posY: number, posZ: number;
        if (this.isOriginLocked) {
            // Negated, not made positive. Both drawOrigin and mapCentre are stored the same way
            // round as the scene origin - the negative of the point they refer to - so the way
            // back is a sign change. Math.abs happens to agree whenever that point lies in the
            // positive octant, and silently queries the wrong place for anything that does not,
            // which a structure with negative coordinates does on at least one axis.
            const origin = this.drawOrigin ?? this.mapCentre;
            posX = -origin[0];
            posY = -origin[1];
            posZ = -origin[2];
        } else {
            [posX, posY, posZ] = this.store.getState().sceneSettings.origin.map(coord => -coord) as [number, number, number];
        }

        const { mapRadius, contourLevel, mapStyle } = this.getMapContourParams();
        const response = (await this.commandCentre.cootCommand(
            {
                command: "get_map_vertices_histogram",
                commandArgs: [this.molNo, map2, posX, posY, posZ, mapRadius, contourLevel, nBins],
                returnType: "histogram_info_t",
            },
            false
        )) as moorhen.WorkerResponse<any>;
        return response.data.result.result;
    }

    /**
     * Fetch whether this is a difference map
     * @returns {boolean} - True if this map instance is a difference map
     */
    async fetchIsDifferenceMap(): Promise<boolean> {
        const isDifferenceMap = (await this.commandCentre.cootCommand(
            {
                command: "is_a_difference_map",
                commandArgs: [this.molNo],
                returnType: "boolean",
            },
            false
        )) as moorhen.WorkerResponse<boolean>;
        this.isDifference = isDifferenceMap.data.result.result;
        return this.isDifference;
    }

    /**
     * Set the default colour for this map depending on the current number of maps loaded in the session
     */
    async setDefaultColour(): Promise<void> {
        if (this.isDifference) {
            return;
        }

        const validMapMolNos = await Promise.all(
            [...Array(this.molNo).keys()].map(async molNo => {
                if (molNo === this.molNo) {
                    return false;
                }
                const isValidMap = (await this.commandCentre.cootCommand(
                    {
                        command: "is_valid_map_molecule",
                        commandArgs: [molNo],
                        returnType: "boolean",
                    },
                    false
                )) as moorhen.WorkerResponse<boolean>;
                if (!isValidMap.data.result.result) {
                    return false;
                } else {
                    const isDifferenceMap = (await this.commandCentre.cootCommand(
                        {
                            command: "is_a_difference_map",
                            commandArgs: [molNo],
                            returnType: "boolean",
                        },
                        false
                    )) as moorhen.WorkerResponse<boolean>;
                    return !isDifferenceMap.data.result.result;
                }
            })
        );

        const numberOfMaps = validMapMolNos.filter(Boolean).length;

        let [h, s, v] = rgbToHsv(0.30000001192092896, 0.30000001192092896, 0.699999988079071);
        h += 10 * numberOfMaps;
        if (h > 360) {
            h -= 360;
        }
        const [r, g, b] = hsvToRgb(h, s, v);
        this.defaultMapColour = { r, g, b };
    }

    /**
     * Export the map as a gltf in binary format
     * @returns {ArrayBuffer} - The contents of the gltf file (binary format)
     */
    async exportAsMeshFile(fileType: string): Promise<ArrayBuffer> {
        const originState = this.store.getState().sceneSettings.origin;
        const { mapRadius, contourLevel } = this.getMapContourParams();
        const result = (await this.commandCentre.cootCommand(
            {
                returnType: "arrayBuffer",
                command: "shim_export_map_as_mesh_file",
                commandArgs: [this.molNo, ...originState.map(coord => -coord), mapRadius, contourLevel, fileType],
                changesMolecules: [],
            },
            false
        )) as moorhen.WorkerResponse<ArrayBuffer>;
        // Moorhen's glTF exports are inside-out by the glTF convention: Coot's meshes are wound
        // clockwise seen from outside, Moorhen compensates on screen by asking for "mesh_perm3",
        // and the exporters write the Coot mesh verbatim - so the compensation never reaches the
        // file. Corrected here rather than in Coot, whose meshes have assorted histories, and
        // here rather than in the worker, which is loaded as a classic script and so cannot
        // import a module.
        const exported = result.data.result.result;
        if (!exported) {
            console.warn(`Export of map ${this.name} as ${fileType} produced nothing.`);
            return exported;
        }
        // Measured: export_map_molecule_as_gltf produces an inside-out mesh (signed volume
        // -227.0 on a 23,027-triangle contour, with every triangle's normals agreeing with that
        // winding). The same is true of metaballs and not of M2T or bonds, so the correction is
        // applied per path rather than to every glTF export.
        return fileType === "gltf" ? correctExportedGltf(exported) : exported;
    }


    toggleOriginLock(val: boolean = !this.isOriginLocked): void {
        this.isOriginLocked = val;
        // Coot sets drawOrigin on its first locked contour, but GPU contours never go through
        // doCootContour, so fix it here. Same convention: the view origin as stored in the scene.
        if (val && this.drawOrigin === null) {
            this.drawOrigin = [...this.store.getState().sceneSettings.origin] as [number, number, number];
        }
    }

}
