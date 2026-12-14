/*
 * Scenes in session files (src/.roadmaps/sessions-to-scenes.md): a session replaces every scene and
 * the movie, never changes the saved preferences, and is refused while a movie plays.
 */
import * as quat4 from "gl-matrix/quat";
import { moorhensession } from "@/protobuf/MoorhenSession";
import { addAnnotation, newAnnotation, removeAnnotationById } from "@/store/annotationsSlice";
import { setSelectedThreeDObject } from "@/store/generalStatesSlice";
import {
    selectPrimaryMapRepresentation,
    setPrimaryMapRepresentation,
    setPrimaryMapRepresentationAlpha,
} from "@/store/mapRepresentationsSlice";
import { removeMap } from "@/store/mapsSlice";
import { appendKeyframe, newMovie, selectKeyframe, setMoviePlaying } from "@/store/movieSlice";
import { setDoSSAO, setDrawCrosshairs } from "@/store/sceneSettingsSlice";
import { addObject } from "@/store/threeDObjectsSlice";
import { readSceneList } from "@/store/userSceneFormat";
import { builtInSceneDefaults } from "@/store/userScenesSlice";
import { ColourRule } from "@/utils/MoorhenColourRule";
import { MoorhenTimeCapsule } from "@/utils/MoorhenTimeCapsule";
import { MoleculeRepresentation } from "@/utils/Representation/MoorhenMoleculeRepresentation";
import { cidModel, withCidModel } from "@/utils/Representation/RepresentationBuilder";
import { currentAlpha } from "@/utils/Representation/mapRepresentationData";
import { ADDED_BACKUP_FIELD_DEFAULTS } from "@/utils/Representation/representationBackupDefaults";
import type { Keyframe } from "@/utils/cameraPath";
import { setMoleculeVisible } from "@/utils/moleculeVisibility";
import { keyframeFromScreen, lookAt } from "@/utils/movieCompile";
import { MOVIE_DATA_FORMAT_VERSION } from "@/utils/movieSession";
import { newArcObject, newCubeObject } from "@/utils/threeDObjectFactories";
import { type CloudInstance, createCloudInstance, flush, jobUrl, loadCootModules, readTestData } from "./cloudHost/cloudHostHarness";

jest.setTimeout(120000);

let cloud: CloudInstance;

beforeAll(loadCootModules);

beforeEach(async () => {
    cloud = await createCloudInstance();
    await cloud.instance.files.loadFiles({ url: jobUrl("5a3h.pdb"), filename: "molecule.pdb" }, "cloud");
});

afterEach(async () => {
    await cloud.instance.getPreferences().localStorageInstance.clear();
    await cloud.cleanup();
});

const state = () => cloud.store.getState();
const sceneNames = () => state().userScenes.scenes.map(scene => scene.name);
const representationStyles = () =>
    state()
        .molecules.customRepresentations.map(rep => rep.style)
        .sort();
const storedKeys = async () => (await cloud.instance.getPreferences().localStorageInstance.keys()).sort();

/** The session as saved now, as JSON (what the time capsule stores) */
const saveSession = async () => JSON.stringify(await cloud.instance.getTimeCapsuleRef().current.fetchSession(false));

const loadSession = (session: string) => MoorhenTimeCapsule.loadSessionFromJsonString(session, cloud.instance);

const keyframe: Keyframe = {
    quat: quat4.fromValues(0, 0, 0, -1),
    origin: [0, 0, 0],
    zoom: 1,
    clipFront: 8,
    clipBack: 21,
    fogFront: 8,
    fogBack: 21,
};

