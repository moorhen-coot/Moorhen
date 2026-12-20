import type { MoorhenInstance } from "@/InstanceManager";
import type { LoadFilesResult } from "@/InstanceManager/MoorhenInstance";
import type { ReflectionData } from "@/InstanceManager/ReflectionData";
import { addMapList, enqueueSnackbar, setActiveMap } from "@/store";
import { MoorhenMap } from "./MoorhenMap";
import { readMTZHeader } from "./mapHeaders";

type RGB = { r: number; g: number; b: number };

/**
 * One map to read from an MTZ file with `MoorhenInstance.files.loadMtz`.
 * @property name - Map name, defaults to `${fileName}-${columns.F}`
 * @property columns - MTZ column labels; `Fobs`, `SigFobs` and `FreeR` are needed for `calcStructFact`
 * @property isDifference - Defaults to false
 * @property calcStructFact - Associate the reflection data with the map (R-factors, map updates).
 * Defaults to true when `Fobs`, `SigFobs` and `FreeR` are all given. If any of them is missing from the file,
 * the map is still loaded, without reflection data, and a warning is shown
 * @property style - Colours (0–1): `colour` for normal maps, `positiveColour`/`negativeColour` for difference maps
 * @property visible - Show the map once loaded, defaults to true
 * @property active - Make this the active map
 * @property uniqueId - The unique ID of the map, e.g. to restore one saved earlier. If a molecule or map
 * already has it, or another request in the call, nothing is loaded and the call rejects
 */
export type MtzMapRequest = {
    name?: string;
    columns: { F: string; PHI: string; Fobs?: string; SigFobs?: string; FreeR?: string };
    isDifference?: boolean;
    calcStructFact?: boolean;
    style?: { colour?: RGB; positiveColour?: RGB; negativeColour?: RGB };
    visible?: boolean;
    active?: boolean;
    uniqueId?: string;
};

/**
 * Implementation of `MoorhenInstance.files.loadMtz`: fetch the file once, check the requested columns
 * against its header (only missing F/PHI columns are fatal), then read each map and add them all to the store together.
 *
 * The file is kept on the main thread (`instance.reflections`), one record for all its maps, held by those that
 * read their observations from it. Without requests, a file Coot makes no map of (observations and free flags, no
 * map coefficients) is kept for itself: the result has one entry of type "reflections" for it.
 */
