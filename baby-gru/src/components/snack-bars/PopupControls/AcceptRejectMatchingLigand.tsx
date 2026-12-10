import { useDispatch, useSelector } from "react-redux";
import { useCallback, useEffect, useRef } from "react";
import { MoorhenButton } from "@/components/inputs/MoorhenButton/MoorhenButton";
import { enqueueSnackbar } from "@/store";
import { useMoorhenInstance } from "../../../InstanceManager";
import { CootCommandError } from "@/InstanceManager/CommandCentre/CootCommandError";
import { setShownControl } from "../../../store/globalUISlice";
import { triggerUpdate } from "../../../store/moleculeMapUpdateSlice";
import { moorhen } from "../../../types/moorhen";
import { MoorhenStack } from "../../interface-base";

export const AcceptRejectMatchingLigand = () => {
    const copyMovingMoleculeRef = useRef<moorhen.Molecule | null>(null);

    const dispatch = useDispatch();
    const moorhenInstance = useMoorhenInstance();

    const isDark = useSelector((state: moorhen.State) => state.sceneSettings.isDark);
    const molecules = useSelector((state: moorhen.State) => state.molecules.moleculeList);
    const props = useSelector((state: moorhen.State) => state.globalUI.shownControl?.payload) as {
        movingMolNo: number;
        refMolNo: number;
        movingLigandCid: string;
        refLigandCid: string;
    };
    console.log("props", props);

    const matchLigands = useCallback(async () => {
        const movingMolecule = molecules.find(molecule => molecule.molNo === props.movingMolNo);
        const referenceMolecule = molecules.find(molecule => molecule.molNo === props.refMolNo);

        if (!movingMolecule || !referenceMolecule) {
            return;
        }

        copyMovingMoleculeRef.current = await movingMolecule.copyFragmentUsingCid(props.movingLigandCid, false);

        let matched = false;
        try {
            matched = await moorhenInstance.workerCommand.match_ligand_torsions_and_position_using_cid(
                copyMovingMoleculeRef.current.molNo,
                referenceMolecule.molNo,
                props.refLigandCid
            );
        } catch (err) {
            if (!(err instanceof CootCommandError)) throw err;
            console.warn(err);
        }

        console.log("match result", matched);
        if (matched) {
            copyMovingMoleculeRef.current.setAtomsDirty(true);
            await copyMovingMoleculeRef.current.fetchIfDirtyAndDraw("ligands");
            await copyMovingMoleculeRef.current.centreOn("/*/*/*/*", true, true);
        } else {
            await copyMovingMoleculeRef.current.delete(true);
            dispatch(enqueueSnackbar({ message: `Failed to match ligands`, variant: "warning" }));
            dispatch(setShownControl(null));
        }
    }, [molecules]);

    useEffect(() => {
        matchLigands();
    }, []);

    const exit = useCallback(async (acceptTransform: boolean = false) => {
        if (!copyMovingMoleculeRef.current) {
            return;
        }

        const movingMolecule = molecules.find(molecule => molecule.molNo === props.movingMolNo);
        const referenceMolecule = molecules.find(molecule => molecule.molNo === props.refMolNo);

        if (!movingMolecule || !referenceMolecule) {
            return;
        }

        if (acceptTransform) {
            await referenceMolecule.deleteCid(props.refLigandCid, false);
            await referenceMolecule.mergeMolecules([copyMovingMoleculeRef.current], false);
            referenceMolecule.setAtomsDirty(true);
            await copyMovingMoleculeRef.current.delete();
            await referenceMolecule.redraw();
            dispatch(triggerUpdate(props.refMolNo));
        } else {
            await copyMovingMoleculeRef.current.delete();
        }

        await moorhenInstance.workerCommand.end_delete_closed_molecules();

        dispatch(setShownControl(null));
    }, []);

    return (
        <MoorhenStack align="center" justify="center">
            <div>
                <span>Replace ligand?</span>
            </div>
            <div>
                <MoorhenButton
                    type="icon-only"
                    onClick={async () => {
                        await exit(true);
                    }}
                    icon="MatSymCheck"
                ></MoorhenButton>
                <MoorhenButton
                    type="icon-only"
                    icon="MatSymClose"
                    onClick={async () => {
                        await exit();
                    }}
                ></MoorhenButton>
            </div>
        </MoorhenStack>
    );
};
