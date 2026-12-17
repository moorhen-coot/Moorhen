import { useSelector } from "react-redux";
import { Fragment, useEffect, useId, useRef, useState } from "react";
import { LatestRun } from "../../InstanceManager/CommandCentre/LatestRun";
import type { WorkerCommandOptions } from "../../InstanceManager/CommandCentre/WorkerQueue";
import { usePersistentState } from "../../store/menusSlice";
import { moorhen } from "../../types/moorhen";
import { MoorhenMoleculeSelect } from "../inputs";
import { MoorhenMapSelect } from "../inputs/Selector/MoorhenMapSelect";
import { MoorhenStack } from "../interface-base";
import { MoorhenLinearProgress } from "../icons";

export const MoorhenValidationListWidgetBase = (props: {
    filterMapFunction?: (arg0: moorhen.Map) => boolean;
    /**
     * Pass `options` to the worker reads whose result is shown: a newer fetch (selection changed) squashes them, and
     * the older fetch then settles with the newer one's data, so results are never shown out of order.
     */
    fetchData: (arg0: number, arg1: number, options?: WorkerCommandOptions) => Promise<any>;
    getCards: (arg0: number, arg1: number, arg2: any) => React.JSX.Element[];
    extraControlForm?: React.JSX.Element;
    extraControlFormValue?: any;
    enableMapSelect?: boolean;
    menuId?: string;
}) => {
    const defaultProps = {
        filterMapFunction: (_maps: moorhen.Map) => true,
        extraControlForm: null,
        extraControlFormValue: null,
        enableMapSelect: true,
    };

    const { filterMapFunction, extraControlForm, extraControlFormValue, enableMapSelect, menuId = null } = { ...defaultProps, ...props };

    const mapSelectRef = useRef<undefined | HTMLSelectElement>(null);
    const moleculeSelectRef = useRef<undefined | HTMLSelectElement>(null);

    const [selectedModel, setSelectedModel] = usePersistentState(menuId, "selectedModel", null, true);
    const [selectedMap, setSelectedMap] = usePersistentState(menuId, "selectedMap", null, true);

    const [cardData, setCardData] = useState<any[]>([]);
    const [cardList, setCardList] = useState<React.JSX.Element[]>([]);
    const [busy, setBusy] = useState<boolean>(false);
    // Only the latest fetch is wanted: one LatestRun per widget instance
    const instanceId = useId();
    const [fetchRun] = useState(() => new LatestRun(`validation-list:${instanceId}`));

    const updateMolNo = useSelector((state: moorhen.State) => state.moleculeMapUpdate.moleculeUpdate.molNo);
    const updateSwitch = useSelector((state: moorhen.State) => state.moleculeMapUpdate.moleculeUpdate.switch);
    const backgroundColor = useSelector((state: moorhen.State) => state.sceneSettings.backgroundColor);
    const molecules = useSelector((state: moorhen.State) => state.molecules.moleculeList);
    const maps = useSelector((state: moorhen.State) => state.maps);

    const handleModelChange = (selected: number) => {
        setSelectedModel(selected);
    };

    const handleMapChange = (evt: React.ChangeEvent<HTMLSelectElement>) => {
        setSelectedMap(parseInt(evt.target.value));
    };

    useEffect(() => {
        if (molecules.length === 0) {
            setSelectedModel(null);
        } else if (selectedModel === null) {
            setSelectedModel(molecules[0].molNo);
        } else if (!molecules.map(molecule => molecule.molNo).includes(selectedModel)) {
            setSelectedModel(molecules[0].molNo);
        }
    }, [molecules.length]);

    useEffect(() => {
        const filteredMaps = maps.filter(map => filterMapFunction(map));

        if (maps.length === 0 || filteredMaps.length === 0) {
            setSelectedMap(null);
        } else if (selectedMap === null) {
            setSelectedMap(filteredMaps[0].molNo);
        } else if (!filteredMaps.map(map => map.molNo).includes(selectedMap)) {
            setSelectedMap(filteredMaps[0].molNo);
        }
    }, [maps.length]);

    async function fetchData() {
        setBusy(true);
        if (selectedModel === null || (enableMapSelect && selectedMap === null)) {
            setCardData(null);
        } else {
            await fetchRun.run(async options => {
                const newData = await props.fetchData(selectedModel, selectedMap, options);
                setCardData(newData);
            });
        }
        setBusy(false);
    }

    useEffect(() => {
        fetchData();
    }, [selectedMap, selectedModel, extraControlFormValue]);

    useEffect(() => {
        if (selectedModel !== null && selectedModel === updateMolNo) {
            fetchData();
        }
    }, [updateSwitch]);

    useEffect(() => {
        if (selectedModel === null || (enableMapSelect && selectedMap === null) || cardData === null) {
            setCardList([]);
        } else {
            const newCardList = props.getCards(selectedModel, selectedMap, cardData);
            setCardList(newCardList);
        }
    }, [cardData, backgroundColor]);

    return (
        <>
            <MoorhenStack gap={"0.5rem"} flex={0}>
                {enableMapSelect && (
                <MoorhenStack inputGrid>
                <MoorhenMoleculeSelect onSelect={handleModelChange} ref={moleculeSelectRef} selectedMolecule={selectedModel} />

                    <MoorhenMapSelect
                        filterFunction={filterMapFunction}
                        onChange={handleMapChange}
                        maps={maps}
                        ref={mapSelectRef}
                        defaultValue={selectedMap}
                    />
                </MoorhenStack>
                )}
                {!enableMapSelect && (
                <MoorhenMoleculeSelect onSelect={handleModelChange} ref={moleculeSelectRef} selectedMolecule={selectedModel} />
                )}
                {extraControlForm}
            </MoorhenStack>
            {busy && (
                <div>
                    <MoorhenLinearProgress style={{ width: "95%" }} />
                </div>
            )}
            <MoorhenStack card overflow="auto">
                {cardList.length > 0 ? cardList : busy ? null : <b>Nothing to show here...</b>}
            </MoorhenStack>
        </>
    );
};
