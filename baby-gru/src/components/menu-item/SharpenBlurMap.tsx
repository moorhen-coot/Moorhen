import { useDispatch, useSelector, useStore } from "react-redux";
import { useState } from "react";
import { RootState } from "@/store";
import { useMoorhenInstance } from "../../InstanceManager";
import { setMapVisible } from "../../store/mapRepresentationsSlice";
import { displayToCopy } from "../../utils/Representation/mapRepresentationData";
import { addMap } from "../../store/mapsSlice";
import { moorhen } from "../../types/moorhen";
import { MoorhenMap } from "../../utils/MoorhenMap";
import { MoorhenButton, MoorhenNumberInput, MoorhenToggle } from "../inputs";
import { MoorhenMapSelect } from "../inputs/Selector/MoorhenMapSelect";
import { MoorhenStack } from "../interface-base";
import { usePersistentState } from "@/hooks";

export const SharpenBlurMap = () => {
    const dispatch = useDispatch();
    const store = useStore<RootState>();
    const maps = useSelector((state: moorhen.State) => state.maps);

    const moorhenInstance = useMoorhenInstance();

    const [useResample, setUseResample] = usePersistentState<boolean>("sharpen-blur", "useResample", false);
    const [selectedMapNo, setSelectedMapNo] = useState<number | null>(null);
    const [resampleFactor, setResampleFactor] = usePersistentState<number>("sharpen-blur", "resampleFactor", 1.4);
    const [bFactor, setBFactor] = usePersistentState<number>("sharpen-blur", "bFactor", 50);

    const onCompleted = async () => {
        if (selectedMapNo === null || bFactor === null || (useResample && resampleFactor === null)) {
            console.warn("Unable to sharpen/blur map, invalid input...");
            console.warn(`selectedMapNo: ${selectedMapNo}, bFactor: ${bFactor}, resampleFactor: ${resampleFactor}`);
            return;
        }
        const newMap = new MoorhenMap(moorhenInstance);
        const selectedMap = maps.find(map => map.molNo === selectedMapNo);

        if (!selectedMap) {
            console.warn(`Unable to sharpen/blur map, could not find map with molNo ${selectedMapNo}...`);
            return;
        }

        let result: number;
        if (!useResample) {
            result = await moorhenInstance.workerCommand.sharpen_blur_map(selectedMapNo, bFactor, false);
        } else {
            result = await moorhenInstance.workerCommand.sharpen_blur_map_with_resample(selectedMapNo, bFactor, resampleFactor, false);
        }

        if (result !== -1) {
            newMap.molNo = result;
            selectedMap.copyMapParametersTo(newMap);
            newMap.name = `Map ${selectedMapNo} ${bFactor < 0 ? "sharpened" : "blurred"} by ${bFactor}`;
            await newMap.initialise();
            // It shows what the map it was made from showed, which is hidden (display records, map-display.md)
            newMap.initialDisplay = displayToCopy(selectedMap.primaryRepresentation);
            dispatch(setMapVisible({ mapUid: selectedMap.uniqueId, visible: false }));
            dispatch(addMap(newMap));
        }
        console.log(`Sharpen/blur map result: ${result}`);

        return result;
    };

    return (
        <>
            <MoorhenStack inputGrid>
                <MoorhenMapSelect maps={maps} selectedMap={selectedMapNo} setSelectedMap={setSelectedMapNo} />
                <MoorhenNumberInput label="B-factor to apply" value={bFactor} setValue={setBFactor} allowNegativeValues={true} />
                <MoorhenToggle
                    type="switch"
                    checked={useResample}
                    onChange={() => {
                        setUseResample(!useResample);
                    }}
                    label="Use resample"
                />
                {useResample && (
                    <>
                        <MoorhenNumberInput label="Resampling factor" value={resampleFactor} setValue={setResampleFactor} /> <div />
                    </>
                )}
            </MoorhenStack>
            <MoorhenButton onClick={onCompleted}>OK</MoorhenButton>
        </>
    );
};
