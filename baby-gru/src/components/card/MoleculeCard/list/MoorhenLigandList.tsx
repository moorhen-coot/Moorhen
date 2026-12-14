
import { useSelector } from "react-redux";
import { useEffect, useId, useState } from "react";
import { MoorhenStack } from "@/components/interface-base";
import { useMoorhenInstance } from "../../../../InstanceManager";
import { LatestRun } from "../../../../InstanceManager/CommandCentre/LatestRun";
import { moorhen } from "../../../../types/moorhen";
import { LigandInfo } from "../../../../utils/MoorhenMolecule";
import { MoorhenLigandCard } from "../../MoorhenLigandCard";
import { MoorhenLinearProgress } from "@/components/icons/MoorhenLinearProgress";

export const MoorhenLigandList = (props: {
    setBusy?: React.Dispatch<React.SetStateAction<boolean>>;
    commandCentre: React.RefObject<moorhen.CommandCentre>;
    molecule: moorhen.Molecule;
    height?: number | string;
}) => {
    const updateMolNo = useSelector((state: moorhen.State) => state.moleculeMapUpdate.moleculeUpdate.molNo);
    const updateSwitch = useSelector((state: moorhen.State) => state.moleculeMapUpdate.moleculeUpdate.switch);
    const moorhenInstance = useMoorhenInstance();

    const [ligandList, setLigandList] = useState<LigandInfo[]>(null);
    // Re-listed after every edit of the molecule: only the latest listing is wanted, one LatestRun per list
    const instanceId = useId();
    const [listRun] = useState(() => new LatestRun(`ligand-list:${instanceId}`));

    async function updateLigandList() {
        props.setBusy?.(true);
        await listRun.run(async options => {
            if (props.molecule.gemmiStructure === null || props.molecule.gemmiStructureStale || props.molecule.ligands === null) {
                await props.molecule.updateAtoms();
            }
            if (props.molecule.gemmiStructure === null || props.molecule.ligands === null) {
                return;
            }

            const ligandList: LigandInfo[] = [];

            for (const ligand of props.molecule.ligands) {
                const svg = await props.molecule.getLigandSVG(ligand.resName, true);
                const chemCompInfo = await moorhenInstance.workerCommand.get_gphl_chem_comp_info(ligand.resName, props.molecule.molNo, options);
                const smiles = await moorhenInstance.workerCommand.get_SMILES_for_residue_type(ligand.resName, props.molecule.molNo, options);
                const flev_svg = await props.molecule.getFLEVSVG(ligand.cid);

                ligandList.push({
                    svg,
                    smiles,
                    chem_comp_info: chemCompInfo,
                    flev_svg,
                    ...ligand,
                });
                // console.log('Ligand gphl :', chemCompInfo);
            }

            setLigandList(ligandList);
            props.setBusy?.(false);
        });
    }

    useEffect(() => {
        updateLigandList();
    }, [updateSwitch]);

    return (
        <>
            {ligandList === null ? (
                <MoorhenLinearProgress />
            ) : ligandList.length > 0 ? (
                <MoorhenStack>
                    {ligandList.map(ligand => {
                        return (
                            <MoorhenLigandCard key={`${ligand.cid}-${props.molecule.molNo}`} ligand={ligand} molecule={props.molecule} />
                        );
                    })}
                </MoorhenStack>
            ) : (
                <div>
                    <b>No ligands</b>
                </div>
            )}
        </>
    );
};