describe("loading a session", () => {
    test("restores its scenes and snapshots, and changes no saved preference", async () => {
        const { userScene } = cloud.instance;
        // Unsaved General settings, a custom scene, a snapshot, and Model Building shown
        cloud.store.dispatch(setDoSSAO(!builtInSceneDefaults("General").doSSAO));
        const customId = await userScene.create("Figure");
        userScene.takeSnapshot("Close-up");
        await userScene.select("Model Building");
        const session = await saveSession();
        await flush(100);
        const savedBefore = state().userScenes.savedSceneSettings;
        const storedBefore = await storedKeys();

        // Forget the scenes, then load the session
        userScene.resetForLegacySession();
        expect(await loadSession(session)).toBe(0);

        expect(sceneNames()).toEqual(["General", "Model Building", "Figure"]);
        expect(state().userScenes.snapshots.map(snapshot => snapshot.name)).toEqual(["Close-up"]);
        expect(userScene.selected).toBe("Model Building");
        expect(await userScene.select(customId)).toBe(true);
        // The session's General keeps its unsaved settings, the preferences their saved ones
        await userScene.select("General");
        expect(state().sceneSettings.doSSAO).toBe(!builtInSceneDefaults("General").doSSAO);
        await flush(100);
        expect(state().userScenes.savedSceneSettings).toEqual(savedBefore);
        expect(await storedKeys()).toEqual(storedBefore);
    });

    test("saved while a snapshot was shown comes back as it was saved, not as the snapshot", async () => {
        const { userScene, representation } = cloud.instance;
        const [molecule] = cloud.instance.getMoleculeList();
        const snapshotId = userScene.takeSnapshot("Before");
        await userScene.select(snapshotId);
        const snapshotStyles = representationStyles();
        // Changed while the snapshot is shown: the snapshot does not record it (immutable), the session does
        await representation.create(molecule.uniqueId, { representationStyle: "MolecularSurface" });
        const stylesAtSave = representationStyles();
        expect(stylesAtSave).not.toEqual(snapshotStyles);
        const session = await saveSession();

        expect(await loadSession(session)).toBe(0);
        expect(userScene.selected).toBe(snapshotId);
        expect(representationStyles()).toEqual(stylesAtSave);
        // The snapshot itself is as it was taken
        await userScene.select(snapshotId);
        expect(representationStyles()).toEqual(snapshotStyles);
    });

    test("without scenes (older Moorhen) makes it the General scene, keeping settings it does not carry", async () => {
        const { userScene } = cloud.instance;
        const session = JSON.parse(await saveSession());
        delete session.sceneData;
        await userScene.create("Figure");
        await userScene.select("Model Building");
        // Not saved in older sessions
        cloud.store.dispatch(setDrawCrosshairs(!state().sceneSettings.drawCrosshairs));
        const crosshairs = state().sceneSettings.drawCrosshairs;

        expect(await loadSession(JSON.stringify(session))).toBe(0);
        expect(sceneNames()).toEqual(["General", "Model Building"]);
        expect(state().userScenes.snapshots).toEqual([]);
        expect(userScene.selected).toBe("General");
        expect(state().sceneSettings.drawCrosshairs).toBe(crosshairs);
        // Older sessions do not carry the default style: it is kept, like the other settings they lack
        expect(cloud.instance.representation.defaultStyle).toBe("CBs");
    });

    test("from a more recent Moorhen is refused, leaving everything as it was", async () => {
        const { userScene } = cloud.instance;
        const session = JSON.parse(await saveSession());
        await userScene.create("Figure");
        const moleculesBefore = state().molecules.moleculeList;
        const sceneData = JSON.parse(session.sceneData);

        const newerScenes = { ...session, sceneData: JSON.stringify({ ...sceneData, formatVersion: sceneData.formatVersion + 1 }) };
        const newerSession = { ...session, version: `v${parseInt(session.version.replace(/^v/, "")) + 1}` };
        for (const newer of [newerScenes, newerSession]) {
            expect(await loadSession(JSON.stringify(newer))).toBe(MoorhenTimeCapsule.NEWER_VERSION_STATUS);
            expect(state().molecules.moleculeList).toBe(moleculesBefore);
            expect(sceneNames()).toEqual(["General", "Model Building", "Figure"]);
            expect(userScene.selected).toBe("custom-1");
        }
    });

    test("clears the movie when the session has none", async () => {
        const session = await saveSession();
        expect(JSON.parse(session).movieData).toBeUndefined();
        cloud.store.dispatch(appendKeyframe(keyframe));
        expect(await loadSession(session)).toBe(0);
        expect(state().movie.document.path.keyframes).toEqual([]);
    });

    test("gives a movie saved before keyframes held looks its scene as the look of its first keyframe", async () => {
        const { userScene } = cloud.instance;
        const moleculeUid = cloud.instance.getMoleculeList()[0].uniqueId;
        // As an older session has it: a movie scene, with spheres the other scenes do not have, and two
        // keyframes that are views only. Saved from another scene.
        await userScene.createMovieScene("Movie: test");
        await cloud.instance.representation.create(moleculeUid, { representationStyle: "VdwSpheres", cid: "//A/10" });
        const inMovieScene = cloud.instance.representation.getList(moleculeUid).length;
        await userScene.select("General");
        cloud.store.dispatch(appendKeyframe(keyframe));
        cloud.store.dispatch(appendKeyframe({ ...keyframe, zoom: 2 }));
        expect(state().movie.document.path.keyframes.map(each => !!each.look)).toEqual([false, false]);
        const json = await saveSession();

        cloud.store.dispatch(newMovie());
        expect(await loadSession(json)).toBe(0);

        // The movie scene, though it is not the one shown: the session knows what it holds
        expect(userScene.selected).toBe("General");
        const { keyframes } = state().movie.document.path;
        expect(keyframes.map(each => !!each.look)).toEqual([true, false]);
        expect(keyframes.map(each => each.zoom)).toEqual([1, 2]);
        expect(keyframes[0].look.sections.representations).toHaveLength(inMovieScene);
        expect(keyframes[0].look.sections.representations.some(({ params }) => params.representationStyle === "VdwSpheres")).toBe(true);
    });

    test("restores its movie: the keyframes with all they show and the one selected, shown over what the session restored", async () => {
        const { userScene } = cloud.instance;
        const moleculeUid = cloud.instance.getMoleculeList()[0].uniqueId;
        const camera = { ...keyframe, quat: [0, 0, 0, -1] } as unknown as Keyframe;
        const spheres = () =>
            cloud.instance.representation.getList(moleculeUid).filter(representation => representation.style === "VdwSpheres");
        // Two keyframes taken from the screen: as loaded, then with spheres on one residue. The first is selected.
        const asLoaded = cloud.instance.representation.getList(moleculeUid).length;
        cloud.store.dispatch(appendKeyframe(keyframeFromScreen(camera, userScene.shownContent())));
        await cloud.instance.representation.create(moleculeUid, { representationStyle: "VdwSpheres", cid: "//A/10" });
        cloud.store.dispatch(appendKeyframe(keyframeFromScreen(camera, userScene.shownContent())));
        cloud.store.dispatch(selectKeyframe(0));
        const saved = state().movie.document;
        expect(saved.path.keyframes.map(each => each.look.sections.representations.length)).toEqual([asLoaded, asLoaded + 1]);

        // As the time capsule stores it (JSON) and as a session file (protobuf)
        const json = await saveSession();
        const session = await cloud.instance.getTimeCapsuleRef().current.fetchSession(true);
        const bytes = moorhensession.Session.encode(moorhensession.Session.fromObject(session)).finish();
        const loads = [
            () => loadSession(json),
            () =>
                MoorhenTimeCapsule.loadSessionFromArrayBuffer(
                    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
                    cloud.instance
                ),
        ];
        for (const load of loads) {
            // Another movie meanwhile: the session's replaces it
            cloud.store.dispatch(newMovie());
            cloud.store.dispatch(appendKeyframe(camera));
            expect(await load()).toBe(0);
            expect(state().movie.document).toEqual(saved);
            expect([state().movie.selected, state().movie.fileName]).toEqual([0, null]);

            // Its keyframes name the molecule by the uid the session restored it under: each is shown alone
            expect(cloud.instance.getMoleculeList()[0].uniqueId).toBe(moleculeUid);
            const { keyframes } = state().movie.document.path;
            expect(await userScene.showMovieStage(lookAt(keyframes, 0), "Movie")).toBe(true);
            expect(spheres()).toHaveLength(0);
            expect(await userScene.showMovieStage(lookAt(keyframes, 1), "Movie")).toBe(true);
            expect(spheres()).toHaveLength(1);
            expect(userScene.isMovieStageShown(lookAt(keyframes, 1), true)).toBe(true);
        }
    });

    test("is refused when its movie is in a format from a more recent Moorhen", async () => {
        cloud.store.dispatch(
            appendKeyframe(
                keyframeFromScreen({ ...keyframe, quat: [0, 0, 0, -1] } as unknown as Keyframe, cloud.instance.userScene.shownContent())
            )
        );
        const session = JSON.parse(await saveSession());
        const movieData = JSON.parse(session.movieData);
        expect(movieData.formatVersion).toBe(MOVIE_DATA_FORMAT_VERSION);
        const newer = { ...session, movieData: JSON.stringify({ ...movieData, formatVersion: MOVIE_DATA_FORMAT_VERSION + 1 }) };
        const moleculesBefore = state().molecules.moleculeList;

        expect(await loadSession(JSON.stringify(newer))).toBe(MoorhenTimeCapsule.NEWER_VERSION_STATUS);
        expect(state().molecules.moleculeList).toBe(moleculesBefore);
        expect(state().movie.document.path.keyframes).toHaveLength(1);
    });

    test("is refused while a movie plays, leaving everything as it was", async () => {
        const { userScene } = cloud.instance;
        const session = await saveSession();
        await userScene.create("Figure");
        cloud.store.dispatch(appendKeyframe(keyframe));
        cloud.store.dispatch(setMoviePlaying(true));
        const moleculesBefore = state().molecules.moleculeList;

        expect(await loadSession(session)).toBe(MoorhenTimeCapsule.MOVIE_PLAYING_STATUS);
        expect(state().molecules.moleculeList).toBe(moleculesBefore);
        expect(sceneNames()).toEqual(["General", "Model Building", "Figure"]);
        expect(state().movie.document.path.keyframes).toHaveLength(1);
        expect(cloud.instance.getTimeCapsuleRef().current.busy).toBe(false);
    });
});

