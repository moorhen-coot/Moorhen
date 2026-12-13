import { rebuildsSettled, trackRebuild } from "../../src/utils/bufferRebuilds";

const later = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

describe("rebuildsSettled", () => {
    test("resolves at once when nothing is being rebuilt", async () => {
        await expect(rebuildsSettled({})).resolves.toBeUndefined();
    });

    test("waits for every rebuild running, and for one that fails", async () => {
        const owner = {};
        const order: string[] = [];
        trackRebuild(
            owner,
            later(30).then(() => void order.push("first"))
        );
        trackRebuild(
            owner,
            later(60).then(() => {
                order.push("second");
                throw new Error("a rebuild that fails still ends");
            })
        );
        await rebuildsSettled(owner);
        order.push("settled");
        expect(order).toEqual(["first", "second", "settled"]);
    });

    test("waits for a rebuild started by an effect a task later", async () => {
        const owner = {};
        let rebuilt = false;
        setTimeout(
            () =>
                trackRebuild(
                    owner,
                    later(30).then(() => void (rebuilt = true))
                ),
            0
        );
        await rebuildsSettled(owner);
        expect(rebuilt).toBe(true);
    });

    test("does not wait for another owner's rebuilds", async () => {
        const other = {};
        let otherDone = false;
        trackRebuild(
            other,
            later(200).then(() => void (otherDone = true))
        );
        await rebuildsSettled({});
        expect(otherDone).toBe(false);
        await rebuildsSettled(other);
    });
});
