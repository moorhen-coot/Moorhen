/**
 * Links (struct_conn / LINK records) whose two atoms are drawn by two different bond
 * representations.
 *
 * Coot draws a link as a dashed bond, but only inside one bonds mesh: it copies a
 * representation's selection into a molecule of its own (create_mmdbmanager_from_atom_selection)
 * and carries over the links that have both atoms in that copy. A lysine in one representation
 * and the ligand it is bonded to in another (issue #639: 1ZAI, LYS A 229 NZ - 2FP A 3001 C2)
 * each have one end, so neither draws the link and it disappears.
 *
 * The rules here, in order:
 *  - Only bond representations count (CBs and ligands), visible ones, and only for atoms they
 *    actually hold. A link with an end that no bond representation draws is not drawn: half of a
 *    link pointing at a ribbon, or at nothing, is not a link.
 *  - If one visible bond representation holds both atoms, Coot is drawing the link there already
 *    and it is left alone: two sets of dashes over each other, in two styles, would be worse than
 *    one.
 *  - Otherwise the link is drawn once, in the style of one of the representations involved - its
 *    "owner". The owner is the one holding the polymer (protein or nucleic acid) end, so a
 *    protein-ligand link looks like the protein. When both ends or neither are polymer the
 *    representation listed first wins, so the choice at least does not change from one redraw
 *    to the next.
 *
 * Which links are real is decided where it is for every other link: by Coot. The candidates come
 * from the gemmi structure's connections, the same list Coot builds its links from when it reads
 * a file, and each is drawn by asking Coot for the bonds of the two atoms alone. If Coot would not
 * draw it - an alt-loc that does not match, say - that comes back empty and nothing is drawn.
 */
import { moorhen } from "../../types/moorhen";
import { nucleotideCodesThreeToOne, residueCodesThreeToOne } from "../enums";

/** The representation styles whose bonds meshes draw links. */
export const LINK_BOND_STYLES: string[] = ["CBs", "ligands"];

export type LinkEnd = {
    chain: string;
    /** As gemmi writes it, and as the atom lists of the representations hold it: "229", "52A". */
    resNo: string;
    seqNum: number;
    insCode: string;
    resName: string;
    atomName: string;
    altLoc: string;
};

/**
 * `type`: gemmi's connection type ("covale", "disulf", "hydrog", "metalc", "unknown"); `asu`: whether the second atom is
 * in the same asymmetric unit ("same"), a symmetry copy ("different"), or either ("any"). Either missing where gemmi
 * did not say.
 */
export type ConnectionLink = { name: string; end1: LinkEnd; end2: LinkEnd; type?: string; asu?: string };

const CONNECTION_TYPES = ["covale", "disulf", "hydrog", "metalc", "unknown"];
const ASUS = ["same", "different", "any"];
/** An embind enum value's name, from its number (gemmi's own order), or undefined */
const enumName = (value: unknown, names: string[]): string | undefined => {
    const n = typeof value === "number" ? value : (value as { value?: unknown } | null | undefined)?.value;
    return typeof n === "number" ? names[n] : undefined;
};

/** A representation as this planner needs to see it. */
export type LinkCandidateRepresentation = {
    uniqueId: string;
    style: string;
    visible: boolean;
    restrictToNeighbours?: boolean;
    hbondedTo?: boolean;
    /** The atoms the representation draws: its first buffer's `atoms`. */
    atoms: moorhen.AtomInfo[] | null | undefined;
};

export type PlannedLink = {
    /** Model number, as the atom lists give it. */
    model: string;
    link: ConnectionLink;
    ownerId: string;
};

const charCodeToString = (code: number | string): string => {
    if (typeof code === "string") return code.trim();
    return code > 32 ? String.fromCharCode(code) : "";
};

/** Read gemmi's connections into plain objects, deleting the embind copies as it goes. */
export const readConnections = (structure: any): ConnectionLink[] => {
    const links: ConnectionLink[] = [];
    if (!structure || structure.isDeleted?.()) return links;
    const connections = structure.connections;
    const n = connections.size();
    const readEnd = (address: any): LinkEnd | null => {
        const resId = address.res_id;
        const seqId = resId.seqid;
        const num = seqId.num;
        const hasNum = typeof num === "number" ? true : num.has_value();
        const seqNum = typeof num === "number" ? num : num.value;
        const end: LinkEnd = {
            chain: address.chain_name,
            resNo: seqId.str(),
            seqNum,
            insCode: charCodeToString(seqId.icode),
            resName: resId.name,
            atomName: address.atom_name,
            altLoc: charCodeToString(address.altloc),
        };
        num.delete?.();
        seqId.delete?.();
        resId.delete?.();
        return hasNum ? end : null;
    };
    for (let i = 0; i < n; i++) {
        const connection = connections.get(i);
        const partner1 = connection.partner1;
        const partner2 = connection.partner2;
        const end1 = readEnd(partner1);
        const end2 = readEnd(partner2);
        if (end1 && end2) links.push({ name: connection.name, end1, end2, type: enumName(connection.type, CONNECTION_TYPES), asu: enumName(connection.asu, ASUS) });
        partner1.delete?.();
        partner2.delete?.();
        connection.delete?.();
    }
    connections.delete?.();
    return links;
};