describe("molecule visibility across scenes", () => {
    test("follows what each scene shows of the molecule (its eye button)", async () => {
        const { userScene } = cloud.instance;
        const [molecule] = cloud.instance.getMoleculeList();
        const shown = () => state().molecules.visibleMolecules.includes(molecule.molNo);
        expect(shown()).toBe(true);
        // Created as a copy of the current scene, and shown
        const hidden = await userScene.create("Hidden");
        setMoleculeVisible(molecule, false);
        expect(shown()).toBe(false);
        await userScene.select("General");
        expect(molecule.representations.some(representation => representation.visible)).toBe(true);
        expect(shown()).toBe(true);
        await userScene.select(hidden);
        expect(molecule.representations.some(representation => representation.visible)).toBe(false);
        expect(shown()).toBe(false);
    });
});

describe("molecule visibility across scenes, adaptive bonds", () => {
    test("a molecule drawn only with adaptive bonds stays shown", async () => {
        const { userScene } = cloud.instance;
        const [molecule] = cloud.instance.getMoleculeList();
        const shown = () => state().molecules.visibleMolecules.includes(molecule.molNo);
        // Nothing of it shown but its adaptive bonds (drawn around the view's centre, not a scene's representation)
        molecule.representations.forEach(representation => representation.hide());
        molecule.adaptativeBondsEnabled = true;
        const snapshotId = userScene.takeSnapshot("Adaptive");
        await userScene.select(snapshotId);
        expect(molecule.representations.some(representation => representation.visible)).toBe(false);
        expect(shown()).toBe(true);
    });
});

describe("copying a scene with its representations", () => {
    test("gives the target the source's representations, shown on its next visit", async () => {
        const { userScene } = cloud.instance;
        const defaultStyles = representationStyles();
        expect(defaultStyles.length).toBeGreaterThan(0);
        await userScene.select("Model Building");
        expect(representationStyles()).not.toEqual(defaultStyles);

        await userScene.select("General");
        expect(await userScene.copyFrom("Model Building", "General", true)).toBe(true);
        await userScene.select("Model Building");
        expect(representationStyles()).toEqual(defaultStyles);
    });
});

