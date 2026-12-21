/*
 * Display buffers nothing holds any more (src/utils/Representation/displayBufferOwners.ts).
 *
 * The renderer draws one flat list of buffers. A buffer left in it by an owner that has let go of it is drawn for
 * ever: no card leads to it, and a scene switch, which works from the listed representations, never sees it (a
 * surface stuck on screen through every scene change). So:
 *
 *  - a representation removed from its molecule is never drawn again, whoever still holds it;
 *  - owners claim the buffers they build, and after each scene switch the ones they have let go of are taken off
 *    the screen and reported.
 */
import type { DisplayBuffer } from "@/WebGLgComponents/displayBuffer";
import type { MoleculeRepresentation } from "@/utils/Representation/MoorhenMoleculeRepresentation";
import {
    type DisplayBufferOwner,
    claimDisplayBuffers,
    claimedOwnerOf,
    dropStrayDisplayBuffers,
    findStrayDisplayBuffers,
} from "@/utils/Representation/displayBufferOwners";
import { type CloudInstance, createCloudInstance, jobUrl, loadCootModules } from "./cloudHost/cloudHostHarness";

jest.setTimeout(120000);

const fakeBuffer = (extra: Partial<DisplayBuffer> = {}) => {
    const buffer = { visible: true, cleared: 0, clearBuffers: () => buffer.cleared++, ...extra };
    return buffer as unknown as DisplayBuffer & { cleared: number };
};

/** An owner that holds what is in `held` */
const fakeOwner = (name: string, held: DisplayBuffer[]): DisplayBufferOwner => ({
    strayReason: buffer => (held.includes(buffer) ? null : "let go"),
    describeAsBufferOwner: () => name,
});

describe("finding stray display buffers", () => {
    test("a buffer its owner holds, and one nobody claimed, are left alone", () => {
        const held = fakeBuffer();
        const unclaimed = fakeBuffer();
        claimDisplayBuffers(fakeOwner("surface", [held]), [held]);
        expect(findStrayDisplayBuffers([held, unclaimed])).toEqual([]);
    });

    test("buffers their owner has let go of are found, grouped by owner", () => {
        const [held, lostA, lostB, lostOther] = [fakeBuffer(), fakeBuffer(), fakeBuffer(), fakeBuffer()];
        claimDisplayBuffers(fakeOwner("surface", [held]), [held, lostA, lostB]);
        claimDisplayBuffers(fakeOwner("ribbons", []), [lostOther]);
        expect(findStrayDisplayBuffers([held, lostA, lostOther, lostB])).toEqual([
            { owner: "surface", why: "let go", buffers: [lostA, lostB] },
            { owner: "ribbons", why: "let go", buffers: [lostOther] },
        ]);
    });

    test("dropping them takes them out of the list, frees them, and leaves the rest in order", () => {
        const field = { released: false, buffer: { destroy: () => undefined } };
        const [first, lost, last] = [fakeBuffer(), fakeBuffer({ fieldShading: [field as never] }), fakeBuffer()];
        claimDisplayBuffers(fakeOwner("surface", [first]), [first, lost]);
        const state = { glRef: { displayBuffers: [first, lost, last], glCtx: null } };
        const dispatched: { payload: DisplayBuffer[] }[] = [];
        const strays = dropStrayDisplayBuffers({ getState: () => state, dispatch: action => dispatched.push(action) });
        expect(strays).toEqual([{ owner: "surface", why: "let go", buffers: [lost] }]);
        expect(dispatched.map(action => action.payload)).toEqual([[first, last]]);
        expect(lost.cleared).toBe(1);
        expect(field.released).toBe(true);
        expect(first.cleared + last.cleared).toBe(0);
    });

    test("a text labels record left astray leaves the list, and its labels with it", () => {
        // appendOtherData's record for text labels: in the list with the meshes, holding nothing on the GPU
        const labels = { labels: [{ text: "N" }], uuid: "labels-1" } as unknown as DisplayBuffer;
        const mesh = fakeBuffer();
        claimDisplayBuffers(fakeOwner("environment", []), [mesh, labels]);
        const kept = { label: { text: "CA" }, uuid: "labels-2" };
        const state = {
            glRef: { displayBuffers: [mesh, labels], labelBuffers: [{ label: { text: "N" }, uuid: "labels-1" }, kept], glCtx: null },
        };
        const dispatched: { payload: unknown[] }[] = [];
        dropStrayDisplayBuffers({ getState: () => state, dispatch: action => dispatched.push(action) });
        expect(dispatched.map(action => action.payload)).toEqual([[], [kept]]);
        expect(mesh.cleared).toBe(1);
    });

    test("with no stray, nothing is dispatched", () => {
        const held = fakeBuffer();
        claimDisplayBuffers(fakeOwner("surface", [held]), [held]);
        const dispatched: unknown[] = [];
        dropStrayDisplayBuffers({ getState: () => ({ glRef: { displayBuffers: [held] } }), dispatch: action => dispatched.push(action) });
        expect(dispatched).toEqual([]);
    });
});

