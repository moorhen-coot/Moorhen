import { useSyncExternalStore } from "react";
import { useMoorhenInstance } from "../../InstanceManager";
import type { MoorhenPlugin } from "../../InstanceManager/Plugins";
import { MoorhenButton } from "../inputs";

const PluginEntry = ({ plugin }: { plugin: MoorhenPlugin }) => {
    const { name, version, description, authors, homepage, citations, open, icon } = plugin.info;
    return (
        <li className="moorhen__plugin" data-plugin-id={plugin.info.id}>
            {icon ? (
                <img src={icon} alt="" draggable="false" style={{ width: "1.5rem", height: "1.5rem", objectFit: "contain", verticalAlign: "middle", marginRight: "0.4rem" }} />
            ) : null}
            <strong>{name}</strong>
            {version ? ` ${version}` : null}
            {description ? <p>{description}</p> : null}
            {authors?.length ? <p>By {authors.join(", ")}</p> : null}
            {homepage ? (
                <p>
                    <a href={homepage} target="_blank" rel="noopener noreferrer">
                        {homepage}
                    </a>
                </p>
            ) : null}
            {citations?.length ? (
                <>
                    <p>Please cite:</p>
                    <ul>
                        {citations.map((citation, index) => {
                            const link = citation.doi ? `https://doi.org/${citation.doi}` : citation.url;
                            return (
                                <li key={index}>
                                    {citation.text}
                                    {link ? (
                                        <>
                                            {" "}
                                            <a href={link} target="_blank" rel="noopener noreferrer">
                                                {citation.doi ? `doi:${citation.doi}` : link}
                                            </a>
                                        </>
                                    ) : null}
                                </li>
                            );
                        })}
                    </ul>
                </>
            ) : null}
            <div style={{ display: "flex", gap: "0.5rem" }}>
                {open ? (
                    <MoorhenButton variant="primary" onClick={() => open()}>
                        Open
                    </MoorhenButton>
                ) : null}
                <MoorhenButton variant="danger" onClick={() => plugin.remove()}>
                    Remove
                </MoorhenButton>
            </div>
        </li>
    );
};

/** Help > Plugins: the plugins added to this instance (`instance.plugins`), with their authors and references. */
export const Plugins = () => {
    const moorhenInstance = useMoorhenInstance();
    const registry = moorhenInstance.plugins;
    const plugins = useSyncExternalStore(registry.subscribe, () => registry.list());

    return (
        <div style={{ width: "24rem", maxHeight: "500px", overflowY: "auto" }}>
            {plugins.length === 0 ? (
                <p>No plugins are installed in this Moorhen.</p>
            ) : (
                <>
                    <p>Added to this Moorhen by the page it runs in, and not part of Moorhen itself:</p>
                    <ul style={{ paddingLeft: "1.2rem" }}>
                        {plugins.map(plugin => (
                            <PluginEntry key={plugin.info.id} plugin={plugin} />
                        ))}
                    </ul>
                </>
            )}
        </div>
    );
};
