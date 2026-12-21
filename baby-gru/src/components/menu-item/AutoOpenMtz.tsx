import { useDispatch, useStore } from "react-redux";
import { useCallback, useRef } from "react";
import { RootState, enqueueSnackbar } from "@/store";
import { useCommandCentre, useMoorhenInstance } from "../../InstanceManager";
import { loadMtzMaps } from "../../utils/MtzLoading";
import { MoorhenButton, MoorhenFileInput } from "../inputs";

export const AutoOpenMtz = () => {
    const filesRef = useRef<null | HTMLInputElement>(null);
    const commandCentre = useCommandCentre();

    const dispatch = useDispatch();
    const moorhenInstance = useMoorhenInstance();

    const onCompleted = useCallback(async () => {
        if (filesRef.current.files.length === 0) {
            return;
        }

        try {
            // As a file dropped: its maps, or its reflection data alone when Coot makes no map of it
            const loaded = await loadMtzMaps(moorhenInstance, filesRef.current.files[0]);
            if (loaded.length > 0) document.body.click();
        } catch (err) {
            console.warn(err);
            dispatch(enqueueSnackbar({ message: "Error reading mtz file", variant: "error" }));
        }
    }, [filesRef.current, commandCentre]);

    return (
        <>
            <MoorhenFileInput ref={filesRef} multiple={false} accept=".mtz" label="Auto open MTZ file" />
            <MoorhenButton onClick={onCompleted}> OK</MoorhenButton>
        </>
    );
};
("Auto open MTZ...");