describe("with a molecule loaded", () => {
    let cloud: CloudInstance;
    let moleculeUid: string;
    let errors: jest.SpyInstance;
    let warnings: jest.SpyInstance;

    beforeAll(loadCootModules);

    beforeEach(async () => {
        cloud = await createCloudInstance();
        await cloud.instance.files.loadFiles({ url: jobUrl("5a3h.pdb"), filename: "molecule.pdb" }, "cloud");
        moleculeUid = cloud.instance.getMoleculeList()[0].uniqueId;
        errors = jest.spyOn(console, "error").mockImplementation(() => undefined);
        warnings = jest.spyOn(console, "warn").mockImplementation(() => undefined);
    });

    afterEach(async () => {
        errors.mockRestore();
        warnings.mockRestore();
        await cloud.cleanup();
    });

    const onScreen = (): DisplayBuffer[] => cloud.store.getState().glRef.displayBuffers;
    const buffersOf = (representation: MoleculeRepresentation) => onScreen().filter(buffer => claimedOwnerOf(buffer) === representation);

    const unlistedReports = () => warnings.mock.calls.filter(([message]) => String(message).includes("in no card"));

    const addSpheres = async (): Promise<MoleculeRepresentation> => {
        const id = await cloud.instance.representation.create(moleculeUid, { representationStyle: "VdwSpheres", cid: "//A/10" });
        return cloud.instance.representation.get(id);
    };

    test("a representation claims the buffers it draws", async () => {
        const spheres = await addSpheres();
        expect(buffersOf(spheres).length).toBeGreaterThan(0);
        expect(buffersOf(spheres)).toEqual(spheres.buffers);
        expect(findStrayDisplayBuffers(onScreen())).toEqual([]);
    });

    test.each(["redraw", "draw", "show"] as const)(
        "a representation that was removed builds nothing when something that still holds it asks for a %s",
        async how => {
            const spheres = await addSpheres();
            await cloud.instance.representation.delete(spheres.uniqueId);
            expect(buffersOf(spheres)).toEqual([]);
            // Held from before: a loop over the molecule's representations that was waiting on another one
            await spheres[how]();
            expect(spheres.buffers).toEqual([]);
            expect(buffersOf(spheres)).toEqual([]);
            expect(findStrayDisplayBuffers(onScreen())).toEqual([]);
        }
    );

    test("a representation's text labels leave the renderer's list when it is deleted", async () => {
        const spheres = await addSpheres();
        // As appendOtherData makes them for a representation with text labels
        const labels = { labels: [], uuid: "labels-of-spheres" } as unknown as DisplayBuffer;
        claimDisplayBuffers(spheres, [labels]);
        spheres.buffers = [...spheres.buffers, labels as never];
        cloud.store.dispatch({ type: "glRef/setDisplayBuffers", payload: [...onScreen(), labels] });
        await cloud.instance.representation.delete(spheres.uniqueId);
        expect(onScreen()).not.toContain(labels);
        expect(await cloud.instance.userScene.select("Model Building")).toBe(true);
        expect(errors).not.toHaveBeenCalled();
    });

    test("a scene switch with nothing astray removes nothing and reports nothing", async () => {
        await addSpheres();
        const before = onScreen().length;
        expect(await cloud.instance.userScene.select("Model Building")).toBe(true);
        expect(await cloud.instance.userScene.select("General")).toBe(true);
        expect(onScreen()).toHaveLength(before);
        expect(errors).not.toHaveBeenCalled();
        expect(unlistedReports()).toEqual([]);
    });

    test("a representation drawn but in no card is reported at a scene switch, once, and left on screen", async () => {
        // As a host may ask for: drawn, and hidden from the interface
        const id = await cloud.instance.representation.create(moleculeUid, { representationStyle: "VdwSpheres", cid: "//A/10" }, true);
        const hidden = cloud.instance.getMoleculeList()[0].representations.find(representation => representation.uniqueId === id);
        expect(cloud.instance.representation.getList(moleculeUid)).not.toContain(hidden);

        expect(await cloud.instance.userScene.select("Model Building")).toBe(true);
        expect(unlistedReports()).toHaveLength(1);
        const [message, details] = unlistedReports()[0];
        expect(message).toContain('1 representation is drawn but in no card after showing "Model Building"');
        expect(details).toEqual([expect.stringContaining("VdwSpheres representation of //A/10")]);
        expect(buffersOf(hidden).length).toBeGreaterThan(0);
        expect(errors).not.toHaveBeenCalled();

        expect(await cloud.instance.userScene.select("General")).toBe(true);
        expect(unlistedReports()).toHaveLength(1);
    });

    test("a scene switch takes buffers their representation has let go of off the screen, and reports them", async () => {
        const spheres = await addSpheres();
        const lost = [...(spheres.buffers as unknown as DisplayBuffer[])];
        // A snapshot of what is shown: going to it keeps every representation
        const snapshot = cloud.instance.userScene.takeSnapshot("As it is");
        // The bug this stands for: the representation forgets its buffers without taking them off the screen
        spheres.buffers = [];
        expect(lost.every(buffer => onScreen().includes(buffer))).toBe(true);

        expect(await cloud.instance.userScene.select(snapshot)).toBe(true);

        expect(lost.some(buffer => onScreen().includes(buffer))).toBe(false);
        // What the scene shows is still there, all of it held
        expect(onScreen().length).toBeGreaterThan(0);
        expect(findStrayDisplayBuffers(onScreen())).toEqual([]);
        expect(errors).toHaveBeenCalledTimes(1);
        const [message, details] = errors.mock.calls[0];
        expect(message).toContain(`${lost.length} display buffer`);
        expect(message).toContain('"As it is"');
        expect(details).toEqual([
            expect.objectContaining({
                owner: expect.stringContaining("VdwSpheres representation of //A/10"),
                why: "its representation has let go of it",
                buffers: lost.length,
            }),
        ]);
    });

    test("a map's contours claim their buffers, and give them up when hidden", async () => {
        const [{ uniqueID: mapUid }] = await cloud.instance.files.loadMtz(jobUrl("5a3h_sigmaa.mtz"), [
            { name: "map", columns: { F: "FWT", PHI: "PHWT" } },
        ]);
        await cloud.instance.mapDisplay.redrawMap(mapUid);
        const contours = cloud.instance.mapDisplay.getRepresentations(mapUid);
        const drawn = contours.flatMap(contour => contour.displayBuffers);
        expect(drawn.length).toBeGreaterThan(0);
        contours.forEach(contour => contour.displayBuffers.forEach(buffer => expect(claimedOwnerOf(buffer)).toBe(contour)));
        expect(findStrayDisplayBuffers(onScreen())).toEqual([]);
        // Let go of, and (as it should) taken off the screen in the same step: nothing is astray
        contours.forEach(contour => contour.hide());
        expect(findStrayDisplayBuffers([...onScreen()])).toEqual([]);
        // The same buffers, had they stayed in the list
        expect(findStrayDisplayBuffers(drawn).flatMap(stray => stray.buffers)).toEqual(drawn);
    });
});
