import { useCallback, useEffect, useRef, useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import { enqueueSnackbar } from "@/store";
import { moorhen } from "../../types/moorhen";
import { MoorhenContextButtonBase, ContextButtonProps } from "./MoorhenContextButtonBase";
import { useMoorhenInstance } from "@/hooks";
import { MoorhenTextInput } from "../inputs";
import {
    MUTATE_OTHER,
    PROTEIN_MUTATE_TYPES,
    ResidueKind,
    cootAtomCid,
    mutateOptionsForKind,
    residueKindFromAtoms,
    residueKindFromName,
} from "../../utils/residueKinds";

/** The saved default choice for each list (amino acids, DNA, RNA) */
const DEFAULT_SETTING_KEYS: Partial<Record<ResidueKind, "mutate" | "mutateDNA" | "mutateRNA">> = {
    protein: "mutate",
    dna: "mutateDNA",
    rna: "mutateRNA",
};

/**
 * Mutate a residue. The list depends on the residue clicked: amino acids (Coot's mutate(): the 20
 * and MSE, or a typed residue code via replace_residue(), which needs that code's dictionary),
 * DNA or RNA bases (Coot's mutate_base(), which keeps the sugar-phosphate backbone and fits the
 * new base onto the old one's ring). Water and ligands cannot be mutated.
 */
export const MoorhenMutateButton = (props: ContextButtonProps) => {
    const activeMap = useSelector((state: moorhen.State) => state.generalStates.activeMap);
    const moorhenInstance = useMoorhenInstance();
    const dispatch = useDispatch();

    const { chosenAtom, selectedMolecule } = props;

    // The residue's kind from its name; a name not known (a modified residue, a ligand) is
    // decided from its atoms, looked up once per residue
    const nameKind = residueKindFromName(chosenAtom.res_name);
    const residueKey = `${selectedMolecule.molNo}/${chosenAtom.chain_id}/${chosenAtom.res_no}/${chosenAtom.res_name}`;
    const [atomKind, setAtomKind] = useState<{ key: string; kind: ResidueKind } | null>(null);
    useEffect(() => {
        if (nameKind !== null) return;
        let cancelled = false;
        selectedMolecule
            .gemmiAtomsForCid(`//${chosenAtom.chain_id}/${chosenAtom.res_no}/*`)
            .then(atoms => {
                if (cancelled) return;
                const residueAtoms = atoms.filter(atom => atom.res_name === chosenAtom.res_name);
                setAtomKind({ key: residueKey, kind: residueKindFromAtoms(residueAtoms.map(atom => atom.name)) });
            })
            .catch(err => {
                console.warn("Mutate: could not read the residue's atoms", err);
                if (!cancelled) setAtomKind({ key: residueKey, kind: "other" });
            });
        return () => {
            cancelled = true;
        };
    }, [nameKind, residueKey, selectedMolecule, chosenAtom.chain_id, chosenAtom.res_no, chosenAtom.res_name]);
    const residueKind: ResidueKind | null = nameKind ?? (atomKind?.key === residueKey ? atomKind.kind : null);

    // What the last edit made, so that only a standard amino acid gets its rotamer fitted
    const lastChoiceRef = useRef<string>(null);

    const autoFitRotamer = useCallback(
        async (molecule: moorhen.Molecule, atom: moorhen.ResidueSpec) => {
            const choice = lastChoiceRef.current;
            const isStandardAminoAcid = (PROTEIN_MUTATE_TYPES as readonly string[]).includes(choice);
            if (activeMap && isStandardAminoAcid) {
                await molecule.moorhenInstance.workerCommand.auto_fit_rotamer(
                    molecule.molNo,
                    atom.chain_id,
                    atom.res_no,
                    atom.ins_code,
                    atom.alt_conf,
                    activeMap.molNo
                );
            }
        },
        [activeMap]
    );

    /** replace_residue() to a typed code, fetching its dictionary if Coot does not have it */
    const replaceResidue = useCallback(
        async (molecule: moorhen.Molecule, atom: moorhen.ResidueSpec, newType: string): Promise<number> => {
            const runReplace = () =>
                molecule.moorhenInstance.workerCommand.replace_residue(molecule.molNo, cootAtomCid(atom), newType, molecule.molNo);
            let status = await runReplace();
            if (status !== 1) {
                const dictionary = await molecule.loadMissingMonomer(newType, molecule.molNo);
                if (dictionary) status = await runReplace();
            }
            if (status !== 1) {
                dispatch(
                    enqueueSnackbar({
                        message: `Could not mutate ${atom.res_name} ${atom.chain_id}/${atom.res_no} to ${newType}`,
                        variant: "warning",
                    })
                );
            }
            return status;
        },
        [dispatch]
    );

    const editCommand = async (
        molecule: moorhen.Molecule,
        atom: moorhen.ResidueSpec,
        selectedMode: string,
        extraInputRef?: React.RefObject<HTMLInputElement>
    ): Promise<unknown> => {
        if (selectedMode === MUTATE_OTHER) {
            const newType = (extraInputRef?.current?.value ?? "").trim().toUpperCase();
            lastChoiceRef.current = newType;
            if (!newType) {
                dispatch(enqueueSnackbar({ message: "Type a residue code to mutate to", variant: "warning" }));
                return;
            }
            return replaceResidue(molecule, atom, newType);
        }
        lastChoiceRef.current = selectedMode;
        const isNucleotide = residueKind === "dna" || residueKind === "rna";
        const workerCommand = molecule.moorhenInstance.workerCommand;
        return isNucleotide
            ? workerCommand.mutate_base(molecule.molNo, cootAtomCid(atom), selectedMode)
            : workerCommand.mutate(molecule.molNo, cootAtomCid(atom), selectedMode);
    };

    const options = mutateOptionsForKind(residueKind);
    const settingKey = DEFAULT_SETTING_KEYS[residueKind];
    const disabledReason =
        residueKind === null ? "Checking the residue..." : options.length === 0 ? "Only for amino acids and nucleotides" : undefined;

    return (
        <MoorhenContextButtonBase
            icon={<img className="moorhen-context-button__icon" src={`${props.urlPrefix}/pixmaps/mutate.svg`} alt="Mutate" />}
            needsMapData={false}
            onCompleted={autoFitRotamer}
            toolTipLabel="Mutate residue"
            disabledReason={disabledReason}
            popoverSettings={{
                label: "Mutate to...",
                options: options,
                editCommand: editCommand,
                extraInput: (ref, selectedOption) =>
                    selectedOption === MUTATE_OTHER ? (
                        <MoorhenTextInput ref={ref} label="Residue code" placeholder="e.g. SEP" uppercase maxLength={5} />
                    ) : null,
                defaultValue: settingKey ? props.defaultActionButtonSettings[settingKey] : undefined,
                setDefaultValue: (newValue: string) => {
                    if (settingKey && newValue !== MUTATE_OTHER) {
                        props.setDefaultActionButtonSettings({ key: settingKey, value: newValue });
                    }
                },
            }}
            onExit={() => moorhenInstance.triggerMoleculeChanged(props.selectedMolecule.uniqueId, "modify")}
            {...props}
        />
    );
};