describe("switching between scenes that draw the same representations", () => {
    const shownRepresentations = () => [...state().molecules.customRepresentations];

    test("keeps them instead of rebuilding them, with the new scene's ids and order", async () => {
        const { userScene } = cloud.instance;
        const snapshotId = userScene.takeSnapshot("Same look");
        const snapshotIds = shownRepresentations().map(rep => rep.uniqueId);
        // Rebuilt from scratch: the same representations, with new ids
        expect(await userScene.reset("General", "default", true)).toBe(true);
        const rebuilt = shownRepresentations();
        expect(rebuilt.map(rep => rep.uniqueId)).not.toEqual(snapshotIds);
        expect(rebuilt.map(rep => rep.style).sort()).toEqual(representationStyles());

        await userScene.select(snapshotId);
        const shown = shownRepresentations();
        // The same objects (nothing rebuilt), now answering to the snapshot's ids
        expect(shown).toHaveLength(rebuilt.length);
        expect(shown.every(rep => rebuilt.includes(rep))).toBe(true);
        expect(shown.map(rep => rep.uniqueId)).toEqual(snapshotIds);
        expect(cloud.instance.getMoleculeList()[0].representations.filter(rep => rep.isCustom)).toHaveLength(shown.length);
    });

    test("keeps one that is only hidden or shown differently, and applies its visibility", async () => {
        const { userScene } = cloud.instance;
        const [first] = shownRepresentations();
        first.hide();
        const snapshotId = userScene.takeSnapshot("Hidden");
        await first.show();
        expect(first.visible).toBe(true);

        await userScene.select(snapshotId);
        const kept = shownRepresentations().find(rep => rep.uniqueId === first.uniqueId);
        expect(kept).toBe(first);
        expect(kept.visible).toBe(false);
    });

    test("rebuilds the ones that differ", async () => {
        const { userScene } = cloud.instance;
        const before = shownRepresentations();
        await userScene.select("Model Building");
        const after = shownRepresentations();
        expect(after.length).toBeGreaterThan(0);
        expect(after.some(rep => before.includes(rep))).toBe(false);
    });
});

describe("representations saved by a Moorhen older than some of their fields", () => {
    const shownRepresentations = () => [...state().molecules.customRepresentations];
    const ADDED_FIELDS = Object.keys(ADDED_BACKUP_FIELD_DEFAULTS);

    /**
     * The saved representations as that Moorhen wrote them: without the fields added since, and a worm's own
     * options without the ones added since
     */
    const asOlderMoorhen = (representations: { params: Record<string, unknown> }[]) => {
        for (const { params } of representations) {
            const ownWormOptions = params.wormOptions as { radiusSource: string } | null;
            for (const field of ADDED_FIELDS) delete params[field];
            if (ownWormOptions) params.wormOptions = { radiusSource: ownWormOptions.radiusSource };
        }
    };

    /** The defaults, a worm with its own options and spheres on one residue */
    const draw = async () => {
        const { representation } = cloud.instance;
        const moleculeUid = cloud.instance.getMoleculeList()[0].uniqueId;
        await representation.create(moleculeUid, { representationStyle: "Worm", wormOptions: { radiusSource: "uniform" } });
        await representation.create(moleculeUid, { representationStyle: "VdwSpheres", cid: "//A/10" });
    };

    test("are kept, not rebuilt, when a snapshot from the session shows them as they are", async () => {
        const { userScene } = cloud.instance;
        await draw();
        const snapshotId = userScene.takeSnapshot("Same look");
        const session = JSON.parse(await saveSession());
        const sceneData = JSON.parse(session.sceneData);
        for (const entry of [...sceneData.scenes, ...sceneData.snapshots]) asOlderMoorhen(entry.sections?.representations ?? []);
        session.sceneData = JSON.stringify(sceneData);
        expect(session.sceneData).not.toContain("viewDependentTransparency");

        expect(await loadSession(JSON.stringify(session))).toBe(0);
        const loaded = shownRepresentations();
        expect(loaded.map(rep => rep.style)).toEqual(expect.arrayContaining(["Worm", "VdwSpheres"]));

        expect(await userScene.select(snapshotId)).toBe(true);
        const shown = shownRepresentations();
        expect(shown).toHaveLength(loaded.length);
        expect(shown.every(rep => loaded.includes(rep))).toBe(true);
        // And back to the scene, itself read from the session
        expect(await userScene.select("General")).toBe(true);
        expect(shownRepresentations().every(rep => loaded.includes(rep))).toBe(true);
        expect(shownRepresentations()).toHaveLength(loaded.length);
    });

    test("are kept when a movie keyframe shows them, which no file reader filled in", async () => {
        const { userScene } = cloud.instance;
        await draw();
        const look = structuredClone(userScene.shownContent());
        asOlderMoorhen(look.sections.representations as never);
        expect(look.sections.representations[0].params).not.toHaveProperty("viewDependentTransparency");
        const before = shownRepresentations();

        expect(await userScene.showMovieStage(look, "Movie")).toBe(true);
        const shown = shownRepresentations();
        expect(shown).toHaveLength(before.length);
        expect(shown.every(rep => before.includes(rep))).toBe(true);
        expect(userScene.isMovieStageShown(look, true)).toBe(true);
    });

    test("when rebuilt, say for each of those fields the default it is counted as", async () => {
        const { representation } = cloud.instance;
        const moleculeUid = cloud.instance.getMoleculeList()[0].uniqueId;
        await draw();
        for (const shown of shownRepresentations()) {
            const older = Object.fromEntries(Object.entries(shown.backup()).filter(([field]) => !ADDED_FIELDS.includes(field)));
            const uid = await representation.create(moleculeUid, { ...older, uniqueId: undefined } as never);
            const rebuilt = shownRepresentations()
                .find(rep => rep.uniqueId === uid)
                .backup();
            expect(Object.fromEntries(ADDED_FIELDS.map(field => [field, rebuilt[field]]))).toEqual(ADDED_BACKUP_FIELD_DEFAULTS);
        }
    });
});

