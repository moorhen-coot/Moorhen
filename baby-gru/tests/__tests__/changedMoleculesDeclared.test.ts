/**
 * Every worker command that changes a molecule's atoms says so (`changesMolecules`): the worker queue raises the
 * molecule's revision from that, and nothing else tells the molecule that its gemmi structure is out of date
 * (.roadmaps/worker-state.md, phase 1).
 *
 * Checked against Coot itself: `auditChangedMolecules` compares the atoms of every model molecule before and after
 * each command, whatever the command claims. The steps below go through the wrapper's editing commands and the
 * molecule methods built on them; a new command that changes atoms belongs here.
 *
 * Run but not seen changing atoms on this model, so not checked: shift_field_b_factor_refinement. Not run: jed_flip
 * (it needs the ligand's dictionary, and in the test build of the Coot module a second refinement after a
 * dictionary was read for every molecule stops the module), match_ligand_torsions_and_position_using_cid,
 * fit_ligand and fit_ligand_right_here (they need a ligand to fit). All of them name their molecule.
 */
import { ungzip } from "node-gzip";
import fs from "fs";
import path from "path";
import {
    auditChangedMolecules,
    createCloudInstance,
    flush,
    getCootModule,
    jobUrl,
    loadCootModules,
    type ChangedMoleculesAudit,
    type CloudInstance,
} from "./cloudHost/cloudHostHarness";

jest.setTimeout(300_000);

let cloud: CloudInstance;
let audit: ChangedMoleculesAudit;

beforeAll(loadCootModules);
afterEach(async () => {
    audit?.stop();
    await cloud?.cleanup();
});

/** The rotamer tables the command centre fetches the first time a rotamer command runs */
const loadRotamerTables = async () => {
    const cootModule = getCootModule();
    for (const archive of ["rota_other-data.tar.gz", "rota_arg_lys-data.tar.gz"]) {
        const tar = await ungzip(fs.readFileSync(path.join(__dirname, "..", "..", "public", "MoorhenAssets", archive)));
        cootModule.FS_createDataFile("data_tmp", archive, tar, true, true);
        cootModule.unpackCootDataFile(`data_tmp/${archive}`, false, "", "");
        cootModule.FS_unlink(`data_tmp/${archive}`);
    }
    (cloud.commandCentre as any).moleculesContainer.fill_rotamer_probability_tables();
};