export const loadMtzMaps = async (
    instance: MoorhenInstance,
    source: string | URL | File,
    requests?: MtzMapRequest[],
    /** Without requests: show the maps found once loaded (default true) */
    visible: boolean = true,
    /**
     * The unique ID and name of the file's reflection data (`instance.reflections`), which every MTZ read makes;
     * its maps have their own. By default a new unique ID, and the file name without its extension.
     */
    reflectionData: { uniqueId?: string; name?: string } = {}
): Promise<LoadFilesResult> => {
    let file: File;
    if (source instanceof File) {
        file = source;
    } else {
        const response = await fetch(source);
        if (!response.ok) {
            throw new Error(`Error fetching MTZ file ${source}: ${response.status} ${response.statusText}`);
        }
        const fileName = source.toString().split(/[?#]/)[0].split("/").pop() || "data.mtz";
        file = new File([await response.arrayBuffer()], fileName);
    }

    if (!requests) {
        let record: ReflectionData;
        try {
            // Kept for itself until maps hold it
            record = await instance.reflections.add(await file.arrayBuffer(), { fileName: file.name, loaded: true, ...reflectionData });
        } catch (err) {
            console.warn(err);
            instance.dispatch(enqueueSnackbar({ message: `Failed to read mtz file ${file.name}`, variant: "warning" }));
            return [];
        }
        const newMaps = await instance.execWhenReady(() => MoorhenMap.autoReadMtz(file, instance, record.uniqueId));
        if (newMaps.length === 0) {
            const columns = record.header.records.columns.map(column => column.label).join(", ");
            instance.dispatch(
                enqueueSnackbar({ message: `${file.name} has no map coefficients: kept as reflection data (${columns})`, variant: "info" })
            );
            return [{ type: "reflections", uniqueID: record.uniqueId, molNo: -1, fileName: file.name }];
        }
        // Its maps hold it, or none reads observations from it and it goes
        instance.reflections.remove(record.uniqueId);
        newMaps.forEach(map => (map.showOnLoad = visible));
        instance.dispatch(addMapList(newMaps));
        // Difference maps are never made active by default
        const firstNonDiffMap = newMaps.find(map => !map.isDifference);
        if (firstNonDiffMap) {
            instance.dispatch(setActiveMap(firstNonDiffMap));
        }
        return newMaps.map(map => ({ type: "map", uniqueID: map.uniqueId, molNo: map.molNo, fileName: file.name }));
    }

    // Unique IDs checked before anything is sent to Coot, so that a clash loads nothing
    const requestedIds = [reflectionData.uniqueId, ...requests.map(request => request.uniqueId)].filter(Boolean);
    const takenIds = requestedIds.filter(
        (uid, index) =>
            instance.getMolecule(uid) || instance.getMap(uid) || instance.reflections.get(uid) || requestedIds.indexOf(uid) !== index
    );
    if (takenIds.length > 0) {
        const message = `Unique ID already in use, ${file.name} not loaded: ${[...new Set(takenIds)].join(", ")}`;
        instance.dispatch(enqueueSnackbar({ message, variant: "error" }));
        throw new Error(message);
    }

    const data = new Uint8Array(await file.arrayBuffer());
    const header = await readMTZHeader(data);
    if (typeof header === "number") {
        const message = `Error reading ${file.name}, this doesn't look like an MTZ file`;
        instance.dispatch(enqueueSnackbar({ message, variant: "error" }));
        throw new Error(message);
    }

    // Check every column before anything is sent to Coot. F and PHI are needed to make the map; missing
    // reflection columns only mean the map is loaded without reflection data (no R-factors)
    const labels = new Set(header.records.columns.map(column => column.label));
    const available = header.records.columns.map(column => `${column.label} (${column.type})`).join(", ");
    const findMissing = (roles: string[]) =>
        requests.flatMap(request =>
            Object.entries(request.columns)
                .filter(([role, label]) => roles.includes(role) && label && !labels.has(label))
                .map(([role, label]) => `${request.name ?? request.columns.F}: ${role}="${label}"`)
        );
    const missingMapColumns = findMissing(["F", "PHI"]);
    if (missingMapColumns.length > 0) {
        const message = `Missing columns in ${file.name}: ${missingMapColumns.join(", ")}`;
        instance.dispatch(enqueueSnackbar({ message, variant: "error" }));
        throw new Error(`${message}. Available columns: ${available}`);
    }
    const reflectionRoles = ["Fobs", "SigFobs", "FreeR"] as const;
    const missingReflectionColumns = findMissing([...reflectionRoles]);
    if (missingReflectionColumns.length > 0) {
        // The maps load and display fine; only live map updates and R-factors need the reflection data. Tell the
        // user plainly, keep the details for the console
        const affected = requests.filter(request =>
            reflectionRoles.some(role => request.columns[role] && !labels.has(request.columns[role]))
        );
        const missingLabels = [
            ...new Set(
                affected.flatMap(request => reflectionRoles.map(role => request.columns[role]).filter(label => label && !labels.has(label)))
            ),
        ];
        const mapNames = affected.map(request => request.name ?? request.columns.F).join(", ");
        const message = `Live map updates and R-factors are not available for ${mapNames}: ${file.name} has no ${missingLabels.join(", ")} column${missingLabels.length > 1 ? "s" : ""}`;
        instance.dispatch(enqueueSnackbar({ message, variant: "info" }));
        console.warn(
            `Loading without reflection data, columns not in ${file.name}: ${missingReflectionColumns.join(", ")}. Available columns: ${available}`
        );
    }
    const hasReflectionColumns = (request: MtzMapRequest) =>
        ["Fobs", "SigFobs", "FreeR"].every(role => labels.has(request.columns[role as "Fobs" | "SigFobs" | "FreeR"]));

    // One record for the maps of the file, held by those that read observations from it
    const record = await instance.reflections.add(data, { fileName: file.name, loaded: true, ...reflectionData });
    const newMaps = await instance.execWhenReady(async () => {
        const maps: MoorhenMap[] = [];
        try {
            for (const request of requests) {
                const selectedColumns = {
                    ...request.columns,
                    isDifference: request.isDifference ?? false,
                    calcStructFact: (request.calcStructFact ?? true) && hasReflectionColumns(request),
                };
                const name = request.name ?? `${file.name.replace(/\.mtz$/i, "")}-${request.columns.F}`;
                const map = await MoorhenMap.loadToCootFromMtzData(data, name, selectedColumns, instance, request.uniqueId);
                if (selectedColumns.calcStructFact) {
                    await map.associateToReflectionData(selectedColumns, data, record.uniqueId);
                }
                // The requested colours (0-1, as documented above) go into the map's first display record (map-display.md).
                // They used to go into a 0-255 colour list as they were, and were drawn almost black.
                const { style } = request;
                map.initialDisplay = {
                    ...(style?.colour && { colour: { ...style.colour } }),
                    ...(style?.positiveColour && { positiveColour: { ...style.positiveColour } }),
                    ...(style?.negativeColour && { negativeColour: { ...style.negativeColour } }),
                };
                map.showOnLoad = request.visible ?? true;
                maps.push(map);
            }
        } catch (err) {
            // All or nothing: the maps already read are closed in Coot, never having reached the store
            await Promise.all(maps.map(map => map.delete().catch(() => {})));
            instance.reflections.remove(record.uniqueId);
            const message = `Failed to read maps from ${file.name}`;
            instance.dispatch(enqueueSnackbar({ message, variant: "error" }));
            throw err instanceof Error ? err : new Error(`${message}: ${err}`);
        }
        instance.reflections.remove(record.uniqueId);
        return maps;
    });
    instance.dispatch(addMapList(newMaps));

    // The requested active map wins; otherwise the first non-difference map, unless one is already active.
    // Difference maps are only made active when explicitly requested
    const requestedActive = newMaps.find((_, index) => requests[index].active);
    const defaultActive = newMaps.find(map => !map.isDifference);
    if (requestedActive) {
        instance.dispatch(setActiveMap(requestedActive));
    } else if (defaultActive && !instance.store.getState().generalStates.activeMap) {
        instance.dispatch(setActiveMap(defaultActive));
    }

    return newMaps.map(map => ({ type: "map", uniqueID: map.uniqueId, molNo: map.molNo, fileName: file.name }));
};