describe("default colour rules of a molecule", () => {
    const molecule = () => cloud.instance.getMoleculeList()[0];
    const rulesOf = () => JSON.stringify(molecule().defaultColourRules.map(rule => [rule.ruleType, rule.cid, rule.color]));
    /** As the colour rules card does: one red rule for the whole molecule */
    const colourRed = () => {
        const rule = new ColourRule("molecule", "/*/*/*/*", "#ff0000", cloud.instance.commandCentre, false);
        rule.setParentMolecule(molecule());
        molecule().defaultColourRules = [rule];
    };
    const defaultColoured = () => state().molecules.customRepresentations.filter(rep => rep.useDefaultColourRules);

    test("belong to the scene: each scene shows its own", async () => {
        const { userScene } = cloud.instance;
        const defaultRules = rulesOf();
        await userScene.select("Model Building");
        colourRed();
        const redRules = rulesOf();
        expect(redRules).not.toBe(defaultRules);

        await userScene.select("General");
        expect(rulesOf()).toBe(defaultRules);
        await userScene.select("Model Building");
        expect(rulesOf()).toBe(redRules);
    });

    test("rebuild the representations that use them when they change, and only then", async () => {
        const { userScene } = cloud.instance;
        expect(defaultColoured().length).toBeGreaterThan(0);
        const sameColours = userScene.takeSnapshot("Same colours");
        colourRed();
        const redSnapshot = userScene.takeSnapshot("Red");
        const red = defaultColoured();

        // Other colours: rebuilt, both ways
        await userScene.select(sameColours);
        const plain = defaultColoured();
        expect(plain.length).toBeGreaterThan(0);
        expect(plain.some(rep => red.includes(rep))).toBe(false);
        await userScene.select(redSnapshot);
        expect(rulesOf()).toContain("#ff0000");
        const redAgain = defaultColoured();
        expect(redAgain.length).toBeGreaterThan(0);
        expect(redAgain.some(rep => plain.includes(rep))).toBe(false);

        // The same colours (the snapshot selected again): kept, the same objects
        await userScene.select(redSnapshot);
        expect(defaultColoured().every(rep => redAgain.includes(rep))).toBe(true);
    });

    test("are saved with the scenes in a session", async () => {
        const { userScene } = cloud.instance;
        const defaultRules = rulesOf();
        await userScene.select("Model Building");
        colourRed();
        const redRules = rulesOf();
        await userScene.select("General");
        const session = await saveSession();

        userScene.resetForLegacySession();
        expect(await loadSession(session)).toBe(0);
        expect(rulesOf()).toBe(defaultRules);
        await userScene.select("Model Building");
        expect(rulesOf()).toBe(redRules);
    });

    test("are kept when a scene is reset with its representations", async () => {
        const { userScene } = cloud.instance;
        colourRed();
        const redRules = rulesOf();
        expect(await userScene.reset("General", "default", true)).toBe(true);
        expect(rulesOf()).toBe(redRules);
        // Also for a scene that is not shown: its colours come back with it
        await userScene.select("Model Building");
        expect(await userScene.reset("General", "default", true)).toBe(true);
        await userScene.select("General");
        expect(rulesOf()).toBe(redRules);
    });
});

describe("the model shown by a representation of a multi-model molecule", () => {
    test("is read from and written to the first component of its CID", () => {
        expect(cidModel("/2/A/10-20/*")).toBe(2);
        expect(cidModel("/*/*/*/*:*")).toBeNull();
        expect(cidModel("//A/")).toBeNull();
        expect(cidModel("/0/*/*/*:*")).toBeNull();
        expect(withCidModel("/*/*/*/*:*", 2)).toBe("/2/*/*/*:*");
        expect(withCidModel("//A/*/", 3)).toBe("/3/A/*/");
        expect(withCidModel("/2/*/*/*:*", 0)).toBe("/*/*/*/*:*");
    });

    test("is kept when the representation is rebuilt from its scene", async () => {
        const { userScene, representation } = cloud.instance;
        const [loaded] = await cloud.instance.files.loadFiles({ url: jobUrl("two-models.pdb"), filename: "two-models.pdb" }, "cloud");
        const molecule = cloud.instance.getMolecule(loaded.uniqueID);
        expect(molecule.numberOfModels).toBe(2);
        const uid = await representation.create(molecule.uniqueId, { representationStyle: "CBs" });
        const shownModel = () => representation.getList(molecule.uniqueId).find(rep => rep.uniqueId === uid)?.cid;
        representation
            .getList(molecule.uniqueId)
            .find(rep => rep.uniqueId === uid)
            .setShownMultimodel(2);
        expect(cidModel(shownModel())).toBe(2);

        // Model Building shows other representations: back in General, this one is rebuilt
        await userScene.select("Model Building");
        await userScene.select("General");
        expect(cidModel(shownModel())).toBe(2);
    });
});

