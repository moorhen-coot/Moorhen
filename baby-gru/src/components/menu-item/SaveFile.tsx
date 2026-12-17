import { useDispatch, useSelector } from "react-redux";
import { useState } from "react";
import { usePersistentState } from "@/hooks";
import { enqueueSnackbar } from "@/store";
import { useMoorhenInstance } from "../../InstanceManager";
import { RootState } from "../../store/MoorhenReduxStore";
import { doDownload, doDownloadText } from "../../utils/utils";
import { MoorhenButton, MoorhenMapSelect, MoorhenMoleculeCheckList, MoorhenSelect, MoorhenTextInput } from "../inputs";
import { MoorhenStack } from "../interface-base";

/** What a file can be saved as: the first two are structures, the last a map. MTZ comes when reflections are kept. */
const formats = {
    mmcif: { label: "mmCIF (structure)", extension: "cif" },
    pdb: { label: "PDB (structure)", extension: "pdb" },
    map: { label: "MRC / CCP4 (map)", extension: "mrc" },
} as const;
type SaveFileFormat = keyof typeof formats;

/** A name without the extension of the file it came from, so that "model.pdb" is not saved as "model.pdb.cif" */
const baseName = (name: string) => name.replace(/\.(pdbqt|pdb|ent|mmcif|cif|mtz|map|mrc|ccp4|cube|cub)(\.gz)?$/i, "");

/**
 * Save a molecule or a map as a file (File menu), through `instance.files.save`. Several molecules ticked are
 * saved as one file: merged for the file only, in gemmi, the molecules in Moorhen staying as they are.
 */
export const SaveFile = () => {
    const moorhenInstance = useMoorhenInstance();
    const dispatch = useDispatch();
    const molecules = useSelector((state: RootState) => state.molecules.moleculeList);
    const maps = useSelector((state: RootState) => state.maps);

    const [format, setFormat] = usePersistentState<SaveFileFormat>("save-file", "format", "mmcif");
    const [selectedMolecules, setSelectedMolecules] = useState<string[]>(molecules.length > 0 ? [molecules[0].uniqueId] : []);
    const [selectedMap, setSelectedMap] = useState<string | null>(maps[0]?.uniqueId ?? null);
    // Typed by the user: until then the name follows what is selected
    const [typedName, setTypedName] = useState<string | null>(null);
    const [isSaving, setIsSaving] = useState<boolean>(false);

    const isMap = format === "map";
    const chosenMolecules = molecules.filter(molecule => selectedMolecules.includes(molecule.uniqueId));
    const chosenMap = maps.find(map => map.uniqueId === selectedMap) ?? maps[0];
    const defaultName = isMap
        ? baseName(chosenMap?.name ?? "map")
        : chosenMolecules.length === 0
          ? "molecule"
          : chosenMolecules.map(molecule => baseName(molecule.name)).join("_");
    const fileName = `${typedName?.trim() || defaultName}.${formats[format].extension}`;
    const nothingToSave = isMap ? !chosenMap : chosenMolecules.length === 0;

    const save = async () => {
        setIsSaving(true);
        try {
            if (format === "map") {
                doDownload([(await moorhenInstance.files.save(chosenMap.uniqueId, { format })) as BlobPart], fileName);
            } else {
                // In the order of the list: the first ticked is the one the others are added to
                doDownloadText(await moorhenInstance.files.save(chosenMolecules.map(molecule => molecule.uniqueId), { format }), fileName);
            }
            document.body.click();
        } catch (err) {
            console.warn(err);
            dispatch(enqueueSnackbar({ message: `Could not save ${fileName}: ${err instanceof Error ? err.message : err}`, variant: "error" }));
        } finally {
            setIsSaving(false);
        }
    };

    return (
        <MoorhenStack style={{ minWidth: "22rem" }}>
            <MoorhenStack inputGrid>
                <MoorhenSelect label="Format" value={format} setValue={value => setFormat(value as SaveFileFormat)}>
                    {Object.entries(formats).map(([key, { label }]) => (
                        <option key={key} value={key}>
                            {label}
                        </option>
                    ))}
                </MoorhenSelect>
                {isMap && <MoorhenMapSelect maps={maps} useUniqueId selectedMap={selectedMap} setSelectedMap={setSelectedMap} />}
            </MoorhenStack>
            {!isMap && (
                <>
                    <MoorhenMoleculeCheckList molecules={molecules} selected={selectedMolecules} setSelected={setSelectedMolecules} />
                    {chosenMolecules.length > 1 && (
                        <small>
                            The {chosenMolecules.length} molecules are saved as one file, added to {chosenMolecules[0].name}. They are not
                            merged in Moorhen.
                        </small>
                    )}
                </>
            )}
            <MoorhenTextInput label="File name" text={typedName ?? defaultName} setText={setTypedName} />
            <MoorhenButton onClick={save} disabled={nothingToSave || isSaving}>
                Save {fileName}
            </MoorhenButton>
        </MoorhenStack>
    );
};
