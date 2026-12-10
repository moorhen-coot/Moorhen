import { createCloudInstance, flush, jobUrl, loadCootModules } from "./cloudHost/cloudHostHarness";
jest.setTimeout(300_000);
beforeAll(loadCootModules);
test("scratch", async () => {
    const out: string[] = [];
    for (const fileName of ["5a3h.pdb", "6owe.cif", "3j2w.pdb"]) {
        const cloud = await createCloudInstance();
        const [entry] = await cloud.instance.files.loadFiles({ url: jobUrl(fileName), filename: fileName }, "cloud");
        await flush(50);
        const molecule = cloud.instance.getMolecule(entry.uniqueID);
        await molecule.deleteCid("//A/10", true);
        const capsule = cloud.instance.getTimeCapsuleRef().current;
        const t0 = performance.now();
        const session = await capsule.fetchSession(false);
        const t1 = performance.now();
        const text = JSON.stringify(session);
        const t2 = performance.now();
        const atoms = (await cloud.instance.workerCommand.get_number_of_atoms(molecule.molNo)) as number;
        const coords = (session as any).moleculeData.reduce((n: number, m: any) => n + (m.coordString?.length ?? 0), 0);
        out.push(`${fileName}: ${atoms} atoms; session ${(text.length / 1e6).toFixed(2)} MB of which coordinates ${(coords / 1e6).toFixed(2)} MB; fetchSession ${(t1 - t0).toFixed(0)} ms, stringify ${(t2 - t1).toFixed(0)} ms; history step ${cloud.instance.structureHistory.size.atoms} atoms`);
        await cloud.cleanup();
    }
    throw new Error("\n" + out.join("\n"));
});
