import { MoorhenIcon } from "../icons";
import type { RadialIcon } from "./types";

/** An item's icon, on the wheel and wherever else its items are shown (the selection's bar). */
export const Icon = (props: { icon: RadialIcon; urlPrefix: string }) => {
    const { icon } = props;
    if ("pixmap" in icon) {
        return <img className="moorhen__radial-icon" draggable={false} alt="" src={`${props.urlPrefix}/pixmaps/${icon.pixmap}`} />;
    }
    if ("svg" in icon) return <MoorhenIcon moorhenSVG={icon.svg} className="moorhen__radial-icon" />;
    if ("swatch" in icon) return <span className="moorhen__radial-swatch" style={{ background: icon.swatch }} />;
    return <span className="moorhen__radial-code">{icon.text}</span>;
};
