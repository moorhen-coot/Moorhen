/*
 * Picking a 3D object exactly: the pick ray against each instance's own triangles, wherever on
 * the shape the pointer is - not only near one of its seventeen sample points.
 */
import { describe, expect, it } from "@jest/globals";
import { exactInstancesOf, instanceHits } from "../../src/WebGLgComponents/instancePick";
import { IDENTITY_ORIENTATION, createMeshInstances } from "../../src/WebGLgComponents/meshInstancing";
import { getEllipsoid } from "../../src/WebGLgComponents/shapeGeometry";

const sphere = getEllipsoid(1, 1, 1, 32, 32);
/** A ray straight down z through (x, y). */
const down = (x: number, y: number): [number[], number[]] => [[x, y, 100], [x, y, -100]];

describe("exact instance picking", () => {
    it("finds a big sphere anywhere on its face, and enters it where the sphere is", () => {
        // A sphere of radius 30 at (10, 0, 0): as big as one drawn round a molecule.
        const info = exactInstancesOf(sphere.vertices, sphere.idx, [10, 0, 0], [30, 30, 30], IDENTITY_ORIENTATION, [1, 0.5, 0.5, 1], 17);
        // Just off the pole: a ray exactly through a vertex where many triangles meet can slip between
        // them (rayMesh.ts), which a pointer will not do.
        for (const [x, y] of [[10.3, 0.2], [30, 15], [-10, -10], [10, 28]]) {
            const hits = instanceHits(info, ...down(x, y));
            expect(hits).toHaveLength(1);
            const r2 = (x - 10) ** 2 + y ** 2;
            const zs = [hits[0].hit.entry.point[2], hits[0].hit.exit.point[2]].sort((a, b) => a - b);
            // The faceted sphere is a little inside the true one.
            expect(zs[1]).toBeGreaterThan(Math.sqrt(900 - r2) * 0.97);
            expect(zs[1]).toBeLessThanOrEqual(Math.sqrt(900 - r2) + 1e-6);
            expect(zs[0]).toBeCloseTo(-zs[1], 6);
        }
        expect(instanceHits(info, ...down(10, 31))).toHaveLength(0);
        expect(instanceHits(info, ...down(45, 0))).toHaveLength(0);
    });

    it("places each instance by its own size and turn", () => {
        // Two ellipsoids, 2 long in x and 1 across, the second turned a quarter about z so that its
        // long axis lies along y, at (20, 0, 0).
        const quarter = [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
        const info = exactInstancesOf(
            sphere.vertices, sphere.idx,
            [0, 0, 0, 20, 0, 0], [2, 1, 1, 2, 1, 1], [...IDENTITY_ORIENTATION, ...quarter],
            [1, 1, 1, 1, 1, 1, 1, 0.4], 17
        );
        expect(instanceHits(info, ...down(1.5, 0)).map(h => h.instance)).toEqual([0]);
        expect(instanceHits(info, ...down(0, 1.5))).toEqual([]);
        expect(instanceHits(info, ...down(20, 1.5)).map(h => h.instance)).toEqual([1]);
        expect(instanceHits(info, ...down(21.5, 0))).toEqual([]);
        // Seen through by its alpha.
        expect(info.seeThrough).toEqual([false, true]);
    });

    it("leaves out an instance of no size, which cannot be hit", () => {
        const info = exactInstancesOf(sphere.vertices, sphere.idx, [0, 0, 0], [0, 1, 1], IDENTITY_ORIENTATION, [1, 1, 1, 1], 17);
        expect(info.inverses).toEqual([null]);
        expect(instanceHits(info, ...down(0, 0))).toEqual([]);
    });
});

describe("which instanced buffers are picked exactly", () => {
    const emitted = (options?: { exactPick?: boolean }) => {
        const meshes = createMeshInstances("kind", options);
        meshes.setInstanceTag("object-1");
        meshes.addInstance("sphere", () => sphere, [0, 0, 0], [30, 30, 30], IDENTITY_ORIENTATION, [1, 1, 1, 1]);
        const objects: any[] = [];
        meshes.emit(objects);
        return objects[0].pick_info;
    };

    it("3D objects ask for it, and keep their sample points for a near miss", () => {
        const info = emitted({ exactPick: true });
        expect(info.exact_instances).toBeDefined();
        expect(info.exact_instances.stride).toBe(info.pick_points.length);
        expect(info.instance_tags).toEqual(["object-1"]);
    });

    it("the handles do not: a thin arrow is easier to take with a generous tolerance", () => {
        expect(emitted().exact_instances).toBeUndefined();
    });
});