describe("a kept representation", () => {
    const shownRepresentations = () => [...state().molecules.customRepresentations];
    /** A stand-in display buffer (no WebGL here): only the fade a movie sets on it */
    const fadedBuffer = (alphaMultiplier: number) => ({
        alphaMultiplier,
        transparent: true,
        customColour: null as number[] | null,
        visible: true,
        setAlphaMultiplier(value: number) {
            this.alphaMultiplier = value;
            this.transparent = value < 0.99;
        },
    });

    test("loses a movie fade, back to its own opacity", async () => {
        const { userScene } = cloud.instance;
        const [solid, seeThrough] = shownRepresentations();
        seeThrough.nonCustomOpacity = 0.5;
        const snapshotId = userScene.takeSnapshot("Before the movie");
        const solidBuffer = fadedBuffer(0.2);
        const seeThroughBuffer = fadedBuffer(0.2);
        solid.buffers = [solidBuffer] as any;
        seeThrough.buffers = [seeThroughBuffer] as any;

        await userScene.select(snapshotId);
        expect(shownRepresentations()).toContain(solid);
        expect(solidBuffer.alphaMultiplier).toBe(1);
        expect(solidBuffer.transparent).toBe(false);
        expect(seeThroughBuffer.alphaMultiplier).toBe(1);
        expect(seeThroughBuffer.transparent).toBe(true);
    });

    test("takes the scene's place in the store and in the molecule's own list", async () => {
        const { userScene, representation } = cloud.instance;
        const molecule = cloud.instance.getMoleculeList()[0];
        const snapshotId = userScene.takeSnapshot("In order");
        const sceneOrder = shownRepresentations().map(rep => rep.style);
        // The same first representation, made again: now last
        const [first] = shownRepresentations();
        const { uniqueId: _uniqueId, ...params } = structuredClone(first.backup());
        await representation.delete(first.uniqueId);
        await representation.create(molecule.uniqueId, params as Parameters<typeof representation.create>[1]);
        expect(shownRepresentations().map(rep => rep.style)).not.toEqual(sceneOrder);

        await userScene.select(snapshotId);
        expect(shownRepresentations().map(rep => rep.style)).toEqual(sceneOrder);
        expect(molecule.representations.filter(rep => rep.isCustom).map(rep => rep.style)).toEqual(sceneOrder);
    });

    test("is never left drawn but out of the store when a rebuild fails", async () => {
        const { userScene, representation } = cloud.instance;
        const molecule = cloud.instance.getMoleculeList()[0];
        const [first, second] = shownRepresentations();
        const snapshotId = userScene.takeSnapshot("Two");
        // Now: the second, then another one. The snapshot rebuilds the first, then keeps the second
        await representation.delete(first.uniqueId);
        await representation.create(molecule.uniqueId, { representationStyle: "CAs" });
        const create = jest.spyOn(MoleculeRepresentation, "create").mockRejectedValue(new Error("rebuild failed"));
        try {
            await userScene.select(snapshotId);
        } finally {
            create.mockRestore();
        }
        const inStore = shownRepresentations();
        expect(inStore).toContain(second);
        for (const rep of molecule.representations.filter(rep => rep.isCustom)) expect(inStore).toContain(rep);
        expect(userScene.isBusy).toBe(false);
    });

    test("showing a scene, even the shown snapshot again, counts for what reads per-scene state once", async () => {
        const { userScene } = cloud.instance;
        const revision = () => state().userScenes.shownRevision;
        const snapshotId = userScene.takeSnapshot();
        const before = revision();
        await userScene.select(snapshotId);
        await userScene.select(snapshotId);
        expect(revision()).toBe(before + 2);
        await userScene.select("General");
        await userScene.reset("General", "default", true);
        expect(revision()).toBe(before + 4);
    });
});

describe("reading scenes from a file", () => {
    test("drops default colour rules that could not be applied", () => {
        const valid = { ruleType: "molecule", cid: "/*/*/*/*", color: "#ff0000", isMultiColourRule: false, args: [] };
        const [scene] = readSceneList(
            [
                {
                    id: "custom-1",
                    name: "From a file",
                    sections: {
                        representations: [],
                        sceneSettings: {},
                        moleculeDefaults: {
                            good: { colourRules: [valid] },
                            coot: { colourRules: null },
                            noColour: { colourRules: [{ ruleType: "molecule", cid: "/*" }] },
                            multiWithoutData: { colourRules: [{ ...valid, isMultiColourRule: true, args: [] }] },
                            notAList: { colourRules: "red" },
                        },
                    },
                },
            ],
            () => true
        );
        expect(Object.keys(scene.content.sections.moleculeDefaults).sort()).toEqual(["coot", "good"]);
    });
});

