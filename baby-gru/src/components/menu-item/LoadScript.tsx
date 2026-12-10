import { useRef } from "react";
import { useMoorhenInstance } from "@/hooks";
import { MoorhenScriptApi } from "../../utils/MoorhenScriptAPI";
import { MoorhenButton, MoorhenFileInput } from "../inputs";

export const LoadScript = () => {
    const filesRef = useRef<null | HTMLInputElement>(null);
    const moorhenInstance = useMoorhenInstance();

    const onCompleted = async () => {
        for (const file of filesRef.current.files) {
            const code = await file.text();
            try {
                const scriptApi = new MoorhenScriptApi(moorhenInstance);
                scriptApi.exe(code);
            } catch (err) {
                console.error(err);
            }
        }
    };

    return (
        <>
            <MoorhenFileInput label="Load and execute script" ref={filesRef} multiple={false} accept=".js" />
            <MoorhenButton onClick={onCompleted}>OK</MoorhenButton>
        </>
    );
};
