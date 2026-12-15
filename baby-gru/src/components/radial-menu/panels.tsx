/**
 * The small cards that take the wheel's place when an action needs more than a click: a residue
 * code to type, a colour to mix.
 */
import { RgbColorPicker } from "react-colorful";
import { useEffect, useRef, useState } from "react";
import { MoorhenButton, MoorhenTextInput } from "../inputs";
import "../inputs/MoorhenColourPicker/react-colorful.css";
import { MoorhenStack } from "../interface-base";

/** A residue code that is typed: to mutate to, to add. `action` is what the button says. */
export const ResidueCodePanel = (props: {
    action: string;
    placeholder: string;
    onSubmit: (code: string) => void | Promise<void>;
    close: () => void;
}) => {
    const inputRef = useRef<HTMLInputElement>(null);

    useEffect(() => {
        inputRef.current?.focus();
    }, []);

    const submit = () => {
        const code = (inputRef.current?.value ?? "").trim().toUpperCase();
        if (!code) return;
        props.close();
        void props.onSubmit(code);
    };

    return (
        <form
            onSubmit={event => {
                event.preventDefault();
                submit();
            }}
        >
            <MoorhenStack direction="vertical" gap="0.5rem">
                <MoorhenTextInput ref={inputRef} label="Residue code" placeholder={props.placeholder} uppercase maxLength={5} />
                <MoorhenButton onClick={submit}>{props.action}</MoorhenButton>
            </MoorhenStack>
        </form>
    );
};

export type RGB = { r: number; g: number; b: number };

/** Mix a colour, applied as it changes. */
export const ColourPanel = (props: { initial: RGB; onChange: (colour: RGB) => void }) => {
    const [colour, setColour] = useState<RGB>(props.initial);
    return (
        <RgbColorPicker
            color={colour}
            onChange={next => {
                setColour(next);
                props.onChange(next);
            }}
        />
    );
};