test("commands that change atoms name the molecules they change", async () => {
    cloud = await createCloudInstance();
    const { instance, store } = cloud;
    const { workerCommand } = instance;
    await loadRotamerTables();

    const [entry] = await instance.files.loadFiles({ url: jobUrl("5a3h.pdb"), filename: "5a3h.pdb" }, "cloud");
    const model = instance.getMolecule(entry.uniqueID);
    const [otherEntry] = await instance.files.loadFiles({ url: jobUrl("5a3h.pdb"), filename: "other.pdb" }, "cloud");
    const other = instance.getMolecule(otherEntry.uniqueID);
    // With the observed data, for the B-factor refinement
    const reflection = { Fobs: "FP", SigFobs: "SIGFP", FreeR: "FREE" };
    await instance.files.loadMtz(
        jobUrl("5a3h_sigmaa.mtz"),
        [
            { name: "map", columns: { F: "FWT", PHI: "PHWT", ...reflection }, calcStructFact: true, active: true },
            { name: "diff-map", columns: { F: "DELFWT", PHI: "PHDELWT" }, isDifference: true },
        ],
        "cloud"
    );
    const map = store.getState().generalStates.activeMap;
    expect(map).toBeTruthy();
    const differenceMap = store.getState().maps.find(item => item.isDifference);
    await flush(100);
    const imol = model.molNo;
    await workerCommand.set_make_backups(true);
    await workerCommand.set_imol_refinement_map(map.molNo);

    audit = auditChangedMolecules(cloud);
    // What each step was meant to do did not always happen (a command Coot refuses on this model): those are
    // listed with the failure, and the commands that did change atoms are checked at the end
    const failed: string[] = [];
    const step = async (name: string, run: () => Promise<unknown>) => {
        try {
            await run();
        } catch (err) {
            failed.push(`${name}: ${err instanceof Error ? err.message : err}`);
        }
        // Let what the command started (drawing, a backup) finish before the next one
        await flush(20);
    };

    // ---- Editing ----
    await step("set_occupancy", () => workerCommand.set_occupancy(imol, "//A/10", 0.5));
    await step("multiply_residue_temperature_factors", () => workerCommand.multiply_residue_temperature_factors(imol, "//A/10", 1.5));
    await step("flipPeptide_cid", () => workerCommand.flipPeptide_cid(imol, "//A/20/C", ""));
    await step("side_chain_180", () => workerCommand.side_chain_180(imol, "//A/101/CA"));
    await step("cis_trans_convert", () => workerCommand.cis_trans_convert(imol, "//A/30/CA"));
    await step("mutate", () => workerCommand.mutate(imol, "//A/40", "ALA"));
    await step("delete_using_cid", () => workerCommand.delete_using_cid(imol, "//A/50/CB", "LITERAL"));
    await step("fill_partial_residue", () => workerCommand.fill_partial_residue(imol, "A", 50, ""));
    await step("auto_fit_rotamer", () => workerCommand.auto_fit_rotamer(imol, "A", 103, "", "", map.molNo));
    await step("add_alternative_conformation", () => workerCommand.add_alternative_conformation(imol, "//A/60"));
    await step("add_terminal_residue_directly_using_cid", () => workerCommand.add_terminal_residue_directly_using_cid(imol, "//A/303"));
    await step("add_hydrogen_atoms", () => workerCommand.add_hydrogen_atoms(imol));
    await step("delete_hydrogen_atoms", () => workerCommand.delete_hydrogen_atoms(imol));
    await step("eigen_flip_ligand", () => workerCommand.eigen_flip_ligand(imol, "//B/2"));
    await step("change_chain_id", () => workerCommand.change_chain_id(imol, "B", "L", false, 0, 0));
    await step("undo", () => workerCommand.undo(imol));
    await step("redo", () => workerCommand.redo(imol));
    await step("new_positions_for_residue_atoms", async () => {
        const atoms = await model.gemmiAtomsForCid("//A/70");
        // Atom names padded as in a PDB file, which is how Coot finds the atoms (as transformedCachedAtomsAsMovedAtoms)
        const padded = (atom: { name: string; element: string }) => (atom.element.length === 2 ? atom.name : ` ${atom.name}`).padEnd(4, " ");
        await workerCommand.new_positions_for_residue_atoms(imol, [atoms.map(atom => ({ ...atom, name: padded(atom), x: atom.x + 0.3 }))]);
    });

    // ---- Rotamers, on a fragment as the rotamer control does ----
    await step("rotamers", async () => {
        const fragment = await model.copyFragmentUsingCid("//A/103", false);
        await workerCommand.change_to_next_rotamer(fragment.molNo, "//A/103", "");
        await workerCommand.change_to_next_rotamer(fragment.molNo, "//A/103", "");
        await workerCommand.change_to_previous_rotamer(fragment.molNo, "//A/103", "");
        await workerCommand.change_to_next_rotamer(fragment.molNo, "//A/103", "");
        await workerCommand.change_to_first_rotamer(fragment.molNo, "//A/103", "");
        await workerCommand.change_to_next_rotamer(fragment.molNo, "//A/103", "");
        await workerCommand.replace_fragment(imol, fragment.molNo, "//A/103");
        await fragment.delete(true);
    });

    // ---- Fitting and refinement ----
    await step("rigid_body_fit", () => workerCommand.rigid_body_fit(imol, "//A/80-85", map.molNo));
    await step("fit_to_map_by_random_jiggle_using_cid", () => workerCommand.fit_to_map_by_random_jiggle_using_cid(imol, "//A/110-115", 50, 1));
    await step("fit_to_map_by_random_jiggle_with_blur_using_cid", () =>
        workerCommand.fit_to_map_by_random_jiggle_with_blur_using_cid(imol, map.molNo, "//A/120-125", 20, 50, 1)
    );
    await step("refine_residues_using_atom_cid", () => workerCommand.refine_residues_using_atom_cid(imol, "//A/130", "TRIPLE", 4000));
    await step("refine_residue_range", () => workerCommand.refine_residue_range(imol, "A", 140, 144, 4000));
    await step("refineResiduesUsingAtomCidAnimated", () => model.refineResiduesUsingAtomCidAnimated("//A/150", map, 2, false, false));
    await step("minimize_energy", () => workerCommand.minimize_energy(imol, "//A/160-164", 50, false, 20, false, 1, true));
    await step("dragging atoms", async () => {
        const fragment = await model.copyFragmentForRefinement(["//A/170"], map, false, false);
        const [atom] = await model.gemmiAtomsForCid("//A/170/CA");
        await workerCommand.add_target_position_restraint_and_refine(fragment.molNo, "//A/170/CA", atom.x + 1, atom.y, atom.z, 50);
        await workerCommand.clear_target_position_restraints(fragment.molNo);
        await workerCommand.refine(fragment.molNo, 50);
        await model.mergeFragmentFromRefinement("//A/170", fragment, true, false);
    });
    await step("extra restraints", async () => {
        await workerCommand.generate_local_self_restraints(imol, 4.2, "//A/180-185");
        await workerCommand.clear_extra_restraints(imol);
    });
    await step("shift_field_b_factor_refinement", () => workerCommand.shift_field_b_factor_refinement(imol, map.molNo));
    await step("add_water", () => workerCommand.add_water(imol, map.molNo));
    await step("pepflips_using_difference_map", () => workerCommand.pepflips_using_difference_map(imol, differenceMap.molNo, 3));

    // ---- Moving, superposing and merging molecules ----
    await step("move_molecule_to_new_centre", () => workerCommand.move_molecule_to_new_centre(other.molNo, 0, 0, 0));
    await step("SSM_superpose", () => workerCommand.SSM_superpose(imol, "A", other.molNo, "A"));
    await step("move_molecule_to_new_centre", () => workerCommand.move_molecule_to_new_centre(other.molNo, 0, 0, 0));
    await step("lsq_superpose", async () => {
        await workerCommand.clear_lsq_matches();
        await workerCommand.add_lsq_superpose_match("A", 10, 100, "A", 10, 100, 1);
        await workerCommand.lsq_superpose(imol, other.molNo);
    });
    await step("mergeMolecules", async () => {
        const fragment = await other.copyFragmentUsingCid("//A/200-205", false);
        await workerCommand.change_chain_id(fragment.molNo, "A", "Q", false, 0, 0);
        await model.mergeMolecules([fragment], false, false);
        await fragment.delete();
    });
    await step("replace_molecule_by_model_from_string", async () => other.replaceModelWithCoordData(await model.getAtoms()));
    await flush(100);

    // The commands seen changing atoms: all those the steps were written for
    const expected = [
        "set_occupancy",
        "multiply_residue_temperature_factors",
        "flipPeptide_cid",
        "side_chain_180",
        "cis_trans_convert",
        "mutate",
        "delete_using_cid",
        "fill_partial_residue",
        "auto_fit_rotamer",
        "add_alternative_conformation",
        "add_terminal_residue_directly_using_cid",
        "add_hydrogen_atoms",
        "delete_hydrogen_atoms",
        "eigen_flip_ligand",
        "change_chain_id",
        "undo",
        "redo",
        "shim_new_positions_for_residue_atoms",
        "change_to_next_rotamer",
        "change_to_previous_rotamer",
        "change_to_first_rotamer",
        "replace_fragment",
        "rigid_body_fit",
        "fit_to_map_by_random_jiggle_using_cid",
        "fit_to_map_by_random_jiggle_with_blur_using_cid",
        "refine_residues_using_atom_cid",
        "refine_residue_range",
        "refine",
        "minimize_energy",
        "add_target_position_restraint_and_refine",
        "add_waters",
        "move_molecule_to_new_centre",
        "SSM_superpose",
        "lsq_superpose",
        "merge_molecules",
        "replace_molecule_by_model_from_string",
    ];
    expect(audit.undeclared).toEqual([]);
    expect(failed).toEqual([]);
    expect(expected.filter(command => !audit.changing.has(command))).toEqual([]);
});
