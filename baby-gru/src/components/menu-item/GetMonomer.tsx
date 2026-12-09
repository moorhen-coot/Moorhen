import type Fuse from "fuse.js";
import parse from "html-react-parser";
import { shallowEqual, useDispatch, useSelector } from "react-redux";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { RootState, enqueueSnackbar } from "@/store";
import { useMoorhenInstance } from "../../InstanceManager";
import { type MonomerSource, type MonomerSuggestion, getMonomerMolecule, loadedSuggestionsFirst, monomerSuggestions } from "../../utils/monomers";
import { addMolecule } from "../../store/moleculesSlice";
import { libcootApi } from "../../types/libcoot";
import { moorhen } from "../../types/moorhen";
import { MoorhenMolecule } from "../../utils/MoorhenMolecule";
import { MoorhenButton, MoorhenSelect } from "../inputs";
import { MoorhenMoleculeSelect } from "../inputs";
import { MoorhenAutoComplete } from "../inputs/autocomplete/AutoComplete";
import { MoorhenInfoCard, MoorhenMenuItem, MoorhenPopover, MoorhenStack } from "../interface-base";
import { drawLigandBonds } from "@/utils/Representation/defaultRepresentation";

function resizeSvgString(svg: string, size: number): string {
  const s = String(size);
  const sizePx = `${s}px`;

  const viewBoxMatch = svg.match(/viewBox=['"]([^'"]+)['"]/i);
  const withoutWH = svg.replace(/\s(?:width|height)=['"][^'"]*['"]/gi, "");

  if (viewBoxMatch) {
    const vb = viewBoxMatch[1];
    return withoutWH.replace(/<svg[^>]*>/i, `<svg width="${sizePx}" height="${sizePx}" viewBox="${vb}" preserveAspectRatio="xMidYMid meet">`);
  }

  const widthMatch = svg.match(/width=['"]?(\d+(\.\d+)?)px?['"]?/i);
  const heightMatch = svg.match(/height=['"]?(\d+(\.\d+)?)px?['"]?/i);
  if (widthMatch && heightMatch) {
    const w = widthMatch[1];
    const h = heightMatch[1];
    return withoutWH.replace(/<svg[^>]*>/i, `<svg width="${sizePx}" height="${sizePx}" viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMidYMid meet">`);
  }

  // Fallback: add width/height and allow overflow (less ideal, but avoids clipping)
  return withoutWH.replace(/<svg[^>]*>/i, `<svg width="${sizePx}" height="${sizePx}" preserveAspectRatio="xMidYMid meet" style="overflow:visible">`);
}

const CompoundAutoCompleteOption = (props: {
    compoundName: string;
    tlc?: string;
    /** A dictionary loaded in the session: where it came from, and the Coot molecule number it was read for */
    loaded?: MonomerSuggestion["loaded"];
    setValue: (newVal: string) => void;
}) => {
    const [ligandSVG, setLigandSVG] = useState<string>("");
    const [isShown, setIsShown] = useState<boolean>(false);
    const moorhenInstance = useMoorhenInstance();
    const isDark = useSelector((state: RootState) => state.sceneSettings.isDark);
    const isLoaded = props.loaded !== undefined;
    const loadedMolNo = props.loaded?.molNo;

    const svgPopover = useMemo(() => {
        return (
            parse(resizeSvgString(ligandSVG, 350)) as React.ReactNode
        );
    }, [ligandSVG]);

    useEffect(() => {
        const fetchLigandSVG = async () => {
            if (isLoaded) {
                // Drawn by Coot from the loaded dictionary: PDBe's picture for that code may be of
                // another compound, or of none
                const response = (await moorhenInstance.commandCentre.cootCommand(
                    {
                        returnType: "string",
                        command: "get_svg_for_residue_type",
                        commandArgs: [loadedMolNo, props.tlc, true, isDark ? "light-bonds/transparent-bg" : "dark-bonds/transparent-bg"],
                    },
                    false
                )) as moorhen.WorkerResponse<string>;
                const svg = response.data.result.result ?? "";
                setLigandSVG(svg.includes("<svg") ? svg.slice(svg.indexOf("<svg")) : "");
                return;
            }
            const response = await fetch(`https://www.ebi.ac.uk/pdbe/static/files/pdbechem_v2/${props.tlc}_300.svg`);
            const text = await response.text();
            setLigandSVG(text);
        };
        fetchLigandSVG();
    }, [props.compoundName, props.tlc, isLoaded, loadedMolNo, isDark, moorhenInstance]);

    const popoverLinkRef = useRef<HTMLButtonElement>(null);

    const svg = ligandSVG ? parse(resizeSvgString(ligandSVG, 100)) : null;

        const popoverLink = (
        <button
            key={`compound-${props.compoundName}`}
            onClick={() => props.setValue(props.compoundName)}
            className="moorhen__autocomplete-option"
            onMouseEnter={() => setIsShown(true)}
            onMouseLeave={() => setIsShown(false)}
            ref={popoverLinkRef}
        >
            <MoorhenStack direction="line" align="center">
                <div style={{flex:0}}>
            {svg}</div>
            {isLoaded ? (
                <span>
                    {props.compoundName === props.tlc ? props.tlc : `${props.tlc}: ${props.compoundName}`}
                    <br />
                    <small>Loaded dictionary{props.loaded.source ? ` (${props.loaded.source})` : ""}</small>
                </span>
            ) : (
                <>{props.compoundName} </>
            )}</MoorhenStack>
        </button>
    );

    return (
        <MoorhenPopover key={`popover-${props.compoundName}`} popoverPlacement="top" link={popoverLink} linkRef={popoverLinkRef} isShown={isShown} setIsShown={setIsShown}>
            {svgPopover}
        </MoorhenPopover>
    );
};

/** What MonomerPicker reports: the monomer's code (resolved from its name if searched by name) and where to look */
export type MonomerChoice = { code: string; source: MonomerSource };

/**
 * Choose a monomer as Get Monomer does: where to look (Source), by code or compound
 * name, with the monomer library's list as autocomplete (with the compound's picture). Reports the
 * code and source through onChange. `afterSource` is shown right after the source choice (Get
 * Monomer's molecule choice).
 */
export const MonomerPicker = (props: { onChange: (choice: MonomerChoice) => void; afterSource?: (source: MonomerSource) => React.ReactNode }) => {
    const moorhenInstance = useMoorhenInstance();
    const dispatch = useDispatch();
    const [monLibList, setMonLibList] = useState<libcootApi.compoundInfo[]>([]);
    const [source, setSource] = useState<MonomerSource>("default");
    const [searchMode, setSearchMode] = useState<string>("code");
    const [autoCompleteValue, setAutoCompleteValue] = useState<string>("");
    const [autocompleteOpen, setAutocompleteOpen] = useState<boolean>(false);

    useEffect(() => {
        const fetchMonLibList = async () => {
            const response = await fetch("https://raw.githubusercontent.com/MonomerLibrary/monomers/master/list/mon_lib_list.cif");
            if (response.ok) {
                const fileContents = await response.text();
                const table = (await moorhenInstance.commandCentre.cootCommand(
                    {
                        command: "parse_mon_lib_list_cif",
                        commandArgs: [fileContents],
                        returnType: "status",
                    },
                    false
                )) as moorhen.WorkerResponse<libcootApi.compoundInfo[]>;
                setMonLibList(table.data.result.result);
            } else {
                dispatch(enqueueSnackbar({ message: "Unable to fetch ligand names", variant: "warning" }));
            }
        };
        fetchMonLibList();
    }, [moorhenInstance, dispatch]);

    // The dictionaries loaded in the session, for the Imported dictionary source: one entry per code,
    // labelled with where it came from ("BGC (BGC.cif)"), as strings so that the list compares by value
    const importedDictionaries = useSelector((state: RootState) => {
        const sources = new Map<string, string | undefined>();
        for (const dictionary of Object.values(state.dictionaries.loaded)) {
            if (!sources.get(dictionary.compId)) sources.set(dictionary.compId, dictionary.source);
        }
        return [...sources.entries()]
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([compId, source]) => `${compId}\t${source ? `${compId} (${source})` : compId}`);
    }, shallowEqual);
    const [importedCode, setImportedCode] = useState<string>("");
    // The first one by default, and again if the one chosen is no longer loaded
    useEffect(() => {
        const codes = importedDictionaries.map(item => item.split("\t")[0]);
        if (!codes.includes(importedCode)) setImportedCode(codes[0] ?? "");
    }, [importedDictionaries, importedCode]);

    // What the box suggests from: the dictionaries loaded in the session first, then the library's list
    const loadedDictionaries = useSelector((state: RootState) => state.dictionaries.loaded);
    const moleculeList = useSelector((state: RootState) => state.molecules.moleculeList);
    const suggestions = useMemo(() => {
        const molNos = new Map(moleculeList.map(molecule => [molecule.uniqueId, molecule.molNo]));
        return monomerSuggestions(loadedDictionaries, monLibList, uniqueId => molNos.get(uniqueId));
    }, [loadedDictionaries, moleculeList, monLibList]);
    const searchLoadedFirst = useCallback(
        (query: string, context: { fuse: Fuse<MonomerSuggestion> }) => loadedSuggestionsFirst(context.fuse.search(query).map(result => result.item)),
        []
    );

    // The code: the imported dictionary chosen, as typed, or the code of the compound named
    const code =
        source === "libcoot-api"
            ? importedCode
            : searchMode === "code"
              ? autoCompleteValue.toUpperCase()
              : (suggestions.find(item => item.name === autoCompleteValue)?.three_letter_code ?? "");
    const onChange = props.onChange;
    useEffect(() => {
        onChange({ code, source });
    }, [code, source, onChange]);

    const handleSourceChange = evt => {
        setSource(evt.target.value);
        if (evt.target.value !== "default") {
            setSearchMode("code");
        }
    };

    const searchKeys = useMemo<{ name: "name" | "three_letter_code"; weight: number }[]>(
        () =>
            searchMode === "code"
                ? [{ name: "three_letter_code", weight: 1 }]
                : [
                      { name: "name", weight: 0.9 },
                      { name: "three_letter_code", weight: 0.1 },
                  ],
        [searchMode]
    );
    return (
        <>
            <MoorhenSelect
                value={source}
                onChange={handleSourceChange}
                label={
                    <label>
                        Source...
                        <MoorhenInfoCard
                            infoText='By default, "Get monomer" will search in each of the following sources until a match is found for
                                your monomer. You can instead override this behaviour by selecting a specific source for your monomer.'
                        />
                    </label>
                }
            >
                <option value={"default"}>Default</option>
                <option value={"libcoot-api"}>Imported dictionary</option>
                <option value={"local-monomer-library"}>Local monomer library</option>
                <option value={"remote-monomer-library"}>Remote monomer library</option>
                <option value={"pdbe"}>PDBe</option>
            </MoorhenSelect>
            {props.afterSource?.(source)}
            {source === "default" && (
                <MoorhenSelect setValue={setSearchMode} value={searchMode} label="Search for">
                    <option value={"code"}>Code</option>
                    <option value={"name"}>Compound name</option>
                </MoorhenSelect>
            )}
            {source === "libcoot-api" ? (
                importedDictionaries.length > 0 ? (
                    <MoorhenSelect label="Dictionary" value={importedCode} setValue={setImportedCode}>
                        {importedDictionaries.map(item => {
                            const [compId, label] = item.split("\t");
                            return (
                                <option key={compId} value={compId}>
                                    {label}
                                </option>
                            );
                        })}
                    </MoorhenSelect>
                ) : (
                    <span>No dictionary loaded</span>
                )
            ) : (
                <MoorhenStack direction="line">
                    <label>{searchMode === "code" ? "Code" : "Compound name"}</label>
                    <MoorhenAutoComplete
                        autocompleteOpen={autocompleteOpen}
                        setAutocompleteOpen={setAutocompleteOpen}
                        searchItems={suggestions}
                        searchFn={searchLoadedFirst}
                        value={autoCompleteValue}
                        setValue={searchMode === "code" ? val => setAutoCompleteValue(val.toUpperCase()) : setAutoCompleteValue}
                        maxResults={5}
                        keys={searchKeys}
                        resultsRenderer={result => (
                            <CompoundAutoCompleteOption
                                compoundName={result.name}
                                tlc={result.three_letter_code}
                                loaded={result.loaded}
                                setValue={() => {
                                    setAutoCompleteValue(searchMode === "code" ? result.three_letter_code : result.name);
                                    setAutocompleteOpen(false);
                                }}
                            />
                        )}
                    />
                </MoorhenStack>
            )}
        </>
    );
};

export const GetMonomer = () => {
    const moorhenInstance = useMoorhenInstance();
    const molecules = useSelector((state: moorhen.State) => state.molecules.moleculeList);
    const defaultBondSmoothness = useSelector((state: moorhen.State) => state.sceneSettings.defaultBondSmoothness);
    const backgroundColor = useSelector((state: moorhen.State) => state.sceneSettings.backgroundColor);
    const originState = useSelector((state: moorhen.State) => state.sceneSettings.origin);
    const [selectedMolecule, setSelectedMolecule] = useState<number | undefined>(undefined);
    const [choice, setChoice] = useState<MonomerChoice>({ code: "", source: "default" });
    const dispatch = useDispatch();

    const createNewLigandMolecule = useCallback(
        async (tlc: string, molNo: number, ligandDict?: string) => {
            const newMolecule = new MoorhenMolecule(moorhenInstance);
            newMolecule.molNo = molNo;
            newMolecule.name = tlc;
            newMolecule.setBackgroundColour(backgroundColor);
            newMolecule.defaultBondOptions.smoothness = defaultBondSmoothness;
            newMolecule.coordsFormat = "mmcif";
            if (ligandDict) {
                await newMolecule.addDict(ligandDict);
            }
            await drawLigandBonds(newMolecule);
            dispatch(addMolecule(newMolecule));
            return newMolecule;
        },
        [defaultBondSmoothness, moorhenInstance, backgroundColor]
    );

    const onCompleted = useCallback(async () => {
        if (!choice.code) {
            dispatch(enqueueSnackbar({ message: "Something went wrong", variant: "warning" }));
            console.warn("No TLC selected, doing nothing...");
            return;
        }
        // The molecule choice is offered for the default source and imported dictionaries only
        const fromMolNo = ["default", "libcoot-api"].includes(choice.source) ? selectedMolecule : undefined;
        const monomer = await getMonomerMolecule(moorhenInstance, choice.code, {
            source: choice.source,
            fromMolNo,
            position: originState.map(coord => -coord) as [number, number, number],
        });
        if (monomer) {
            await createNewLigandMolecule(choice.code, monomer.molNo, monomer.dictionary);
        } else {
            dispatch(enqueueSnackbar({ message: "Error getting monomer. Missing dictionary?", variant: "warning" }));
        }
        document.body.click();
    }, [choice, selectedMolecule, originState, moorhenInstance, createNewLigandMolecule]);

    return (
        <MoorhenStack inputGrid>
            <MonomerPicker
                onChange={setChoice}
                afterSource={source =>
                    ["default", "libcoot-api"].includes(source) && (
                        <MoorhenMoleculeSelect
                            molecules={molecules}
                            allowAny={true}
                            selectedMolecule={selectedMolecule}
                            setSelectedMolecule={setSelectedMolecule}
                        />
                    )
                }
            />
            <MoorhenButton onClick={onCompleted}>Ok</MoorhenButton>
        </MoorhenStack>
    );
};
