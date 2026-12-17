import { hexToRgb } from "@/utils/utils";
import { moorhen } from "../types/moorhen";
import { guid } from "./utils";
import { CommandCentre } from "@/InstanceManager/CommandCentre/MoorhenCommandCentre";
import {
    SecondaryStructureColours,
    defaultSecondaryStructureColours,
    secondaryStructureColourRules,
    secondaryStructureColoursFrom,
    secondaryStructureColoursKey,
} from "./secondaryStructure/secondaryStructureColours";
import { secondaryStructureOfAtoms } from "./secondaryStructure/secondaryStructureOfAtoms";

export type ColourRuleSelectionType = "chain" | "cid" | "ligands" | "molecule" | "neighbourhood" | "residue-range";
const propertyTypes: ColourRulePropertyType[] = [
    "af2-plddt",
    "b-factor",
    "b-factor-norm",
    "chains",
    "electrostatics",
    "jones-rainbow",
    "mol-symm",
    "property",
    "RMSF",
    "secondary-structure"
];
export type ColourRulePropertyType =
    | "default"
    | "af2-plddt"
    | "b-factor"
    | "b-factor-norm"
    /** Every chain in a colour of its own (utils/chainColours.ts) */
    | "chains"
    | "electrostatics"
    | "jones-rainbow"
    | "mol-symm"
    | "property"
    | "RMSF"
    | "secondary-structure";

export type ColourRuleType = ColourRuleSelectionType | ColourRulePropertyType;

/**
 * A CID as Coot should get it in a colour rule: every alternate conformation included.
 *
 * Coot selects with mmdb, and in mmdb a CID that names atoms - even all of them, with an atom
 * part of `*` after the residue, as the B-factor and pLDDT rules' CIDs have - matches only atoms
 * with no altloc unless it says otherwise (`ParseSelectionPath`, mmdb_utils.cpp: the altloc is
 * reset to "" once an atom part is read).
 * So a rule like that left the A and B atoms of every residue with alternate conformations in the
 * default colour, in bonds, ribbons and surfaces alike. A CID that stops at the residue
 * (`//A/10-20`, or with an empty atom part, `//A/23(ALA)/`) already matches every conformation,
 * and one that names an altloc (`:A`, `:*`) means it: both are left as they are. Each part of a
 * `||` list is treated on its own.
 */
