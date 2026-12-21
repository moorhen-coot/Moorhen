import React, { useCallback, useEffect, useSyncExternalStore } from "react";
import { useMoorhenInstance } from "@/InstanceManager";
import type { ReflectionData } from "@/InstanceManager/ReflectionData";
import { MoorhenSelect } from "./Select";

export type MoorhenReflectionDataSelectProps = {
    /** A text label shown with the selector (default "Reflections") */
    label?: string;
    /** Lists only the reflection data it returns true for */
    filter?: (reflections: ReflectionData) => boolean;
    /** The selected reflection data's unique id; with none, the first listed is picked (`onSelect`, no `onChange`) */
    value?: string | null;
    disabled?: boolean;
    /** The user picked reflection data */
    onChange?: (uniqueId: string, evt: React.ChangeEvent<HTMLSelectElement>) => void;
    /** Reflection data was selected, by the user or by the component picking the first one */
    onSelect?: (uniqueId: string) => void;
    ref?: React.Ref<HTMLSelectElement>;
};

/** The high resolution of an MTZ file in Å, from its header (RESO holds 1/d²); undefined when it does not say */
export const reflectionDataResolution = (reflections: ReflectionData): number | undefined => {
    const high = reflections.header.records.reso?.high;
    return high && high > 0 ? 1 / Math.sqrt(high) : undefined;
};

/**
 * A selector of the reflection data the instance keeps (`MoorhenInstance.reflections`): the MTZ files read, those
 * of the maps and those loaded alone (observations and free flags, which make no map). Kept up to date as files
 * are loaded and dropped. Values are the records' unique ids.
 * @example
 * import { MoorhenReflectionDataSelect } from "moorhen";
 *
 * const [reflectionsUid, setReflectionsUid] = useState<string | null>(null);
 * return <MoorhenReflectionDataSelect value={reflectionsUid} onSelect={setReflectionsUid} />;
 * // then: moorhenInstance.reflections.get(reflectionsUid).data
 */
export const MoorhenReflectionDataSelect = (props: MoorhenReflectionDataSelectProps) => {
    const { label = "Reflections", filter, value, onChange, onSelect, ref } = props;
    const reflections = useMoorhenInstance().reflections;
    const subscribe = useCallback((listener: () => void) => reflections.subscribe(listener), [reflections]);
    const all = useSyncExternalStore(subscribe, () => reflections.list());
    const listed = filter ? all.filter(filter) : all;

    // Nothing selected, or what was selected is gone: the first listed
    const selected = listed.some(record => record.uniqueId === value) ? value : undefined;
    const first = listed[0]?.uniqueId;
    useEffect(() => {
        if (selected === undefined && first !== undefined) onSelect?.(first);
    }, [selected, first]);

    const handleChange = (evt: React.ChangeEvent<HTMLSelectElement>) => {
        const uniqueId = evt.target.value;
        onSelect?.(uniqueId);
        onChange?.(uniqueId, evt);
    };

    return (
        <MoorhenSelect
            ref={ref}
            label={label}
            inline
            value={selected ?? first ?? ""}
            onChange={handleChange}
            disabled={props.disabled ?? listed.length === 0}
        >
            {listed.length > 0 ? (
                listed.map(record => {
                    const resolution = reflectionDataResolution(record);
                    return (
                        <option key={record.uniqueId} value={record.uniqueId}>
                            {resolution ? `${record.name} (${resolution.toFixed(2)} Å)` : record.name}
                        </option>
                    );
                })
            ) : (
                <option key="no-reflections" disabled value="">
                    No reflection data loaded
                </option>
            )}
        </MoorhenSelect>
    );
};