describe("vectors and 3D shapes", () => {
    const vectorIds = () => state().vectors.vectorsList.map(vector => vector.uniqueId);
    const objectIds = () => state().threeDObjects.objects.map(object => object.uniqueId);

    test("belong to the scene: each scene shows its own", async () => {
        const { userScene, vectors, object } = cloud.instance;
        const arrow = vectors.create({ xTo: 10 });
        const sphere = object.create({ type: "sphere", origin: [0, 0, 0], radius: 2 });
        expect(vectorIds()).toEqual([arrow]);
        expect(objectIds()).toEqual([sphere]);

        // Model Building, never shown: starts with what is shown, then lives on its own
        await userScene.select("Model Building");
        expect(vectorIds()).toEqual([arrow]);
        vectors.delete(arrow);
        const cube = object.create({ type: "cube", origin: [5, 5, 5] });

        await userScene.select("General");
        expect(vectorIds()).toEqual([arrow]);
        expect(objectIds()).toEqual([sphere]);
        await userScene.select("Model Building");
        expect(vectorIds()).toEqual([]);
        expect(objectIds()).toEqual([sphere, cube]);
    });

    test("an edited one comes back as it was edited, and a list shown unchanged is not replaced", async () => {
        const { userScene, vectors } = cloud.instance;
        const arrow = vectors.create({ xTo: 10 });
        vectors.edit(arrow, { xTo: 20 });
        const snapshotId = userScene.takeSnapshot();
        const shownList = state().vectors.vectorsList;

        await userScene.select(snapshotId);
        expect(state().vectors.vectorsList).toBe(shownList);
        vectors.edit(arrow, { xTo: 30 });
        await userScene.select(snapshotId);
        expect(vectors.get(arrow).xTo).toBe(20);
    });

    test("deselect a shape the new scene does not have", async () => {
        const { userScene, object } = cloud.instance;
        const snapshotId = userScene.takeSnapshot("Empty");
        const sphere = object.create({ type: "sphere", origin: [0, 0, 0], radius: 2 });
        cloud.store.dispatch(setSelectedThreeDObject(sphere));

        await userScene.select(snapshotId);
        expect(objectIds()).toEqual([]);
        expect(state().generalStates.selectedThreeDObjectId).toBeNull();
    });

    test("a draft or an angle arc is not the scene's: neither recorded, nor taken away by a switch", async () => {
        const { userScene, object } = cloud.instance;
        const sphere = object.create({ type: "sphere", origin: [0, 0, 0], radius: 2 });
        const draft = { ...newCubeObject(), tags: { source: "draft" } };
        const arc = { ...newArcObject(), tags: { source: "vector-angle" } };
        cloud.store.dispatch(addObject(draft));
        cloud.store.dispatch(addObject(arc));

        const snapshotId = userScene.takeSnapshot("With a draft");
        const recorded = state().userScenes.snapshots.find(entry => entry.id === snapshotId);
        expect(recorded.content.sections.threeDObjects.map(o => o.uniqueId)).toEqual([sphere]);

        object.delete(sphere);
        await userScene.select(snapshotId);
        expect(objectIds()).toEqual([sphere, draft.uniqueId, arc.uniqueId]);
    });

    test("a draft annotation is not the scene's either: not recorded, and kept through a switch", async () => {
        const { userScene } = cloud.instance;
        const kept = newAnnotation({ text: "kept" });
        const draft = newAnnotation({ text: "half made", tags: { source: "draft" } });
        cloud.store.dispatch(addAnnotation(kept));
        cloud.store.dispatch(addAnnotation(draft));

        const snapshotId = userScene.takeSnapshot("With a draft annotation");
        const recorded = state().userScenes.snapshots.find(entry => entry.id === snapshotId);
        expect(recorded.content.sections.annotations.map(a => a.uniqueId)).toEqual([kept.uniqueId]);

        cloud.store.dispatch(removeAnnotationById(kept.uniqueId));
        await userScene.select(snapshotId);
        expect(state().annotations.annotationsList.map(a => a.uniqueId)).toEqual([kept.uniqueId, draft.uniqueId]);
    });

    test("are saved with the scenes in a session", async () => {
        const { userScene, vectors, object } = cloud.instance;
        await userScene.select("Model Building");
        const arrow = vectors.create({ xTo: 10 });
        const sphere = object.create({ type: "sphere", origin: [0, 0, 0], radius: 2 });
        await userScene.select("General");
        const session = await saveSession();

        userScene.resetForLegacySession();
        expect(await loadSession(session)).toBe(0);
        expect(vectorIds()).toEqual([]);
        await userScene.select("Model Building");
        expect(vectorIds()).toEqual([arrow]);
        expect(objectIds()).toEqual([sphere]);
    });
});