export const withAllAltConfs = (cid: string): string =>
    cid.split("||").map(part => {
        const trimmed = part.trim();
        const slash = trimmed.lastIndexOf("/");
        // An absolute CID has its atom part after the fourth "/": /model/chain/residue/atom.
        const slashes = (trimmed.match(/\//g) ?? []).length;
        const atomPart = trimmed.slice(slash + 1);
        if (!trimmed.startsWith("/") || slashes < 4 || atomPart === "" || atomPart.includes(":")) return part;
        return `${part}:*`;
    }).join("||");

/**
 * A colour as a colour rule keeps it: `#rrggbb`. The alpha of a `#rrggbbaa` is dropped.
 *
 * A rule says what colour, not how see-through: that is the representation's (its opacity,
 * `nonCustomOpacity`). Rules used to carry an alpha too, set from their colour pickers, which gave
 * two opacities on one representation with only one of them shown. Old sessions and scenes, and
 * hosts, can still hand over a `#rrggbbaa`: it is read as its `#rrggbb`. Anything that is not an
 * eight-digit hex colour is returned as it is.
 */
export const withoutAlpha = (colour: string): string =>
    typeof colour === "string" && /^#?[0-9a-fA-F]{8}$/.test(colour) ? colour.slice(0, -2) : colour;

/** The same for a multi-colour rule's data: `CID^colour` entries joined by `|`. */
export const multiColourDataWithoutAlpha = (multiColourData: string): string =>
    typeof multiColourData === "string"
        ? multiColourData.replace(/(\^#?[0-9a-fA-F]{6})[0-9a-fA-F]{2}(?=\||$)/g, "$1")
        : multiColourData;

const isColourRulePropertyType = (ruleType: ColourRuleType): ruleType is ColourRulePropertyType =>
    propertyTypes.includes(ruleType as ColourRulePropertyType);

/**
 * Represents a colour rule for a given representation
 * @property {ColourRuleType} ruleType - The type of this colour rule instance
 * @property {string} cid - The CID selection for this colour rule
 * @property {string} color - The colour for this rule in hexadecimal format (`#rrggbb`: a rule has no alpha, see withoutAlpha)
 * @property {string} multiColourData - Encoded CID/colour data for multi-colour rules
 * @property {string} label - Label displayed in the UI for this colour rule
 * @property {boolean} isMultiColourRule - Indicates whether this colour rule consists of multiple colours assigned to different residues
 * @property {moorhen.Molecule} parentMolecule - The molecule assigned to this colour rule
 * @property {moorhen.MoleculeRepresentation} parentRepresentation - The molecule representation assigned to this colour rule
 * @property {boolean} applyColourToNonCarbonAtoms - Indicates if the colour rule will also be applied to non carbon atoms
 * @property {string} uniqueId - A unique identifier for this colour rule
 * @property {SecondaryStructureColours | null} secondaryStructureColours - For a "secondary-structure" rule: the colour of each class of residue; null for the default colours
 * @constructor
 * @param {string} ruleType - The type of this colour rule instance
 * @param {string} cid - The CID selection for this colour rule
 * @param {string} color - The colour for this rule (hex format, `#rrggbb`; the alpha of a `#rrggbbaa` is dropped)
 * @param {CommandCentre | null} commandCentre - The command centre instance
 * @param {boolean} [isMultiColourRule=false] - Indicates whether this colour rule consists of multiple colours assigned to different residues
 * @param {boolean} [applyColourToNonCarbonAtoms=false] - Indicates if the colour rule will also be applied to non carbon atoms
 * @param {string} [multiColourData=""] - Encoded CID/colour data for multi-colour rules
 * @example
 * import { MoorhenMolecule, MoorhenColourRule } from 'moorhen';
 *
 * const example = async (ruleArgs) => {
 *    const molecule = new MoorhenMolecule(commandCentre, glRef, monomerLibraryPath);
 *
 *    const colourRule = new MoorhenColourRule(
 *      'molecule', "//", "#ffffff", commandCentre
 *    )
 *
 *    colourRule.setParentMolecule(molecule)
 * }
 */
export class ColourRule {
    ruleType: ColourRuleType;
    propertyType: ColourRulePropertyType;
    cid: string;
    color: string;
    multiColourData: string;
    label: string;
    isMultiColourRule: boolean;
    commandCentre: CommandCentre | null;
    parentMolecule: moorhen.Molecule;
    parentRepresentation: moorhen.MoleculeRepresentation;
    applyColourToNonCarbonAtoms: boolean;
    uniqueId: string;
    /** For a "secondary-structure" rule: the colour of each class of residue; null for the default colours. */
    secondaryStructureColours: SecondaryStructureColours | null = null;
    /** What multiColourData was last made from by update(): the molecule's atom list and the colours. */
    private madeFrom: { atoms: object; colours: string } | null = null;
    initFromString: (
        stringifiedObject: string,
        commandCentre: CommandCentre | null,
        molecule: moorhen.Molecule
    ) => moorhen.ColourRule;
    initFromDataObject: (
        data: moorhen.ColourRuleObject,
        commandCentre: CommandCentre | null,
        molecule: moorhen.Molecule
    ) => moorhen.ColourRule;
    parseHexToRgba: (hex: string) => [number, number, number, number];

    constructor(
        ruleType: ColourRuleType,
        cid: string,
        color: string,
        commandCentre: CommandCentre | null,
        isMultiColourRule: boolean = false,
        applyColourToNonCarbonAtoms: boolean = false,
        multiColourData: string = ""
    ) {
        this.cid = cid;
        this.color = withoutAlpha(color);
        this.commandCentre = commandCentre;
        this.applyColourToNonCarbonAtoms = applyColourToNonCarbonAtoms;
        this.isMultiColourRule = isMultiColourRule;
        this.ruleType = ruleType;
        this.multiColourData = multiColourDataWithoutAlpha(multiColourData);
        this.label = cid;
        this.uniqueId = guid();
        this.propertyType = isColourRulePropertyType(ruleType) ? ruleType : null;
    }

    /**
     * Static method that can be used to create a new colour rule from a JSON string representation of a colour rule data object
     * @param {string} stringifiedObject - The JSON string representation of a colour rule data object
    * @param {CommandCentre | null} commandCentre - The command centre instance
     * @param {moorhen.Molecule} molecule - The molecule that will be associated to this colour rule
     * @returns {moorhen.ColourRule} The new colour rule
     */
    static initFromString(
        stringifiedObject: string,
        commandCentre: CommandCentre | null,
        molecule: moorhen.Molecule
    ) {
        const data = JSON.parse(stringifiedObject);
        return ColourRule.initFromDataObject(data, commandCentre, molecule);
    }

    /**
     * Static method that can be used to create a new colour rule from a colour rule data object
     * @param {moorhen.ColourRuleObject} data - The colour rule data object
    * @param {CommandCentre | null} commandCentre - The command centre instance
     * @param {moorhen.Molecule} molecule - The molecule that will be associated to this colour rule
     * @returns {moorhen.ColourRule} The new colour rule
     */
    static initFromDataObject(
        data: moorhen.ColourRuleObject,
        commandCentre: CommandCentre | null,
        molecule: moorhen.Molecule
    ) {
        const colourRule = new ColourRule(
            data.ruleType as ColourRuleType,
            data.cid,
            data.color,
            commandCentre,
            data.isMultiColourRule,
            data.applyColourToNonCarbonAtoms,
            data.isMultiColourRule ? data.args[0] as string : ""
        );
        colourRule.setLabel(data.label);
        colourRule.setParentMolecule(molecule);
        if (colourRule.isSecondaryStructureRule && data.secondaryStructureColours) {
            colourRule.secondaryStructureColours = secondaryStructureColoursFrom(data.secondaryStructureColours);
        }
        return colourRule;
    }

    /**
     * Static method that can be used to parse a HEX string into RGBA
     * @param {string} hex - The HEX string
     * @returns {number[]} A list of numbers corresponding with RGBA
     */
    static parseHexToRgba(hex: string): [number, number, number, number] {
        let [r, g, b, a]: number[] = [];
        if (hex.length > 7) {
            a = ((parseInt(hex.slice(7, 9), 16) / 255) * 1000) / 1000;
            [r, g, b] = hexToRgb(hex.slice(0, 7))
                .replace("rgb(", "")
                .replace(")", "")
                .split(", ")
                .map(item => parseFloat(item));
        } else {
            [r, g, b] = hexToRgb(hex)
                .replace("rgb(", "")
                .replace(")", "")
                .split(", ")
                .map(item => parseFloat(item));
            a = 1.0;
        }
        return [r, g, b, a];
    }

    /**
     * Get a colour rule data object for this colour rule instance
     * @returns {moorhen.ColourRuleObject} The colour rule data object
     */
    objectify() {
        return {
            cid: this.cid,
            color: this.color,
            applyColourToNonCarbonAtoms: this.applyColourToNonCarbonAtoms,
            isMultiColourRule: this.isMultiColourRule,
            ruleType: this.ruleType,
            // Preserve the existing session format while rules use named fields in memory.
            args: this.isMultiColourRule ? [this.multiColourData] : [this.cid, this.color],
            label: this.label,
            uniqueId: this.uniqueId,
            parentMoleculeMolNo: this.parentMolecule ? this.parentMolecule.molNo : null,
            parentRepresentationUniqueId: this.parentRepresentation ? this.parentRepresentation.uniqueId : null,
            // Only where there are any: other rules, and a secondary structure rule in the default colours, are
            // saved as they always were.
            ...(this.isSecondaryStructureRule && this.secondaryStructureColours
                ? { secondaryStructureColours: { ...this.secondaryStructureColours } }
                : {}),
        };
    }

    /** Whether this rule colours by secondary structure (its colours are then worked out by update()). */
    get isSecondaryStructureRule(): boolean {
        return this.propertyType === "secondary-structure";
    }

    /**
     * For a "secondary-structure" rule: set the colour of each class of residue (null for the default colours). The
     * rule takes them at its next update(), which every draw of a representation starts with.
     * @param {SecondaryStructureColours | null} colours - The colours, or null for the default ones
     */
    setSecondaryStructureColours(colours: SecondaryStructureColours | null) {
        this.secondaryStructureColours = colours ? secondaryStructureColoursFrom(colours) : null;
        this.parentMolecule?.colourRulesChanged?.();
    }

    /**
     * Bring a rule whose colours are worked out from the molecule up to date with it: today a "secondary-structure"
     * rule, from the secondary structure Moorhen calculates (src/utils/secondaryStructure) of the molecule's atoms as
     * they are now, in this rule's colours. Every draw of a representation starts with it, so the colours follow
     * the model as it is edited or refined. Nothing is worked out again while neither the atoms nor the colours
     * have changed.
     * @returns {boolean} Whether the rule's colours changed
     */
    async update(): Promise<boolean> {
        if (!this.isSecondaryStructureRule || !this.parentMolecule) return false;
        const atoms = await this.parentMolecule.gemmiAtomsForCid("/*/*/*/*");
        const colours = this.secondaryStructureColours ?? defaultSecondaryStructureColours();
        const key = secondaryStructureColoursKey(colours);
        if (this.madeFrom?.atoms === atoms && this.madeFrom.colours === key) return false;
        this.madeFrom = { atoms, colours: key };
        const data = secondaryStructureColourRules(secondaryStructureOfAtoms(atoms), colours);
        if (data === this.multiColourData) return false;
        this.multiColourData = data;
        return true;
    }

    /**
     * Get a JSON string representation of the colour rule data object for this colour rule instance
     * @returns {string} A JSON string representation of the colour rule data object
     */
    stringify() {
        return JSON.stringify(this.objectify());
    }

    /**
     * Set the label attribute for this colour rule instance
     * @param {string} label - The new label
     */
    setLabel(label: string) {
        this.label = label;
    }

    /**
     * Set the colour of this rule
     * @param {string} color - The new colour (`#rrggbb`; the alpha of a `#rrggbbaa` is dropped)
     */
    setColor(color: string) {
        this.color = withoutAlpha(color);
        this.parentMolecule?.colourRulesChanged?.();
    }

    /**
     * Set the selection this colour rule applies to. The label follows it if it was showing the
     * selection (as it does unless set to a name, e.g. "PLDDT").
     * @param {string} cid - The new CID
     */
    setCid(cid: string) {
        if (this.label === this.cid) {
            this.label = cid;
        }
        this.cid = cid;
        this.parentMolecule?.colourRulesChanged?.();
    }

    setMultiColourData(multiColourData: string) {
        this.multiColourData = multiColourDataWithoutAlpha(multiColourData);
        this.parentMolecule?.colourRulesChanged?.();
    }

    /**
     * Set the molecule instance associated to this colour rule instance
     * @param {moorhen.Molecule} molecule - The molecule instance
     */
    setParentMolecule(molecule: moorhen.Molecule) {
        this.parentMolecule = molecule;
    }

    /**
     * Set the molecule representation associated to this colour rule instance
     * @param {moorhen.MoleculeRepresentation} representation - The molecule representation instance
     */
    setParentRepresentation(representation: moorhen.MoleculeRepresentation) {
        this.parentRepresentation = representation;
        this.parentMolecule = representation.parentMolecule;
    }

    /**
     * Set whether this colour rule should also be applied to non carbon atoms
     * @param {boolean} newVal The new attribute value
     */
    setApplyColourToNonCarbonAtoms(newVal: boolean) {
        this.applyColourToNonCarbonAtoms = newVal;
    }

    /**
     * Get a list of user-defined colour objects that can be passed directly to libcoot API based on this colour rule instance
     * @returns {object[]} The user-defined colour objects. Their alpha is always 1 (see withoutAlpha):
     * the fields can be written directly, so it is dropped here as well as when a rule is made.
     */
    getUserDefinedColours(): {
        cid: string;
        rgba: [number, number, number, number];
        applyColourToNonCarbonAtoms: boolean;
    }[] {
        if (this.isMultiColourRule) {
            return this.multiColourData.split("|").filter(Boolean).map(colour => {
                const [cid, hex] = colour.split("^");
                const [r, g, b] = ColourRule.parseHexToRgba(hex);
                return {
                    cid: withAllAltConfs(cid),
                    rgba: [r / 255, g / 255, b / 255, 1],
                    applyColourToNonCarbonAtoms: this.applyColourToNonCarbonAtoms,
                };
            });
        } else {
            const [r, g, b] = ColourRule.parseHexToRgba(this.color);
            return [
                {
                    // The CID, not the label: a rule can be given a name (molecule.addColourRule's
                    // label), and that name was being sent to Coot as the selection.
                    cid: withAllAltConfs(this.cid),
                    rgba: [r / 255, g / 255, b / 255, 1],
                    applyColourToNonCarbonAtoms: this.applyColourToNonCarbonAtoms,
                },
            ];
        }
    }

    /** Get the colour-rule payload expected by Coot's non-bond commands. */
    getCootColourRuleArgs(): [string] | [string, string] {
        if (!this.isMultiColourRule) return [withAllAltConfs(this.cid), withoutAlpha(this.color)];
        // CID^colour entries joined by "|": each CID widened, the colours without an alpha.
        const entries = this.multiColourData.split("|").map(entry => {
            const caret = entry.lastIndexOf("^");
            return caret < 0 ? entry : `${withAllAltConfs(entry.slice(0, caret))}^${withoutAlpha(entry.slice(caret + 1))}`;
        });
        return [entries.join("|")];
    }

    /**
     * Use libcoot API to apply this colour rule
    * @param {string} [style] - The style of the molecule representation associated with this colour rule. Defaults to the parent representation's style.
     */
    async apply(style?: string) {
        const _style = style ?? this.parentRepresentation.style;
        const workerCommand = this.parentMolecule?.moorhenInstance?.workerCommand;
        if (!_style || !this.parentMolecule || !workerCommand) {
            console.warn(
                "Cannot apply colour rule without a parent molecule (and its Moorhen instance), or a representation style defined. Doing nothing..."
            );
        } else if (["CBs", "VdwSpheres", "ligands", "CAs"].includes(_style)) {
            const userDefinedColours = this.getUserDefinedColours();
            await workerCommand.set_bond_colours(this.parentMolecule.molNo, userDefinedColours, this.applyColourToNonCarbonAtoms);
        } else if (this.isMultiColourRule) {
            const [selectionsAndColours] = this.getCootColourRuleArgs();
            await workerCommand.add_colour_rules_multi(this.parentMolecule.molNo, selectionsAndColours);
        } else {
            const [cid, colour] = this.getCootColourRuleArgs() as [string, string];
            await workerCommand.add_colour_rule(this.parentMolecule.molNo, cid, colour);
        }
    }
}

/** A colour rule as plain data (see ColourRule.objectify), e.g. to save it in a scene or a session */
export type ColourRuleData = ReturnType<ColourRule["objectify"]>;
