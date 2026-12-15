/**
 * What can be done at a blob of density with no model in it: put something there.
 *
 * Everything here acts at the blob, not at the centre of the view as the same actions do from
 * the menus. A single atom (a water, an ion) goes on the peak of density that was clicked; a
 * molecule goes at the centre of the blob.
 *
 * The items do not move with the size of the blob - a direction learnt stays learnt - so a blob
 * the size of a water still offers a ligand. Its size is said in the hub instead.
 */
import { enqueueSnackbar, setOrigin, showModal, triggerUpdate } from "@/store";
import { modalKeys } from "@/utils/enums";
import { ResidueCodePanel } from "../panels";
import type { BlobTarget, RadialEnv, RadialGroup, RadialItem, RadialMenuModel } from "../types";

/** What "Add simple" offers after water, most used first (menu-item/AddSimple.tsx). */
const SIMPLE_TYPES = [
    "SO4",
    "PO4",
    "GOL",
    "EDO",
    "CIT",
    "NA",
    "K",
    "MG",
    "CA",
    "MN",
    "FE",
    "CO",
    "NI",
    "CU",
    "ZN",
    "CL",
    "BR",
    "IOD",
    "XE",
];

/** The codes above that are one atom: they go on the peak, not at the centre of the blob. */
const SINGLE_ATOMS = new Set(["HOH", "NA", "K", "MG", "CA", "MN", "FE", "CO", "NI", "CU", "ZN", "CL", "BR", "IOD", "XE"]);

const centreOn = (target: BlobTarget, env: RadialEnv) => {
    const [x, y, z] = target.position;
    // The scene origin is the view centre negated
    env.dispatch(setOrigin([-x, -y, -z]));
};

/** Put a monomer at the blob, in the model nearest it. */
const addHere = async (target: BlobTarget, env: RadialEnv, code: string): Promise<void> => {
    const molecule = target.molecule;
    if (!molecule) return;
    const atomsBefore = await molecule.getNumberOfAtoms();
    await molecule.addLigandOfType(code, -999999, SINGLE_ATOMS.has(code) ? target.peak : target.position);
    env.dispatch(triggerUpdate(molecule.molNo));
    // addLigandOfType says nothing when Coot has no dictionary for the code and none is found
    if ((await molecule.getNumberOfAtoms()) === atomsBefore) {
        env.dispatch(enqueueSnackbar({ message: `Could not add ${code}: no dictionary for it?`, variant: "warning" }));
    }
};

const addItem = (target: BlobTarget, code: string, label: string, hint: string): RadialItem => ({
    id: `addSimple.${code}`,
    label,
    hint,
    icon: { text: code },
    run: env => addHere(target, env, code),
});

export const blobModel = (target: BlobTarget): RadialMenuModel => {
    const centre: RadialItem = {
        id: "blobCentre",
        label: "Centre here",
        hint: "Centre the view on this density",
        icon: { svg: "MatSymMyLocation" },
        run: env => centreOn(target, env),
    };

    const volume = target.volume === null ? "unbuilt" : `${target.volume < 10 ? target.volume.toFixed(1) : target.volume.toFixed(0)} Å³`;
    // Said after the volume: what the blob is a blob of, when it is not simply the contour clicked
    const subtitle = target.differenceMap ? `${volume} · diff` : target.joined && target.volume !== null ? `${volume} · joined` : volume;

    // A difference map's negative density: nothing is missing here, there is only somewhere to look
    if (target.sign === -1 || !target.molecule) {
        return {
            title: target.sign === -1 ? "Negative density" : "Density",
            subtitle,
            slotSet: "blob",
            groups: [{ direction: "top", label: "View", items: [centre] }],
            defaultSlots: [],
        };
    }

    const fitLigand: RadialItem = {
        id: "fitLigand",
        label: "Fit ligand…",
        hint: "Centre here and choose a ligand to fit into this density",
        icon: { svg: "ligand" },
        run: env => {
            // The dialog fits "right here": at the centre of the view, into this density's map and
            // for the model next to it
            centreOn(target, env);
            env.dispatch(
                showModal({
                    key: modalKeys.FIT_LIGAND,
                    modalProps: { mapMolNo: target.map.molNo, ...(target.molecule ? { moleculeMolNo: target.molecule.molNo } : {}) },
                })
            );
        },
    };

    const addSimple: RadialItem = {
        id: "addSimple",
        label: "Add…",
        hint: "Add a small molecule or an ion here",
        icon: { svg: "MatSymAdd" },
        children: [
            ...SIMPLE_TYPES.map(code => addItem(target, code, code, `Add ${code} here`)),
            {
                id: "addSimple.other",
                label: "Other…",
                hint: "Add a monomer by a code you type",
                icon: { text: "…" },
                keepOpen: true,
                run: env => {
                    env.openPanel(
                        <ResidueCodePanel
                            action="Add"
                            placeholder="e.g. ACT"
                            onSubmit={code => addHere(target, env, code)}
                            close={env.close}
                        />
                    );
                },
            },
        ],
    };

    const groups: RadialGroup[] = [
        { direction: "top", label: "Fit", items: [fitLigand] },
        { direction: "right", label: "Add", items: [addItem(target, "HOH", "Add water", "Add a water here"), addSimple] },
        { direction: "left", label: "View", items: [centre] },
    ];

    return {
        title: "Density",
        subtitle,
        slotSet: "blob",
        groups,
        defaultSlots: ["fitLigand", "addSimple.HOH", "blobCentre"],
    };
};