describe("maps", () => {
    // The map representation records (.roadmaps/map-display.md): the scene's `maps` section
    const loadMaps = async () =>
        (
            await cloud.instance.files.loadMtz(jobUrl("5a3h_sigmaa.mtz"), [
                { name: "map", columns: { F: "FWT", PHI: "PHWT" } },
                { name: "diff-map", columns: { F: "DELFWT", PHI: "PHDELWT" }, isDifference: true },
            ])
        ).map(result => result.uniqueID);
    const recordOf = (mapUid: string) => selectPrimaryMapRepresentation(state(), mapUid);
    const change = (mapUid: string, changes: Parameters<typeof setPrimaryMapRepresentation>[0]["changes"]) =>
        cloud.store.dispatch(setPrimaryMapRepresentation({ mapUid, changes }));

    test("belong to the scene: each scene shows them its own way", async () => {
        const { userScene } = cloud.instance;
        const [mapUid] = await loadMaps();
        const shownInGeneral = recordOf(mapUid);

        // Model Building, never shown: starts with what is shown, then lives on its own
        await userScene.select("Model Building");
        expect(recordOf(mapUid)).toEqual(shownInGeneral);
        change(mapUid, { style: "solid", contourLevel: shownInGeneral.contourLevel * 2 });
        cloud.store.dispatch(setPrimaryMapRepresentationAlpha({ mapUid, alpha: 0.4 }));

        await userScene.select("General");
        expect(recordOf(mapUid)).toEqual(shownInGeneral);
        await userScene.select("Model Building");
        expect(recordOf(mapUid)).toMatchObject({ style: "solid", contourLevel: shownInGeneral.contourLevel * 2 });
        expect(currentAlpha(recordOf(mapUid))).toBe(0.4);
    });

    test("a map shown as the scene shows it is not redrawn", async () => {
        const { userScene } = cloud.instance;
        await loadMaps();
        const snapshotId = userScene.takeSnapshot();
        const shown = state().mapRepresentations.representations;
        await userScene.select(snapshotId);
        expect(state().mapRepresentations.representations).toBe(shown);
    });

    test("a map loaded after the scene was saved keeps its own display there", async () => {
        const { userScene } = cloud.instance;
        const before = userScene.takeSnapshot("Before the maps");
        const [mapUid] = await loadMaps();
        change(mapUid, { contourLevel: 0.123 });
        await userScene.select(before);
        expect(recordOf(mapUid).contourLevel).toBe(0.123);
    });

    test("are saved with the scenes in a session: opacity per style, radius per draw mode, colouring map, slice", async () => {
        const { userScene } = cloud.instance;
        const [mapUid, diffUid] = await loadMaps();
        const gradient: [number, [number, number, number]][] = [
            [0, [255, 0, 0]],
            [1, [0, 0, 255]],
        ];
        change(mapUid, {
            alpha: { lines: 0.3, solid: 0.6, "lit-lines": 0.9 },
            radius: { local: 17, full: 33 },
            colourByMap: { mapUid: diffUid, min: -0.4, max: 0.4, gradient },
            slice: {
                origin: [1, 2, 3],
                orientation: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
                nodalLines: true,
                contourSpacing: "geometric",
            },
        });
        await userScene.select("Model Building");
        change(diffUid, { visible: false });
        const saved = { map: recordOf(mapUid), diff: recordOf(diffUid) };
        // With the map data (the default session leaves it out), as a protobuf file: JSON cannot carry it
        const session = await cloud.instance.getTimeCapsuleRef().current.fetchSession(true);
        const bytes = moorhensession.Session.encode(moorhensession.Session.fromObject(session)).finish();

        expect(
            await MoorhenTimeCapsule.loadSessionFromArrayBuffer(
                bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
                cloud.instance
            )
        ).toBe(0);
        // The shown scene's maps as they were, ids and all; the other scene's when it is shown
        expect(recordOf(mapUid)).toEqual(saved.map);
        expect(recordOf(diffUid)).toEqual(saved.diff);
        await userScene.select("General");
        expect(recordOf(diffUid).visible).toBe(true);
    });

    test("a scene showing a map that is not loaded says so", async () => {
        const { userScene } = cloud.instance;
        const [mapUid] = await loadMaps();
        const snapshotId = userScene.takeSnapshot("With the maps");
        // As the map card's delete does
        const map = cloud.instance.getMap(mapUid);
        await map.delete();
        cloud.store.dispatch(removeMap(map));
        await userScene.select(snapshotId);
        expect(state().snackBars.some(snackbar => /maps that are not loaded: map\b/.test(snackbar.message))).toBe(true);
    });
});

describe("a session with a molecule without default colour rules", () => {
    // A session file (protobuf) does not write an empty list, so the field comes back absent. Loading
    // used to stop at that molecule (a docked ligand, LTR_model2.pb), leaving no molecule loaded.
    test("loads, the molecule with no rules", async () => {
        const session = JSON.parse(await saveSession());
        delete session.moleculeData[0].defaultColourRules;
        // As LTR_model2.pb: no scenes (they would bring the rules back from the shown scene)
        delete session.sceneData;
        expect(await loadSession(JSON.stringify(session))).toBe(0);
        const [molecule] = cloud.instance.getMoleculeList();
        expect(molecule.defaultColourRules).toEqual([]);
        expect(representationStyles().length).toBeGreaterThan(0);
    });
});

describe("a session saved by Moorhen 1.0.1, before scenes", () => {
    // tests/test_data/session/1.0.1-no-maps.pb, as 1.0.1 wrote it but without its two maps
    const SESSION_MOLECULE_UID = "d2216c9c-ef0d-48f7-9b71-e38b92349348";

    test("becomes the General scene, replacing the scenes there were", async () => {
        const { userScene } = cloud.instance;
        await userScene.create("Figure");
        userScene.takeSnapshot();
        await userScene.select("Model Building");

        const file = readTestData("session/1.0.1-no-maps.pb", null) as Buffer;
        const buffer = file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer;
        expect(await MoorhenTimeCapsule.loadSessionFromArrayBuffer(buffer, cloud.instance)).toBe(0);

        expect(sceneNames()).toEqual(["General", "Model Building"]);
        expect(state().userScenes.snapshots).toEqual([]);
        expect(userScene.selected).toBe("General");
        // Older sessions do not carry the default style: it is kept, like the other settings they lack
        expect(cloud.instance.representation.defaultStyle).toBe("CBs");
        expect(cloud.instance.getMoleculeList().map(molecule => molecule.uniqueId)).toEqual([SESSION_MOLECULE_UID]);
        expect(representationStyles()).toEqual(["CBs", "CRs"]);
        expect(state().vectors.vectorsList).toHaveLength(2);
        // The session's own view, not the General preset
        expect(state().sceneSettings.zoom).toBeCloseTo(0.2661, 3);
    });
});
