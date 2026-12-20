import React from "react";
import type { ReflectionData } from "@/InstanceManager/ReflectionData";
import { MoorhenReflectionDataSelect } from "@/components/inputs/Selector/MoorhenReflectionDataSelect";
import { MoorhenUIElement, booleanAttribute } from "./MoorhenUIElement";

/**
 * `<moorhen-reflections-select>`: a dropdown of the reflection data Moorhen keeps (`instance.reflections`): the
 * MTZ files read, those of maps and those loaded alone (observations and free flags, which make no map). Kept up
 * to date as files are loaded and dropped. For content placed inside `<moorhen-web-component>`.
 *
 * Values are the reflection data's unique ids: `instance.reflections.get(value).data` is the MTZ file, and
 * `instance.files.save(value, { format: "mtz" })` a copy of it.
 *
 * Attributes: `label` (default "Reflections"), `value` (starting selection, a unique id) and `disabled`
 * (without it, the dropdown is disabled only while there is no reflection data).
 *
 * Properties: `value` — the selected unique id, `undefined` while there is none;
 * `filter` — `(reflections) => boolean` to list only some, e.g. those with intensities:
 * `r => r.header.records.columns.some(c => c.type === "J")`.
 *
 * Fires `change` (bubbling) when the user picks. With nothing selected the dropdown picks the first by itself;
 * that updates `value` without an event, as a native `<select>` does.
 *
 * @example
 * <moorhen-reflections-select label="Reflections:"></moorhen-reflections-select>
 * select.addEventListener("change", () => console.log(instance.reflections.get(select.value)));
 */
export class MoorhenReflectionDataSelectElement extends MoorhenUIElement {
    static observedAttributes = ["label", "value", "disabled"];
    static upgradedProperties = ["value", "filter"];

    /** The selection made by the user, the component or a script; unset until then. */
    private _value: string | undefined = undefined;
    private _filter: ((reflections: ReflectionData) => boolean) | undefined = undefined;

    protected attributeValueChanged(name: string) {
        if (name === "value") this._value = undefined;
    }

    get value(): string | undefined {
        return this._value ?? this.getAttribute("value") ?? undefined;
    }

    set value(value: string | null | undefined) {
        this._value = value ?? undefined;
        this.requestRender();
    }

    get filter(): ((reflections: ReflectionData) => boolean) | undefined {
        return this._filter;
    }

    set filter(filter: ((reflections: ReflectionData) => boolean) | undefined) {
        this._filter = filter;
        this.requestRender();
    }

    protected renderComponent() {
        return (
            <MoorhenReflectionDataSelect
                label={this.getAttribute("label") ?? undefined}
                // Only when asked: otherwise the component disables itself while there is nothing to pick
                disabled={booleanAttribute(this, "disabled") ? true : undefined}
                filter={this._filter}
                value={this.value ?? null}
                // The component's own pick (its default) or the user's: kept, no event yet
                onSelect={uniqueId => {
                    this._value = uniqueId;
                    this.requestRender();
                }}
                // Only the user's own choice; runs after onSelect
                onChange={() => this.dispatchEvent(new Event("change", { bubbles: true }))}
            />
        );
    }
}

/** Attributes of `<moorhen-reflections-select>`, for declaring it in JSX. */
export interface MoorhenReflectionDataSelectElementAttributes extends React.HTMLAttributes<MoorhenReflectionDataSelectElement> {
    /** The id of the `<moorhen-web-component>` to work with, when the element is not inside it. */
    moorhen?: string;
    label?: string;
    /** Starting selection: a reflection data unique id. */
    value?: string;
    disabled?: boolean;
}