const endKey = (chain: string, resNo: string, atomName: string, altLoc: string) => `${chain}/${resNo}/${atomName}:${altLoc}`;
const linkEndKey = (end: LinkEnd) => endKey(end.chain, end.resNo, end.atomName, end.altLoc);

export const isPolymerResidue = (resName: string): boolean =>
    Object.hasOwn(residueCodesThreeToOne, resName) || Object.hasOwn(nucleotideCodesThreeToOne, resName);

/** Whether a representation can hold one end of a link. */
export const isLinkCandidate = (representation: LinkCandidateRepresentation): boolean =>
    representation.visible &&
    LINK_BOND_STYLES.includes(representation.style) &&
    // These draw a selection worked out at draw time, not the atoms their `cid` names, so their
    // atom lists cannot be trusted to say what is on screen.
    !representation.restrictToNeighbours &&
    !representation.hbondedTo &&
    (representation.atoms?.length ?? 0) > 0;

/**
 * The links to draw between representations, each with the representation whose style it takes.
 * `representations` in the molecule's order: that order breaks ties between owners.
 *
 * `participants`, if given, is filled with every representation that holds an end of any link,
 * drawn here or not. Those are the ones whose later changes can change the answer even once they
 * stop being bond representations: one restyled from CBs to MetaBalls no longer holds its end,
 * and the molecule has to hear about it.
 */
export const planCrossRepresentationLinks = (
    links: ConnectionLink[],
    representations: LinkCandidateRepresentation[],
    participants?: Set<string>
): PlannedLink[] => {
    if (links.length === 0) return [];
    const candidates = representations.filter(isLinkCandidate);
    if (candidates.length === 0) return [];

    // Which representations hold each link atom, per model. Only link atoms are recorded, so this
    // is one pass over the atom lists with a set lookup per atom, and no set of every atom.
    const wanted = new Set<string>();
    for (const link of links) {
        wanted.add(linkEndKey(link.end1));
        wanted.add(linkEndKey(link.end2));
    }
    const holders = new Map<string, Set<number>>();
    const models = new Set<string>();
    candidates.forEach((representation, index) => {
        for (const atom of representation.atoms) {
            const key = endKey(atom.chain_id, atom.res_no, atom.name, atom.alt_loc ?? "");
            if (!wanted.has(key)) continue;
            const modelKey = `${atom.mol_name}|${key}`;
            models.add(atom.mol_name);
            let set = holders.get(modelKey);
            if (!set) holders.set(modelKey, (set = new Set()));
            set.add(index);
            participants?.add(representation.uniqueId);
        }
    });

    const planned: PlannedLink[] = [];
    for (const model of models) {
        for (const link of links) {
            const holders1 = holders.get(`${model}|${linkEndKey(link.end1)}`);
            const holders2 = holders.get(`${model}|${linkEndKey(link.end2)}`);
            if (!holders1 || !holders2) continue;
            // One representation with both ends: Coot draws it there.
            if ([...holders1].some(index => holders2.has(index))) continue;
            const polymer1 = isPolymerResidue(link.end1.resName);
            const polymer2 = isPolymerResidue(link.end2.resName);
            let ownerPool: number[];
            if (polymer1 && !polymer2) ownerPool = [...holders1];
            else if (polymer2 && !polymer1) ownerPool = [...holders2];
            else ownerPool = [...holders1, ...holders2];
            const owner = Math.min(...ownerPool);
            planned.push({ model, link, ownerId: candidates[owner].uniqueId });
        }
    }
    return planned;
};

/** An mmdb atom CID for one end of a link in one model. */
export const linkEndCid = (model: string, end: LinkEnd): string => {
    const residue = end.insCode ? `${end.seqNum}.${end.insCode}` : `${end.seqNum}`;
    const atom = end.altLoc ? `${end.atomName}:${end.altLoc}` : end.atomName;
    return `/${model}/${end.chain}/${residue}/${atom}`;
};

const residueKey = (model: string, end: LinkEnd) => `${model}/${end.chain}/${end.resNo}`;

/**
 * Group one owner's links into as few Coot selections as possible.
 *
 * Coot draws every bond between the atoms it is given, not only the link. Two atoms from
 * different links in the same residue (a sugar linked at O4 and at C1) can be bonded to each
 * other by the dictionary, and that bond would come back drawn as if it belonged here. So a
 * residue appears at most once in a group, and the link ends in a group never share a residue.
 */
export const groupLinksForCoot = (links: PlannedLink[]): string[] => {
    const groups: { residues: Set<string>; cids: string[] }[] = [];
    for (const { model, link } of links) {
        const residues = [residueKey(model, link.end1), residueKey(model, link.end2)];
        let group = groups.find(g => !residues.some(r => g.residues.has(r)));
        if (!group) groups.push((group = { residues: new Set(), cids: [] }));
        residues.forEach(r => group.residues.add(r));
        group.cids.push(linkEndCid(model, link.end1), linkEndCid(model, link.end2));
    }
    return groups.map(group => group.cids.join("||"));
};
