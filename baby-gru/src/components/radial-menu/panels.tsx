/**
 * The small cards that take the wheel's place when an action needs more than a click: a residue
 * code to type, a cid, a colour to mix.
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

/**
 * A cid to type, the one given to start from: `onSubmit` says whether it was taken, and the panel
 * stays up, the field marked, when it was not.
 */
export const CidPanel = (props: { initial: string; action: string; onSubmit: (cid: string) => Promise<boolean>; close: () => void }) => {
    const inputRef = useRef<HTMLInputElement>(null);
    const [text, setText] = useState(props.initial);
    const [invalid, setInvalid] = useState(false);

    useEffect(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
    }, []);

    const submit = async () => {
        const cid = text.trim();
        if (!cid) return;
        if (await props.onSubmit(cid)) props.close();
        else setInvalid(true);
    };

    return (
        <form
            onSubmit={event => {
                event.preventDefault();
                void submit();
            }}
        >
            <MoorhenStack direction="vertical" gap="0.5rem">
                <MoorhenTextInput
                    ref={inputRef}
                    label="Cid"
                    text={text}
                    setText={value => {
                        setText(value);
                        setInvalid(false);
                    }}
                    isInvalid={invalid}
                />
                <MoorhenButton onClick={() => void submit()}>{props.action}</MoorhenButton>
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
