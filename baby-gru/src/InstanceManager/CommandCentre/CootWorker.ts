import { libcootApi } from "../../types/libcoot"
import { emscriptem } from "../../types/emscriptem"
import { privateer } from "../../types/privateer";
import { gemmi } from "../../types/gemmi";

let cootModule: libcootApi.CootModule;
let molecules_container: libcootApi.MoleculesContainerJS;


/**
 * Set Coot's colour map for maps coloured by another map, from a gradient as the gradient picker gives it (stops
 * 0-1, colours 0-255).
 */
const setColourMapForMapColouredByOtherMap = (colourTable: [number, [number, number, number]][]) => {
    const theVector = new cootModule.vector_pair_double_vector_double()
    const colours: emscriptem.vector<number>[] = []
    colourTable.forEach(([stop, [r, g, b]]) => {
        const colour = new cootModule.VectorDouble()
        colour.push_back(r / 255)
        colour.push_back(g / 255)
        colour.push_back(b / 255)
        colours.push(colour)
        theVector.push_back({ first: stop, second: colour } as libcootApi.DoublePairDoubleJS)
    })
    const result = molecules_container.set_colour_map_for_map_coloured_by_other_map(theVector)
    // Copied by Coot
    colours.forEach(colour => colour.delete())
    theVector.delete()
    return result
}

const guid = () => {
    var d = Date.now();
    var uuid = 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
        var r = (d + Math.random() * 16) % 16 | 0;
        d = Math.floor(d / 16);
        return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
    });
    return uuid;
}

// @ts-ignore
const print = (msg) => {
    console.log(msg)
}

// @ts-ignore
const printErr = (msg) => {
    console.error(msg)
}

const parseMonLibListCif = (fileContents: string): libcootApi.compoundInfo[] => {
    const table = cootModule.parse_mon_lib_list_cif(fileContents)
    const tableSize = table.size()

    let result: libcootApi.compoundInfo[] = []
    for (let i = 0; i < tableSize; i++) {
        const compound = table.get(i)
        result.push({
            three_letter_code: compound.three_letter_code,
            // @ts-ignore
            name: compound.name.replaceAll("'", "").toLowerCase()
        })
    }

    table.delete()
    return result
}

const ensureCootModuleDirectory = (dirPath: string) => {
    const parts = dirPath.split("/").filter(part => part.length > 0)
    let currentPath = ""
    parts.forEach(part => {
        currentPath = currentPath ? `${currentPath}/${part}` : part
        try {
            cootModule.FS.mkdir(currentPath)
        } catch (_err) {
            // Existing MEMFS directories throw; that is fine here.
        }
    })
}

const TAR_BLOCK = 512

const isGzip = (data: Uint8Array) => data.length > 2 && data[0] === 0x1F && data[1] === 0x8B

/** Read a NUL-terminated ASCII field from a tar header. */
const tarString = (block: Uint8Array, start: number, length: number) => {
    let end = start
    while (end < start + length && block[end] !== 0) end++
    return new TextDecoder().decode(block.subarray(start, end))
}

/** Read an octal number field from a tar header. */
const tarOctal = (block: Uint8Array, start: number, length: number) => {
    const text = tarString(block, start, length).trim()
    return text ? parseInt(text, 8) : 0
}

/**
 * Unpack a .tar or .tar.gz archive of Coot data into the in-memory filesystem, relative to its
 * current directory, as unpackCootDataFile does. Done here rather than in the WASM because that
 * path inflates into a temporary file, then copies each member out 512 bytes at a time (each
 * write growing the file) and logs a line per entry, and it leaves the inflated .tar behind in
 * memory. Here gzip is undone by the browser's native DecompressionStream and each file is
 * written with one call.
 *
 * Handles ustar names (with prefix), GNU long names ('L') and pax 'path' records ('x'), which
 * covers the archives CMake writes. Skips macOS AppleDouble "._" entries, which the Mac builds
 * add to the archives.
 */
const unpackTarArchive = async (archive: Uint8Array): Promise<number> => {
    let tar = archive
    if (isGzip(archive)) {
        const stream = new Blob([archive as unknown as BlobPart]).stream().pipeThrough(new DecompressionStream("gzip"))
        tar = new Uint8Array(await new Response(stream).arrayBuffer())
    }

    const madeDirectories = new Set<string>()
    const makeDirectory = (dir: string) => {
        if (dir && !madeDirectories.has(dir)) {
            ensureCootModuleDirectory(dir)
            madeDirectories.add(dir)
        }
    }

    let fileCount = 0
    let longName: string | null = null
    let offset = 0
    while (offset + TAR_BLOCK <= tar.length) {
        const header = tar.subarray(offset, offset + TAR_BLOCK)
        if (header.every(byte => byte === 0)) break
        const size = tarOctal(header, 124, 12)
        const type = String.fromCharCode(header[156] || 0x30)
        const dataStart = offset + TAR_BLOCK
        offset = dataStart + Math.ceil(size / TAR_BLOCK) * TAR_BLOCK

        if (type === "L") {
            longName = tarString(tar, dataStart, size)
            continue
        }
        if (type === "x") {
            const pax = new TextDecoder().decode(tar.subarray(dataStart, dataStart + size))
            const match = pax.match(/^\d+ path=(.*)$/m)
            if (match) longName = match[1]
            continue
        }

        let name = longName ?? tarString(header, 0, 100)
        if (longName === null) {
            // A ustar header can split a long path into prefix and name.
            const prefix = tarString(header, 257, 5) === "ustar" ? tarString(header, 345, 155) : ""
            if (prefix) name = `${prefix}/${name}`
        }
        longName = null
        name = name.replace(/^\.\//, "").replace(/\/+$/, "")
        const baseName = name.split("/").pop() ?? ""
        if (!name || name === "." || baseName.startsWith("._")) continue

        if (type === "5") {
            makeDirectory(name)
        } else if (type === "0" || type === "\0" || type === "7") {
            const slash = name.lastIndexOf("/")
            const parent = slash >= 0 ? name.slice(0, slash) : "."
            makeDirectory(slash >= 0 ? parent : "")
            try {
                cootModule.FS_unlink(name)
            } catch (_err) {
                // Not there yet, which is the usual case.
            }
            // canOwn is false, so MEMFS copies just this file's bytes out of the archive.
            cootModule.FS_createDataFile(parent, baseName, tar.subarray(dataStart, dataStart + size), true, true, false)
            fileCount++
        }
        // Links, devices and FIFOs are skipped, as unpackCootDataFile skips them.
    }
    return fileCount
}

/**
 * Unpack a Coot data archive, using the JavaScript unpacker where the browser has
 * DecompressionStream (all current browsers) and unpackCootDataFile in the WASM otherwise.
 */
const unpackCootData = async (archive: Uint8Array): Promise<void> => {
    if (typeof DecompressionStream !== "undefined") {
        await unpackTarArchive(archive)
        return
    }
    let tarFileName = guid() + "data.tar"
    let doUnzip = false
    let unzipName = ""
    if (isGzip(archive)) {
        doUnzip = true
        unzipName = "data_tmp/" + tarFileName
        tarFileName += ".gz"
    }
    cootModule.FS_createDataFile("data_tmp", tarFileName, archive, true, true)
    cootModule.unpackCootDataFile("data_tmp/" + tarFileName, doUnzip, unzipName, "")
    cootModule.FS_unlink("data_tmp/" + tarFileName)
    if (doUnzip) {
        try {
            cootModule.FS_unlink(unzipName)
        } catch (_err) {
            // Already gone.
        }
    }
}

const cacheXhpiMonomerDictionary = (compId: string, dictionary: string) => {
    const upperCompId = compId.trim().toUpperCase()
    if (!upperCompId || !dictionary) return

    const targetDir = `data/ccp4_lib/data/monomers/${upperCompId[0].toLowerCase()}`
    const targetFileName = `${upperCompId}.cif`
    const targetPath = `${targetDir}/${targetFileName}`
    ensureCootModuleDirectory(targetDir)

    try {
        cootModule.FS_unlink(targetPath)
    } catch (_err) {
        // The dictionary may not have been cached for XPID before.
    }
    cootModule.FS_createDataFile(targetDir, targetFileName, new TextEncoder().encode(dictionary), true, true)
}

const XHPI_MONOMER_LIBRARY_PATH = "data/ccp4_lib/data/monomers"
const XHPI_MONOMER_LIBRARY_PROBE = `${XHPI_MONOMER_LIBRARY_PATH}/p/PHE.cif`

const xhpiPathExists = (path: string) => {
    try {
        (cootModule.FS as any).stat(path)
        return true
    } catch (_err) {
        return false
    }
}

const detectXhpiInteractions = (imol: number, ligandDicts: Record<string, string> = {}, coordStringOverride?: string | null) => {
    Object.entries(ligandDicts ?? {}).forEach(([compId, dictionary]) => {
        cacheXhpiMonomerDictionary(compId, dictionary)
    })

    if (!xhpiPathExists(XHPI_MONOMER_LIBRARY_PROBE)) {
        console.warn(`XPID could not find ${XHPI_MONOMER_LIBRARY_PROBE} in the CootWorker MEMFS.`)
    }

    const coordString = coordStringOverride || (molecules_container["molecule_to_mmCIF_string_with_gemmi"]
        ? molecules_container["molecule_to_mmCIF_string_with_gemmi"](imol)
        : molecules_container.molecule_to_mmCIF_string(imol))
    const structure = cootModule.read_structure_from_string(coordString, `xpid-${imol}`)
    let trimmedStructure: gemmi.Structure | null = null
    try {
        trimmedStructure = cootModule.cloneGemmiStructureWithTrimmedAtomNames(structure)
        return cootModule.detect_xhpi_interactions_json_with_monomer_library(
            trimmedStructure,
            XHPI_MONOMER_LIBRARY_PATH
        )
    } finally {
        try {
            trimmedStructure?.delete()
        } catch (_err) {
            // pass
        }
        try {
            structure.delete()
        } catch (_err) {
            // pass
        }
    }
}

/**
 * @param keepGeometry - Which of the mesh's named geometries to convert. Coot names them ("atoms",
 * "cylinder-00" ... "cylinder-11", ...), and the names do not survive the conversion, so a caller
 * that wants only some of them has to say so here. Everything is kept when left out.
 */
const instancedMeshToMeshData = (instanceMesh: libcootApi.InstancedMeshT, perm: boolean, toSpheres: boolean = false, maxZSize: number = 10000.0, keepGeometry?: (name: string) => boolean): libcootApi.InstancedMeshJS => {
    //maxZSize is arguably a hack to deal with overlong bonds. It is set to 5 incall to this function.

    let totIdxs: number[][] = []
    let totPos: number[][] = []
    let totNorm: number[][] = []
    let totInstance_sizes: number[][] = []
    let totInstance_colours: number[][] = []
    let totInstance_origins: number[][] = []
    let totInstance_orientations: number[][] = []
    let totInstanceUseColours: boolean[] = []
    let totInstancePrimTypes: string[] = []

    const geom = instanceMesh.geom
    const markup = instanceMesh.markup
    const geomSize = geom.size()
    for (let i = 0; i < geomSize; i++) {
        let thisToSpheres = toSpheres;
        let thisIdxs: number[] = []
        let thisPos: number[] = []
        let thisNorm: number[] = []
        let thisInstance_sizes: number[] = []
        let thisInstance_colours: number[] = []
        let thisInstance_origins: number[] = []
        let thisInstance_orientations: number[] = []
        const inst = geom.get(i);
        if (keepGeometry && !keepGeometry(inst.name)) continue
        if (inst.name === "spherical-atoms") thisToSpheres = true;
        const vertices = inst.vertices;
        const triangles = inst.triangles;
        const trianglesSize = triangles.size()
        for (let i = 0; i < trianglesSize; i++) {
            const triangle = triangles.get(i)
            const idxs = triangle.point_id
            if (perm) {
                thisIdxs.push(idxs[0])
                thisIdxs.push(idxs[2])
                thisIdxs.push(idxs[1])
            } else {
                thisIdxs.push(idxs[0])
                thisIdxs.push(idxs[1])
                thisIdxs.push(idxs[2])
            }
        }
        triangles.delete()

        const verticesSize = vertices.size()
        for (let i = 0; i < verticesSize; i++) {
            const vert = vertices.get(i);
            const vertPos = vert.pos
            thisPos.push(vertPos[0])
            thisPos.push(vertPos[1])
            thisPos.push(vertPos[2])
            const vertNormal = vert.normal
            thisNorm.push(vertNormal[0])
            thisNorm.push(vertNormal[1])
            thisNorm.push(vertNormal[2])
        }
        vertices.delete()

        const As = inst.instancing_data_A;
        const Asize = As.size();

        if (Asize > 0) {
            for (let j = 0; j < Asize; j++) {
                const inst_data = As.get(j)

                const instDataPosition = inst_data.position
                thisInstance_origins.push(instDataPosition[0])
                thisInstance_origins.push(instDataPosition[1])
                thisInstance_origins.push(instDataPosition[2])

                const instDataColour = inst_data.colour
                thisInstance_colours.push(instDataColour[0])
                thisInstance_colours.push(instDataColour[1])
                thisInstance_colours.push(instDataColour[2])
                thisInstance_colours.push(instDataColour[3])

                const instDataSize = inst_data.size
                thisInstance_sizes.push(Math.abs(instDataSize[0]))
                thisInstance_sizes.push(Math.abs(instDataSize[1]))
                thisInstance_sizes.push(Math.abs(instDataSize[2]))

                thisInstance_orientations.push(...[
                    1.0, 0.0, 0.0, 0.0,
                    0.0, 1.0, 0.0, 0.0,
                    0.0, 0.0, 1.0, 0.0,
                    0.0, 0.0, 0.0, 1.0,
                ])
            }
        }
        As.delete()

        const Bs = inst.instancing_data_B;
        const Bsize = Bs.size();
        if (Bsize > 0) {
            for (let j = 0; j < Bsize; j++) {
                const inst_data = Bs.get(j)

                const instDataSize = inst_data.size
                if (instDataSize[2] > maxZSize) continue;
                thisInstance_sizes.push(instDataSize[0])
                thisInstance_sizes.push(instDataSize[1])
                thisInstance_sizes.push(instDataSize[2])

                const instDataPosition = inst_data.position
                thisInstance_origins.push(instDataPosition[0])
                thisInstance_origins.push(instDataPosition[1])
                thisInstance_origins.push(instDataPosition[2])

                const instDataColour = inst_data.colour
                thisInstance_colours.push(instDataColour[0])
                thisInstance_colours.push(instDataColour[1])
                thisInstance_colours.push(instDataColour[2])
                thisInstance_colours.push(instDataColour[3])

                const instDataOrientation = inst_data.orientation

                const vec1 = [instDataOrientation[0][0],instDataOrientation[0][1],instDataOrientation[0][2]]
                const vec2 = [instDataOrientation[1][0],instDataOrientation[1][1],instDataOrientation[1][2]]
                const vec3 = [instDataOrientation[2][0],instDataOrientation[2][1],instDataOrientation[2][2]]
                const d1 = Math.sqrt(vec1[0]*vec1[0]+vec1[1]*vec1[1]+vec1[2]*vec1[2]);
                const d2 = Math.sqrt(vec2[0]*vec2[0]+vec2[1]*vec2[1]+vec2[2]*vec2[2]);
                const d3 = Math.sqrt(vec3[0]*vec3[0]+vec3[1]*vec3[1]+vec3[2]*vec3[2]);
                const vec1Norm = [vec1[0]/d1,vec1[1]/d1,vec1[2]/d1]
                const vec2Norm = [vec2[0]/d2,vec2[1]/d2,vec2[2]/d2]
                const vec3Norm = [vec3[0]/d3,vec3[1]/d3,vec3[2]/d3]

                const v3x = vec1Norm[1] * vec2Norm[2] - vec2Norm[1] * vec1Norm[2];
                const v3y = vec1Norm[2] * vec2Norm[0] - vec2Norm[2] * vec1Norm[0];
                const v3z = vec1Norm[0] * vec2Norm[1] - vec2Norm[0] * vec1Norm[1];
                const vec3p = [v3x,v3y,v3z]
                const dot33 = vec3p[0]*vec3Norm[0] + vec3p[1]*vec3Norm[1] + vec3p[2]*vec3Norm[2]

                if(dot33>0.0){
                    thisInstance_orientations.push(instDataOrientation[0][0])
                    thisInstance_orientations.push(instDataOrientation[0][1])
                    thisInstance_orientations.push(instDataOrientation[0][2])
                    thisInstance_orientations.push(instDataOrientation[0][3])

                    thisInstance_orientations.push(instDataOrientation[1][0])
                    thisInstance_orientations.push(instDataOrientation[1][1])
                    thisInstance_orientations.push(instDataOrientation[1][2])
                    thisInstance_orientations.push(instDataOrientation[1][3])
                } else {
                    thisInstance_orientations.push(instDataOrientation[1][0])
                    thisInstance_orientations.push(instDataOrientation[1][1])
                    thisInstance_orientations.push(instDataOrientation[1][2])
                    thisInstance_orientations.push(instDataOrientation[1][3])

                    thisInstance_orientations.push(instDataOrientation[0][0])
                    thisInstance_orientations.push(instDataOrientation[0][1])
                    thisInstance_orientations.push(instDataOrientation[0][2])
                    thisInstance_orientations.push(instDataOrientation[0][3])
                }

                thisInstance_orientations.push(instDataOrientation[2][0])
                thisInstance_orientations.push(instDataOrientation[2][1])
                thisInstance_orientations.push(instDataOrientation[2][2])
                thisInstance_orientations.push(instDataOrientation[2][3])

                thisInstance_orientations.push(instDataOrientation[3][0])
                thisInstance_orientations.push(instDataOrientation[3][1])
                thisInstance_orientations.push(instDataOrientation[3][2])
                thisInstance_orientations.push(instDataOrientation[3][3])
            }
        }
        Bs.delete()

        totNorm.push(thisNorm)
        totPos.push(thisPos)
        totIdxs.push(thisIdxs)
        totInstance_sizes.push(thisInstance_sizes)
        totInstance_origins.push(thisInstance_origins)
        totInstance_orientations.push(thisInstance_orientations)
        totInstance_colours.push(thisInstance_colours)
        totInstanceUseColours.push(true)
        if (thisToSpheres)
            totInstancePrimTypes.push("PERFECT_SPHERES")
        else
            totInstancePrimTypes.push("TRIANGLES")

    }

    geom.delete()
    const simpleMeshData = simpleMeshToMeshData(markup)

    if (simpleMeshData.idx_tri.length > 0 && simpleMeshData.idx_tri[0].length > 0 && simpleMeshData.idx_tri[0][0].length > 0) {
        if (toSpheres) {
            return {
                prim_types: [totInstancePrimTypes, simpleMeshData.prim_types[0]],
                idx_tri: [totIdxs, simpleMeshData.idx_tri[0]],
                vert_tri: [totInstance_origins, simpleMeshData.vert_tri[0]],
                norm_tri: [totNorm, simpleMeshData.norm_tri[0]],
                col_tri: [totInstance_colours, simpleMeshData.col_tri[0]],
                instance_use_colors: [totInstanceUseColours, null],
                instance_sizes: [totInstance_sizes, null],
                instance_origins: [totInstance_origins, null],
                instance_orientations: [totInstance_orientations, null]
            }
        } else {
            return {
                prim_types: [totInstancePrimTypes, simpleMeshData.prim_types[0]],
                idx_tri: [totIdxs, simpleMeshData.idx_tri[0]],
                vert_tri: [totPos, simpleMeshData.vert_tri[0]],
                norm_tri: [totNorm, simpleMeshData.norm_tri[0]],
                col_tri: [totInstance_colours, simpleMeshData.col_tri[0]],
                instance_use_colors: [totInstanceUseColours, null],
                instance_sizes: [totInstance_sizes, null],
                instance_origins: [totInstance_origins, null],
                instance_orientations: [totInstance_orientations, null]
            }
        }
    } else {
        return {
            prim_types: [totInstancePrimTypes],
            idx_tri: [totIdxs],
            vert_tri: [totPos],
            norm_tri: [totNorm],
            col_tri: [totInstance_colours],
            instance_use_colors: [totInstanceUseColours],
            instance_sizes: [totInstance_sizes],
            instance_origins: [totInstance_origins],
            instance_orientations: [totInstance_orientations]
        }
    }
}

const vectorVectorPairUintFloatToJSArray = (vectorVector)  => {
    const vectorVectorSize = vectorVector.size()
    console.log(vectorVectorSize)
    const theArray = []
    for(let ivv=0; ivv<vectorVectorSize; ivv++){
        const theVector = vectorVector.get(ivv)
        const vectorSize = theVector.size()
        const thisArray = []
        for(let iv=0; iv<vectorSize; iv++){
            thisArray.push(theVector.get(iv))
        }
        theVector.delete()
        theArray.push(thisArray)
    }
    console.log(theArray)
}

const vectorArray3ToJSArray = (vectorArray): number[][] => {
    const vectorVectorSize = vectorArray.size()
    const retVal: number[][] = []
    for(let ivv=0; ivv<vectorVectorSize; ivv++){
        const theArray = vectorArray.get(ivv)
        retVal.push(theArray)
    }
    return retVal
}

const vectorVectorToJSArray = (vectorVector): number[][] => {
    const vectorVectorSize = vectorVector.size()
    const retVal: number[][] = []
    for(let ivv=0; ivv<vectorVectorSize; ivv++){
        const vector = vectorVector.get(ivv)
        const vectorSize = vector.size()
        const thisArray: number[] = []
        for(let iv=0; iv<vectorSize; iv++){
            thisArray.push(vector.get(iv))
        }
        retVal.push(thisArray)
        vector.delete()
    }
    return retVal
}

const simpleMeshToMeshData = (simpleMesh: libcootApi.SimpleMeshT, perm: boolean = false, keepNorm: boolean = false): libcootApi.SimpleMeshJS => {

    const print_timing = true
    const ts = performance.now()

    const vertices = simpleMesh.vertices;
    const triangles = simpleMesh.triangles;

    const verticesSize = vertices.size();
    const trianglesSize = triangles.size()

    let totIdxs_C = new Uint32Array(trianglesSize * 3)
    let totPos_C = new Float32Array(verticesSize * 3)
    let totNorm_C = new Float32Array(verticesSize * 3)
    let totCol_C = new Float32Array(verticesSize * 4)

    // The vectors, not the mesh. Passing simpleMesh reconstructed the whole thing on every
    // one of these calls - a value_object crosses by copy - so four calls copied a 400 MB
    // mesh four times before reading a vertex. These handles are the ones deleted below, so
    // nothing extra is held.
    cootModule.getPositionsFromVertices(vertices, totPos_C)
    cootModule.getColoursFromVertices(vertices, totCol_C)

    if (perm) {
        // keepNorm leaves the normals alone while the winding is reversed. It used to call a
        // separate getReversedNormalsFromSimpleMesh3, which despite its name negated nothing
        // and was identical to the unreversed version.
        if (keepNorm) {
            cootModule.getNormalsFromVertices(vertices, totNorm_C)
        } else {
            cootModule.getReversedNormalsFromVertices(vertices, totNorm_C)
        }
        cootModule.getPermutedTriangleIndicesFromTriangles(triangles, totIdxs_C)
    } else {
        cootModule.getNormalsFromVertices(vertices, totNorm_C)
        cootModule.getTriangleIndicesFromTriangles(triangles, totIdxs_C)
    }

    // Which residue each vertex belongs to, for a mesh that knows.
    //
    // Coot records the generating atom against every vertex of a molecular surface as it
    // builds it - see simple_mesh_t::vertex_owner. Only the surface fills these in so far, so
    // every other mesh arrives with them empty and is unaffected.
    //
    // Note the permuted case: getPermutedTriangleIndicesFromTriangles reorders the corners
    // within each triangle, not the vertices themselves, so the owner of vertex i is still the
    // owner of vertex i and this needs no equivalent.
    let vertexOwners: Uint32Array | null = null
    let vertexOwnersOther: Uint32Array | null = null
    let vertexOwnerWeights: Float32Array | null = null
    let owners: string[] | null = null
    const vertexOwnerVec = simpleMesh.vertex_owner
    const vertexOwnerOtherVec = simpleMesh.vertex_owner_other
    const vertexOwnerWeightVec = simpleMesh.vertex_owner_weight
    const ownerVec = simpleMesh.owners
    if (vertexOwnerVec && ownerVec && vertexOwnerVec.size() === verticesSize && ownerVec.size() > 0) {
        vertexOwners = new Uint32Array(verticesSize)
        cootModule.getUint32ArrayFromVector(vertexOwnerVec, vertexOwners)
        const ownersSize = ownerVec.size()
        owners = new Array(ownersSize)
        for (let i = 0; i < ownersSize; i++) owners[i] = ownerVec.get(i)
        // The second owner of a saddle. Kept together with the first: a mesh either has both
        // or neither, so half of it arriving would be a bug rather than a case to handle.
        if (vertexOwnerOtherVec && vertexOwnerWeightVec
            && vertexOwnerOtherVec.size() === verticesSize
            && vertexOwnerWeightVec.size() === verticesSize) {
            vertexOwnersOther = new Uint32Array(verticesSize)
            cootModule.getUint32ArrayFromVector(vertexOwnerOtherVec, vertexOwnersOther)
            vertexOwnerWeights = new Float32Array(verticesSize)
            cootModule.getFloat32ArrayFromVector(vertexOwnerWeightVec, vertexOwnerWeights)
        }
    }
    vertexOwnerVec?.delete()
    vertexOwnerOtherVec?.delete()
    vertexOwnerWeightVec?.delete()
    ownerVec?.delete()

    const tm = performance.now()
    if (print_timing) console.log("DEBUG: SIMPLE MESH TO MESH DATA C++", tm - ts)

    let totPos = totPos_C
    let totCol = totCol_C
    let totNorm = totNorm_C
    let totIdxs = totIdxs_C

    if (print_timing) {
        const te = performance.now()
        console.log("DEBUG: SIMPLE MESH TO MESH DATA", te - ts)
    }

    vertices.delete();
    triangles.delete();

    // Report the size of the WebAssembly heap alongside a mesh that failed to build.
    //
    // This is the one number that says which problem we have. The heap can only grow, never
    // shrink, and a failed allocation can mean either of two quite different things: the heap
    // is at its 8 GB ceiling and there is genuinely no more (exhaustion), or the heap is far
    // short of the ceiling and the request failed for want of one contiguous block of the size
    // asked for (fragmentation). The fixes are unrelated - use less in total, versus ask in
    // smaller pieces - so guessing between them is expensive.
    //
    // Printed on failure only, so it costs nothing in normal use.
    if (simpleMesh.status === 0) {
        // In a try, because reading HEAPU8 is not a plain property access: when it is absent
        // from EXPORTED_RUNTIME_METHODS the module installs a getter that calls abort(), which
        // raises a RuntimeError the optional-chaining operator never gets to see. A diagnostic
        // that can take the worker down is worse than no diagnostic.
        let heap = "not exported"
        try {
            const heapBytes = (cootModule as any).HEAPU8?.length
            if (typeof heapBytes === "number") heap = (heapBytes / (1024 * 1024)).toFixed(0) + " MB"
        } catch (e) { /* leave it as "not exported" */ }
        console.log("DEBUG: mesh failed to build; WASM heap is", heap,
                    "and the mesh reached", verticesSize, "vertices and", trianglesSize, "triangles")
    }

    return {
        // Carried through so a caller can tell a mesh that failed to build from one that is
        // legitimately empty. Coot sets it to 0 only when it caught an exception.
        status: simpleMesh.status,
        prim_types: [["TRIANGLES"]],
        idx_tri: [[totIdxs]],
        vert_tri: [[totPos]],
        norm_tri: [[totNorm]],
        col_tri: [[totCol]],
        ...(vertexOwners ? { vertex_owners: vertexOwners, owners } : {}),
        ...(vertexOwnersOther ? { vertex_owners_other: vertexOwnersOther,
                                  vertex_owner_weights: vertexOwnerWeights } : {})
    };
}

const simpleMeshVectorToMeshData = (simpleMeshVec, perm: boolean = false, keepNorm: boolean = false): libcootApi.SimpleMeshJS[] => {

   const meshLength = simpleMeshVec.size();
   const meshJSArray = [];
   console.log('------------- meshLength', meshLength);
   for (let i=0; i<meshLength; i++) {
      const m = simpleMeshVec.get(i);
      const m_js = simpleMeshToMeshData(m);
      console.log('------------- pushing ', i);
      meshJSArray.push(m_js);
   }
   simpleMeshVec.delete();
   return meshJSArray;
}

const SuperposeResultsToJSArray = (superposeResults: libcootApi.SuperposeResultsT): libcootApi.SuperposeResultsJS => {
    const alignedPairsVec = superposeResults.aligned_pairs
    const alignedPairsVecSize = alignedPairsVec.size()
    let alignedPairsData: { reference: libcootApi.ValidationInformationJS, moving: libcootApi.ValidationInformationJS }[] = []

    for (let i = 0; i < alignedPairsVecSize; i++) {
        const alignedPairs = alignedPairsVec.get(i)
        const refResidueData = alignedPairs.first
        const refResidueSpec = refResidueData.residue_spec
        const movResidueData = alignedPairs.second
        const movResidueSpec = movResidueData.residue_spec
        const currentPairData = {
            reference: {
                chainId: refResidueSpec.chain_id,
                insCode: refResidueSpec.ins_code,
                seqNum: refResidueSpec.res_no,
                restype: "UNK",
                value: refResidueData.function_value,
                label: refResidueData.label
            },
            moving: {
                chainId: movResidueSpec.chain_id,
                insCode: movResidueSpec.ins_code,
                seqNum: movResidueSpec.res_no,
                restype: "UNK",
                value: movResidueData.function_value,
                label: movResidueData.label,
            }
        }

        alignedPairsData.push(currentPairData)
    }

    alignedPairsVec.delete()

    return {
        referenceSequence: superposeResults.alignment.first,
        movingSequence: superposeResults.alignment.second,
        supperposeInfo: superposeResults.superpose_info,
        alignedPairsData: alignedPairsData
    }
}

const colourRulesToJSArray = (colourRulesArray: emscriptem.vector<libcootApi.PairType<string, string>>) => {
    let returnResult: libcootApi.PairType<string, string>[] = []
    const colourRulesSize = colourRulesArray.size()
    for (let i = 0; i < colourRulesSize; i++) {
        const rule = colourRulesArray.get(i)
        returnResult.push(rule)
    }
    colourRulesArray.delete()
    return returnResult;
}

const stringArrayArrayToJSArray = (stringArrayArray: emscriptem.vector<emscriptem.vector<string>>) => {
    let returnResult: string[][] = []
    const stringArrayArraySize = stringArrayArray.size()
    for (let i = 0; i < stringArrayArraySize; i++) {
        const stringArray = stringArrayArray.get(i)
        const stringArraySize = stringArray.size()
        let currentResultArray: string[] = []
        for (let j = 0; j < stringArraySize; j++) {
            const s = stringArray.get(j)
            currentResultArray.push(s)
        }
        returnResult.push(currentResultArray)
        stringArray.delete()
    }
    stringArrayArray.delete()
    return returnResult
}

const floatArrayToJSArray = (floatArray: emscriptem.vector<number>) => {
    let returnResult: number[] = []
    const floatArraySize = floatArray.size()
    for (let i = 0; i < floatArraySize; i++) {
        const f = floatArray.get(i)
        returnResult.push(f);
    }
    floatArray.delete()
    return returnResult
}

const mapMoleculeCentreInfoToJSObject = (mapMoleculeCentreInfo: libcootApi.MapMoleculeCentreInfo): libcootApi.MapMoleculeCentreInfoJS => {
    //Takes a coot::util::map_molecule_centre_info and returns a javascript object that resembles it
    //Disposes of the coordOrth
    const updatedCentre = mapMoleculeCentreInfo.updated_centre
    let returnResult = {
        updated_centre: [
            updatedCentre.x(),
            updatedCentre.y(),
            updatedCentre.z()
        ] as [number, number, number],
        success: mapMoleculeCentreInfo.success,
        suggested_radius: mapMoleculeCentreInfo.suggested_radius,
        suggested_contour_level: mapMoleculeCentreInfo.suggested_contour_level
    }
    updatedCentre.delete()
    return returnResult;
}

/**
 * A map over one whole unit cell, every symmetry copy filled in, for contouring on the GPU. The
 * values are sent back by transfer (see the 'coot_command' reply), not copied.
 */
const getMapUnitCellGrid = (imol: number) => {
    // Added to Moorhen's wrappers (moorhen-wrappers-helpers.h) for WebGPU map contours.
    const container = molecules_container as unknown as {
        get_map_unit_cell_grid_info(imol: number): emscriptem.vector<number>;
        get_map_unit_cell_grid(imol: number, out: Float32Array): void;
    };
    if (typeof container.get_map_unit_cell_grid_info !== "function") {
        throw new Error("This build of the Coot WASM has no get_map_unit_cell_grid: rebuild it with the current wasm_src");
    }
    const infoVec = container.get_map_unit_cell_grid_info(imol);
    const info: number[] = [];
    for (let i = 0; i < infoVec.size(); i++) info.push(infoVec.get(i));
    infoVec.delete();
    if (info.length < 13) throw new Error(`Molecule ${imol} is not a map`);
    const [nu, nv, nw] = info;
    const data = new Float32Array(nu * nv * nw);
    container.get_map_unit_cell_grid(imol, data);
    // For an EM map read from a file, the grid points its data covered (first, and one past the
    // last): the grid is periodic and cannot say. Builds before this have no such numbers.
    const emRange = info.length >= 19 ? {
        min: info.slice(13, 16) as [number, number, number],
        max: info.slice(16, 19) as [number, number, number],
    } : undefined;
    return { nu, nv, nw, orth: info.slice(3, 12), isEM: info[12] !== 0, data, ...(emRange ? { emRange } : {}) };
}

const textureAsFloatsToJSTextureAsFloats = (data: libcootApi.textureAsFloats): libcootApi.textureAsFloatsJS => {

    const imageDataVecSize = data.width * data.height

    let image_data = new Float32Array(imageDataVecSize)

    const t1 = performance.now()
    cootModule.getTextureArray(data, image_data)
    const t2 = performance.now()
    console.log("Time to convert texture array to JS", t2 - t1)

    return {
        width: data.width,
        height: data.height,
        x_size: data.x_size,
        y_size: data.y_size,
        z_position: data.z_position,
        image_data: image_data,
    };
}

const fitLigandInfoArrayToJSArray = (fitLigandInfoVec: emscriptem.vector<libcootApi.fitLigandInfo>): libcootApi.fitLigandInfo[] => {
    const result: libcootApi.fitLigandInfo[] = []

    const fitLigandInfoVecSize = fitLigandInfoVec.size()
    for (let i = 0; i < fitLigandInfoVecSize; i++) {
        const fitLigandInfo = fitLigandInfoVec.get(i)
        result.push({ ...fitLigandInfo })
    }

    fitLigandInfoVec.delete()
    return result
}

const intArrayToJSArray = (intArray: emscriptem.vector<number>) => {
    let returnResult: number[] = []
    const intArraySize = intArray.size()
    for (let i = 0; i < intArraySize; i++) {
        const f = intArray.get(i)
        returnResult.push(f);
    }
    intArray.delete()
    return returnResult;
}

const stringArrayToJSArray = (stringArray: emscriptem.vector<string>) => {
    let returnResult: string[] = []
    const stringArraySize = stringArray.size()
    for (let i = 0; i < stringArraySize; i++) {
        const s = stringArray.get(i)
        returnResult.push(s);
    }
    stringArray.delete()
    return returnResult;
}

const fscResultToJSArray = (numberPairsVector: emscriptem.vector<libcootApi.PairType<number, number>>) : {x:number,y:number}[] => {
    const res = []
    const arrSize = numberPairsVector.size()
    for(let i = 0; i < arrSize; i++) {
        const resPair = numberPairsVector.get(i)
        const first = resPair.first
        const second = resPair.second
        res.push({x:first,y:second})
    }
    numberPairsVector.delete()
    return res
}


/**
 * Read an exported mesh file back out of the module filesystem, and unlink it.
 *
 * The same three lines stood at the end of all four exporters. One copy, because a detail that
 * has to be right in four places eventually is not - which is how a field added to MoorhenVector
 * reached none of its three constructors.
 *
 * Nothing is corrected here. Moorhen's glTF exports are inside-out by the glTF convention, but
 * the fix is applied on the main thread, where it can be a module: this worker is loaded as a
 * classic script, so anything it imports would be emitted as a runtime `import` and fail.
 */
const readExportedMeshFile = (fileName: string): ArrayBufferLike => {
    const fileContents = cootModule.FS.readFile(fileName, { encoding: 'binary' }) as Uint8Array
    cootModule.FS_unlink(fileName)
    return fileContents.buffer
}

const export_map_as_mesh_file = (imol: number, x: number, y: number, z: number, radius: number, contourLevel: number, fileType: string) => {
    let fn
    let suffix
    if(fileType==="gltf"){
        fn = "export_map_molecule_as_gltf"
        suffix = "glb"
    } else if(fileType==="obj"){
        fn = "export_map_molecule_as_obj"
        suffix = "obj"
    } else {
        return null
    }
    const fileName = `${guid()}.${suffix}`
    molecules_container[fn](imol, x, y, z, radius, contourLevel, fileName)
    return readExportedMeshFile(fileName)
}

const export_metaballs_as_mesh_file = (imol: number, cid: string, gridSize: number, radius: number, isoLevel: number, fileType: string) => {
    let fn
    let suffix
    let fileName
    if(fileType==="gltf"){
        fn = "export_metaballs_as_gltf"
        suffix = "glb"
        fileName = `metaballs-${guid()}.${suffix}`
    } else if(fileType==="obj"){
        fn = "export_metaballs_as_obj"
        suffix = "obj"
        fileName = `metaballs-${guid()}.${suffix}`
    } else if(fileType==="3mf"){
        fn = "export_metaballs_as_3mf_xml"
        fileName = "3dmodel.model"
    } else {
        return null
    }

    molecules_container[fn](imol, cid, gridSize, radius, isoLevel, fileName)
    return readExportedMeshFile(fileName)

}

/**
 * Run `fn`, an M2T representation drawn with secondary structure usage `ssUsageScheme`, with the
 * molecule as that usage means it.
 *
 * Each residue's secondary structure (MMDB's residue SSE) belongs to the molecule and stays there
 * between draws. CALC_SECONDARY_STRUCTURE (2) recalculates it every time, MMDB resetting every
 * residue first. But USE_HEADER (0) only adds the header's helices and strands to what is there,
 * and DONT_USE (1) leaves it all - so after a calculated ribbon, either drew the calculated
 * secondary structure, and changing the setting seemed to do nothing. For those two it is cleared
 * first (and put back after): "Use header" is then the header's, and "Do not use header" none.
 *
 * And a worm's radii (`residuePropertiesJson`: set_residue_properties' JSON, each residue's
 * "worm-radius"), which every Ribbon drawn while they were set would use, are set and cleared.
 *
 * `intParameters` are M2T integer parameters for this draw only (a worm's samplings). They are not
 * put back: every representation sets all of its own before it draws (applyM2tParams).
 *
 * All within one worker command, which nothing else can run in the middle of.
 */
const withM2tMoleculeState = <T>(
    imol: number,
    ssUsageScheme: number,
    residuePropertiesJson: string | null | undefined,
    intParameters: Record<string, number> | null | undefined,
    fn: () => T
): T => {
    Object.entries(intParameters ?? {}).forEach(([name, value]) => molecules_container.M2T_updateIntParameter(imol, name, value))
    const clearSecondaryStructure = ssUsageScheme !== 2
    if (clearSecondaryStructure) molecules_container.save_and_clear_residue_secondary_structure(imol)
    if (residuePropertiesJson) molecules_container.set_residue_properties(imol, residuePropertiesJson)
    try {
        return fn()
    } finally {
        if (residuePropertiesJson) molecules_container.clear_residue_properties(imol)
        if (clearSecondaryStructure) molecules_container.restore_residue_secondary_structure(imol)
    }
}

const export_molecular_representation_as_mesh_file = (
    imol: number, cid: string, colourScheme: string, style: string, ssUsageScheme: number, fileType: string,
    residuePropertiesJson?: string | null, intParameters?: Record<string, number> | null
) => {
    let fn
    let fileName
    if(fileType==="gltf"){
        fn = "export_molecular_representation_as_gltf"
        const suffix = "glb"
        fileName = `${guid()}.${suffix}`
    } else if(fileType==="obj"){
        fn = "export_molecular_representation_as_obj"
        const suffix = "obj"
        fileName = `${guid()}.${suffix}`
    } else if(fileType==="3mf"){
        fn = "export_molecular_representation_as_3mf_xml"
        fileName = "3dmodel.model"
    } else {
        return null
    }

    withM2tMoleculeState(imol, ssUsageScheme, residuePropertiesJson, intParameters, () => molecules_container[fn](imol, cid, colourScheme, style, ssUsageScheme, fileName))
    return readExportedMeshFile(fileName)
}

const export_molecule_as_mesh_file = (
    // showAnisoAsEmpty sits between showOrtep and drawHydrogens because that is the order
    // getBondArgs produces, which in turn follows coot's get_bonds_mesh_instanced. It was
    // missing here, so every argument after it arrived one place early: fileType fell off the
    // end and this function received drawMissingLoops in its place, matched none of "gltf",
    // "obj" or "3mf", and returned null. The caller only does `if (gltfData) doDownload(...)`,
    // so that was a silent nothing - no file, no error.
    //
    // The three flags are taken and not passed on: export_model_molecule_as_gltf has no use for
    // them. They are in the signature so that the arguments line up.
    imol: number, cid: string, mode: string, isDark: boolean, bondWidth: number,
    atomRadius: number, showAniso: boolean, showOrtep: boolean, showAnisoAsEmpty: boolean,
    drawHydrogens: boolean, bondSmoothness: number, drawMissingResidues: boolean, fileType: string
) => {
    let fn
    let fileName
    if(fileType==="gltf"){
        fn = "export_model_molecule_as_gltf"
        const suffix = "glb"
        fileName = `${guid()}.${suffix}`
    } else if(fileType==="obj"){
        fn = "export_model_molecule_as_obj"
        const suffix = "obj"
        fileName = `${guid()}.${suffix}`
    } else if(fileType==="3mf"){
        fn = "export_model_molecule_as_3mf_xml"
        fileName = "3dmodel.model"
    } else {
        return null
    }
    molecules_container[fn](
        imol,
        cid,
        mode,
        isDark,
        bondWidth,
        atomRadius,
        bondSmoothness,
        drawHydrogens,
        drawMissingResidues,
        fileName
    )
    return readExportedMeshFile(fileName)
}

const symmetryToJSData = (symmetryDataPair: libcootApi.PairType<libcootApi.SymmetryData, emscriptem.vector<number[][]>>) => {
    let result: { x: number; y: number; z: number; asString: string; isym: number; us: number; ws: number; vs: number; matrix: number[][]; }[] = []
    const symmetryData = symmetryDataPair.first
    const symmetryMatrices = symmetryDataPair.second
    const symm_trans = symmetryData.symm_trans
    const symmetrySize = symm_trans.size()

    for (let i = 0; i < symmetrySize; i++) {
        const currentSymmetry = symm_trans.get(i)
        const symTransT = currentSymmetry.first
        const cellTranslation = currentSymmetry.second
        const currentSymmMat = symmetryMatrices.get(i)

        result.push({
            x: symTransT.x(),
            y: symTransT.y(),
            z: symTransT.z(),
            asString: symTransT.symm_as_string,
            isym: symTransT.isym(),
            us: cellTranslation.us,
            ws: cellTranslation.ws,
            vs: cellTranslation.vs,
            matrix: currentSymmMat
        })
        symTransT.delete()
    }

    symm_trans.delete()
    symmetryMatrices.delete()
    return result
}

const mmrrccStatsToJSArray = (mmrrccStats: libcootApi.PairType<emscriptem.map<libcootApi.DensityCorrelationStatsInfoT, libcootApi.ResidueSpecT>, emscriptem.map<libcootApi.DensityCorrelationStatsInfoT, libcootApi.ResidueSpecT>>): libcootApi.MMRCCStatsJS => {
    const parseStats = (stats: emscriptem.map<libcootApi.DensityCorrelationStatsInfoT, libcootApi.ResidueSpecT>) => {
        let result: { resNum: number; insCode: string; modelNumber: number; chainId: string; n: number; correlation: number; }[] = []
        const residueSpecs = stats.keys()
        const mapSize = residueSpecs.size()
        for (let i = 0; i < mapSize; i++) {
            const residueSpec = residueSpecs.get(i)
            const densityCorrStat = stats.get(residueSpec)
            result.push({
                resNum: residueSpec.res_no,
                insCode: residueSpec.ins_code,
                modelNumber: residueSpec.model_number,
                chainId: residueSpec.chain_id,
                n: densityCorrStat.n,
                correlation: densityCorrStat.correlation()
            })
            densityCorrStat.delete()
        }
        residueSpecs.delete()
        return result
    }

    const first = mmrrccStats.first
    const second = mmrrccStats.second

    const returnResult = {
        "All atoms": parseStats(first),
        "Side-chains": parseStats(second)
    }

    first.delete()
    second.delete()
    return returnResult
}

const atomSpecToJSArray = (atomSpecs: emscriptem.vector<libcootApi.AtomSpecT>): libcootApi.AtomSpecJS[] => {
    let returnResult: libcootApi.AtomSpecJS[] = []
    const atomsSize = atomSpecs.size()
    for (let ic = 0; ic < atomsSize; ic++) {
        const atom = atomSpecs.get(ic)
        returnResult.push({
            chain_id: atom.chain_id,
            res_no: atom.res_no,
            ins_code: atom.ins_code,
            atom_name: atom.atom_name,
            alt_conf: atom.alt_conf,
            int_user_data: atom.int_user_data,
            float_user_data: atom.float_user_data,
            string_user_data: atom.string_user_data,
            model_number: atom.model_number
        })
    }
    atomSpecs.delete()
    return returnResult
}

const residueSpecToJSArray = (residueSpecs: emscriptem.vector<libcootApi.ResidueSpecT>): libcootApi.ResidueSpecJS[] => {
    let returnResult: { resNum: number; insCode: string; modelNumber: number; chainId: string; intUserData: number; }[] = []
    const residuesSize = residueSpecs.size()
    for (let ic = 0; ic < residuesSize; ic++) {
        const residue = residueSpecs.get(ic)
        returnResult.push({
            resNum: residue.res_no,
            insCode: residue.ins_code,
            modelNumber: residue.model_number,
            chainId: residue.chain_id,
            intUserData: residue.int_user_data
        })
    }
    residueSpecs.delete()
    return returnResult
}

function plainAtomOverlapToJSArray(cootResult) {
    const result = [];

    for (let i = 0; i < cootResult.size(); i++) {
        const overlap = cootResult.get(i);

        result.push({
            ligand_atom_index: overlap.ligand_atom_index,
            atom_spec_1: overlap.atom_spec_1,
            atom_spec_2: overlap.atom_spec_2,
            overlap_volume: overlap.overlap_volume,
            r_1: overlap.r_1,
            r_2: overlap.r_2,
            is_h_bond: overlap.is_h_bond,
        });
    }

    return result;
}

const stringPairVectorToJSArray = (stringPairsVector: emscriptem.vector<libcootApi.PairType<string, string>>) => {
    let result: { first: string; second: string }[] = []
    const stringPairsVectorSize = stringPairsVector.size()
    for (let ic = 0; ic < stringPairsVectorSize; ic++) {
        const data = stringPairsVector.get(ic)
        result.push({ first: data.first, second: data.second })
    }
    stringPairsVector.delete()
    return result
}

const validationDataJSONToJSArray = (validationData: any, chainID: string | null = null): libcootApi.ValidationInformationJS[] => {
    let returnResult: { chainId: string; insCode: string; seqNum: number; restype: string; value: number; }[] = []
    if(validationData){
        if (chainID !== null && chainID in validationData) {
            return validationData[chainID]
        }
    }
    return returnResult
}
const validationDataToJSArray = (validationData: libcootApi.ValidationInformationT, chainID: string | null = null): libcootApi.ValidationInformationJS[] => {
    let returnResult: { chainId: string; insCode: string; seqNum: number; restype: string; value: number; }[] = []
    const cviv = validationData.cviv
    const chainSize = cviv.size()
    for (let chainIndex = 0; chainIndex < chainSize; chainIndex++) {
        const chain = cviv.get(chainIndex)
        if (chainID !== null && chain.chain_id !== chainID) {
            // pass
        } else {
            const resInfo = chain.rviv;
            const resInfoSize = resInfo.size()
            for (let ir = 0; ir < resInfoSize; ir++) {
                const residue = resInfo.get(ir)
                const residueSpec = residue.residue_spec
                returnResult.push({
                    chainId: residueSpec.chain_id,
                    insCode: residueSpec.ins_code,
                    seqNum: residueSpec.res_no,
                    restype: "UNK",
                    value: residue.function_value
                })
            }
            resInfo.delete()
        }
    }
    cviv.delete()
    validationData.delete()
    return returnResult
}

const linesBoxToJSArray = (BoxData: libcootApi.Generic3dLinesBondsBoxT): libcootApi.Generic3dLinesBondsBoxJS[][] => {
    let envdata: { start: { x: number; y: number; z: number; }; end: { x: number; y: number; z: number; }; dist: number; }[][] = []
    const segments = BoxData.line_segments;
    const nSeg = segments.size()
    for (let i = 0; i < nSeg; i++) {
        let thisEnvdata: { start: { x: number; y: number; z: number; }; end: { x: number; y: number; z: number; }; dist: number; }[] = []
        const segsI = segments.get(i)
        const nSegI = segsI.size()
        for (let j = 0; j < nSegI; j++) {
            const seg = segsI.get(j)
            const start = seg.getStart()
            const end = seg.getFinish()
            const ampl = seg.amplitude()
            const startJS = { x: start.x(), y: start.y(), z: start.z() }
            const endJS = { x: end.x(), y: end.y(), z: end.z() }
            thisEnvdata.push({
                start: startJS,
                end: endJS,
                dist: ampl,
            })
            start.delete()
            end.delete()
            seg.delete()
        }
        segsI.delete()
        envdata.push(thisEnvdata)
    }
    segments.delete()

    return envdata
}

const vectorHBondToJSArray = (HBondData: emscriptem.vector<libcootApi.MoorhenHBond>): libcootApi.HBondJS[] => {
    let hbdata: libcootApi.HBondJS[] = []
    const hbondDataSize = HBondData.size()
    for (let ib = 0; ib < hbondDataSize; ib++) {
        const hb = HBondData.get(ib)
        hbdata.push({
            hb_hydrogen: hb.hb_hydrogen,
            donor: hb.donor,
            acceptor: hb.acceptor,
            donor_neigh: hb.donor_neigh,
            acceptor_neigh: hb.acceptor_neigh,
            angle_1: hb.angle_1,
            angle_2: hb.angle_2,
            angle_3: hb.angle_3,
            dist: hb.dist,
            ligand_atom_is_donor: hb.ligand_atom_is_donor,
            hydrogen_is_ligand_atom: hb.hydrogen_is_ligand_atom,
            bond_has_hydrogen_flag: hb.bond_has_hydrogen_flag,
        })
    }
    HBondData.delete()
    return hbdata
}

const interestingPlaceDataToJSArray = (interestingPlaceData: emscriptem.vector<libcootApi.InterestingPlaceT>): libcootApi.InterestingPlaceDataJS[] => {
    let returnResult: {
        intUserData: number;
        modelNumber: number;
        chainId: string;
        insCode: string;
        resNum: number;
        featureType: string;
        featureValue: number;
        buttonLabel: string;
        badness: number;
        coordX: number;
        coordY: number;
        coordZ: number;
    }[] = [];

    const interestingPlaceDataSize = interestingPlaceData.size()
    for (let ir = 0; ir < interestingPlaceDataSize; ir++) {
        const residue = interestingPlaceData.get(ir)
        const residueSpec = residue.residue_spec
        returnResult.push({
            intUserData: residueSpec.int_user_data,
            modelNumber: residueSpec.model_number,
            chainId: residueSpec.chain_id,
            insCode: residueSpec.ins_code,
            resNum: residueSpec.res_no,
            featureType: residue.feature_type,
            featureValue: residue.feature_value,
            buttonLabel: residue.button_label,
            badness: residue.badness,
            coordX: residue.x,
            coordY: residue.y,
            coordZ: residue.z
        })
    }
    interestingPlaceData.delete()
    return returnResult
}

const histogramInfoToJSData = (histogramInfo: libcootApi.HistogramInfo): libcootApi.HistogramInfoJS => {
    const histogramCounts = histogramInfo.counts
    const counts = intArrayToJSArray(histogramCounts)
    const result: libcootApi.HistogramInfoJS = {
        counts: counts,
        bin_width: histogramInfo.bin_width,
        base: histogramInfo.base
    }
    return result
}

const acedrgTypesForBondDataToJSArray = (acedrgTypesForBondData: emscriptem.vector<libcootApi.AcedrgTypesForBond>): libcootApi.AcedrgTypesForBondJS[] => {
    const result: libcootApi.AcedrgTypesForBondJS[] = []
    const nBondTypes = acedrgTypesForBondData.size();
    for (let i = 0; i < nBondTypes; i++) {
        const acedrgTypesForBond: libcootApi.AcedrgTypesForBond = acedrgTypesForBondData.get(i)
        const acedrgTypesForBondJS: libcootApi.AcedrgTypesForBondJS = {
            atom_id_1: acedrgTypesForBond.atom_id_1,
            atom_id_2: acedrgTypesForBond.atom_id_1,
            atom_type_1: acedrgTypesForBond.atom_type_1,
            atom_type_2: acedrgTypesForBond.atom_type_1,
            bond_length: acedrgTypesForBond.bond_length
        }
        result.push(acedrgTypesForBondJS)
    }
    acedrgTypesForBondData.delete()
    return result
}

const autoReadMtzInfoVectToJSArray = (autoReadMtzInfoArray: emscriptem.vector<libcootApi.AutoReadMtzInfo>): libcootApi.AutoReadMtzInfoJS[] => {
    let returnResult: {
        idx: number;
        F: string;
        phi: string;
        w: string;
        F_obs: string;
        sigF_obs: string;
        Rfree: string;
        weights_used: boolean;
    }[] = []

    const autoReadMtzInfoArraySize = autoReadMtzInfoArray.size()
    for (let i = 0; i < autoReadMtzInfoArraySize; i++) {
        const autoReadMtzInfo = autoReadMtzInfoArray.get(i)
        returnResult.push({
            idx: autoReadMtzInfo.idx,
            F: autoReadMtzInfo.F,
            phi: autoReadMtzInfo.phi,
            w: autoReadMtzInfo.w,
            weights_used: autoReadMtzInfo.weights_used,
            // This relies on the column label being of the form /crystal/dataset/label
            Rfree: autoReadMtzInfo.Rfree ? autoReadMtzInfo.Rfree.split('/')[3] : "",
            F_obs: autoReadMtzInfo.F_obs ? autoReadMtzInfo.F_obs.split('/')[3] : "",
            sigF_obs: autoReadMtzInfo.sigF_obs ? autoReadMtzInfo.sigF_obs.split('/')[3] : "",
        })
    }
    autoReadMtzInfoArray.delete()

    // Add the column labels for the observations to the returned maps
    if (returnResult.some(item => item.idx === -1)) {
        const obsColumnsData = returnResult.find(item => item.idx === -1)
        if (obsColumnsData && obsColumnsData.F_obs && obsColumnsData.Rfree && obsColumnsData.sigF_obs) {
            returnResult.forEach(item => {
                item.F_obs = obsColumnsData.F_obs
                item.sigF_obs = obsColumnsData.sigF_obs
                item.Rfree = obsColumnsData.Rfree
            })
        }
        returnResult = returnResult.filter(item => item.idx !== -1)
    }

    return returnResult
}

const ramachandranDataToJSArray = (ramachandraData: emscriptem.vector<libcootApi.CootPhiPsiProbT>, chainID: string): libcootApi.RamaDataJS[] => {
    let returnResult: { chainId: string; insCode: string; seqNum: number; restype: string; isOutlier: boolean; phi: number; psi: number; is_pre_pro: boolean; }[] = [];
    const ramachandraDataSize = ramachandraData.size()
    for (let ir = 0; ir < ramachandraDataSize; ir++) {
        const residue = ramachandraData.get(ir)
        const phiPsi = residue.phi_psi
        if (phiPsi.chain_id === chainID) {
            returnResult.push({
                chainId: phiPsi.chain_id,
                insCode: phiPsi.ins_code,
                seqNum: phiPsi.residue_number,
                restype: residue.residue_name(),
                isOutlier: !residue.is_allowed_flag,
                phi: phiPsi.phi(),
                psi: phiPsi.psi(),
                is_pre_pro: residue.residue_name() === 'PRO'
            })
        }
        residue.delete()
        phiPsi.delete()
    }
    ramachandraData.delete()
    return returnResult
}

const vectorPairStringIntToJSArray = (vectorData: emscriptem.vector<{ first: string; second: number }>) => {
    let result: { residue: string; slice: number; }[] = []
    const vectorSize = vectorData.size()
    for (let i = 0; i < vectorSize; i++) {
        const pair = vectorData.get(i)
        const residue = pair.first
        const slice = pair.second
        const jspair = { residue: residue, slice: slice }
        result.push(jspair)
    }
    vectorData.delete()
    return result
}

const vectorPairClipperCoordFloatToJSArray = (vectorData: emscriptem.vector<{ first: libcootApi.CootCartesian; second: number }>): libcootApi.DiffDiffMapPeaksJS => {
    let result: { value: number; coord: { x: number; y: number; z: number } }[] = []
    const vectorSize = vectorData.size()
    for (let i = 0; i < vectorSize; i++) {
        const pair = vectorData.get(i)
        const value = pair.second
        const clipperCoord = pair.first
        const coord = {
            x: clipperCoord.x(),
            y: clipperCoord.y(),
            z: clipperCoord.z(),
        }
        clipperCoord.delete()
        result.push({ value, coord })
    }
    vectorData.delete()
    return result
}

const simpleMeshToLineMeshData = (simpleMesh: libcootApi.SimpleMeshT, normalLighting: boolean): libcootApi.SimpleMeshJS => {

    const print_timing = false;
    const ts = performance.now()

    const vertices = simpleMesh.vertices;
    const triangles = simpleMesh.triangles;
    const trianglesSize = triangles.size()
    const verticesSize = vertices.size()

    let totIdxs_C = new Uint32Array(trianglesSize * 6)
    let totPos_C = new Float32Array(verticesSize * 3)
    let totNorm_C = new Float32Array(verticesSize * 3)
    let totCol_C = new Float32Array(verticesSize * 4)
    cootModule.getLineIndicesFromTriangles(triangles, totIdxs_C)
    cootModule.getPositionsFromVertices(vertices, totPos_C)
    cootModule.getNormalsFromVertices(vertices, totNorm_C)
    cootModule.getColoursFromVertices(vertices, totCol_C)

    const tm = performance.now()
    if (print_timing) console.log("DEBUG: SIMPLE MESH TO LINE MESH DATA C++", tm - ts)

    let totIdxs = totIdxs_C
    let totPos = totPos_C
    let totNorm = totNorm_C
    let totCol = totCol_C

    if (print_timing) {
        const te = performance.now()
        console.log("SIMPLE MESH TO LINE MESH DATA", te - ts)
    }

    vertices.delete();
    triangles.delete();
    // simple_mesh_t now carries two more vectors, and every field of a value_object arrives as
    // a handle that has to be freed whether or not this function looks at it. A line mesh
    // never has owners, but the empty vectors are still allocated.
    simpleMesh.vertex_owner?.delete();
    simpleMesh.vertex_owner_other?.delete();
    simpleMesh.vertex_owner_weight?.delete();
    simpleMesh.owners?.delete();

    if (normalLighting)
        return { status: simpleMesh.status, prim_types: [["NORMALLINES"]], useIndices: [[true]], idx_tri: [[totIdxs]], vert_tri: [[totPos]], additional_norm_tri: [[totNorm]], norm_tri: [[totNorm]], col_tri: [[totCol]] };
    else
        return { status: simpleMesh.status, prim_types: [["LINES"]], useIndices: [[true]], idx_tri: [[totIdxs]], vert_tri: [[totPos]], norm_tri: [[totNorm]], col_tri: [[totCol]] };

}

const auto_read_mtz = (mtzData: ArrayBufferLike) => {
    const theGuid = guid()
    const asUint8Array = new Uint8Array(mtzData)
    cootModule.FS_createDataFile(".", `${theGuid}.mtz`, asUint8Array, true, true);
    const tempFilename = `./${theGuid}.mtz`
    const result = molecules_container.auto_read_mtz(tempFilename)
    cootModule.FS_unlink(tempFilename)
    return result
}

const replace_map_by_mtz_from_file = (imol: number, mtzData: ArrayBufferLike, selectedColumns: { F: string; PHI: string; }) => {
    const theGuid = guid()
    const tempFilename = `./${theGuid}.mtz`
    const asUint8Array = new Uint8Array(mtzData)
    cootModule.FS_createDataFile(".", tempFilename, asUint8Array, true, true);
    const readMtzArgs: [number, string, string, string, string, boolean] = [imol, tempFilename, selectedColumns.F, selectedColumns.PHI, "", false]
    const result = molecules_container.replace_map_by_mtz_from_file(...readMtzArgs)
    cootModule.FS_unlink(tempFilename)
    return result
}

const generate_assembly = (coordString: string, assemblyNumber: string, mol_name: string) => {
    const gemmiStructure = cootModule.read_structure_from_string(coordString,mol_name)
    const assembly = cootModule.copy_to_assembly_to_new_structure(gemmiStructure,assemblyNumber)
    const assembly_cif_string = cootModule.get_mmcif_string_from_gemmi_struct(assembly)
    return molecules_container["read_coords_string"](assembly_cif_string,mol_name)
}

const new_positions_for_residue_atoms = (molToUpDate: number, residues: libcootApi.AtomInfo[][]) => {
    let success = 0
    const movedResidueVector = new cootModule.Vectormoved_residue_t()
    residues.forEach(atoms => {
        if (atoms.length > 0) {
            const atomInfo = atoms[0]
            const movedResidue = new cootModule.moved_residue_t(atomInfo.chain_id, parseInt(atomInfo.res_no), "")
            atoms.forEach(atom => {
                const movedAtom = new cootModule.moved_atom_t(atom.name, atom.alt_loc, atom.x, atom.y, atom.z, -1)
                movedResidue.add_atom(movedAtom)
                movedAtom.delete()
            })
            movedResidueVector.push_back(movedResidue)
            movedResidue.delete()
        }
    })
    const thisSuccess = molecules_container.new_positions_for_atoms_in_residues(molToUpDate, movedResidueVector)
    success += thisSuccess
    movedResidueVector.delete()
    return success
}

const read_mtz = (mapData: ArrayBufferLike, name: string, selectedColumns: { F: string; PHI: string; isDifference: boolean; }) => {
    const theGuid = guid()
    const asUint8Array = new Uint8Array(mapData)
    cootModule.FS_createDataFile(".", `${theGuid}.mtz`, asUint8Array, true, true);
    const tempFilename = `./${theGuid}.mtz`
    const read_mtz_args: [string, string, string, string, boolean, boolean] = [tempFilename, selectedColumns.F,
        selectedColumns.PHI, "", false, selectedColumns.isDifference]
    const molNo = molecules_container.read_mtz(...read_mtz_args)
    cootModule.FS_unlink(tempFilename)
    return molNo
}

const associate_data_mtz_file_with_map = (iMol: number, mtzData: { data: ArrayBufferLike; fileName: string; }, F: string, SIGF: string, FREE: string) => {
    const asUint8Array = new Uint8Array(mtzData.data)
    const mtzFilename = `./${mtzData.fileName}.mtz`
    // Named after the map's unique ID: already there when the map's MTZ is replaced (files.replace) or a
    // unique ID is reused, and FS_createDataFile refuses an existing file. Replaced with the new data.
    try {
        cootModule.FS_unlink(mtzFilename)
    } catch {
        // Not there yet
    }
    cootModule.FS_createDataFile(".", `${mtzData.fileName}.mtz`, asUint8Array, true, true);
    const args: [number, string, string, string, string] = [iMol, mtzFilename, F, SIGF, FREE]
    molecules_container.associate_data_mtz_file_with_map(...args)
    return mtzFilename
}


/** A buffer or image file that a .gltf refers to by relative URI. */
type GltfSidecar = { name: string; data: Uint8Array }

/**
 * Read a glTF or glb file and return it as mesh data.
 *
 * Each import gets its own directory, and everything goes into it under the name the file
 * actually has. Both halves of that matter. A .gltf keeps its buffers and images in separate
 * files and refers to them by relative URI, so "scene.bin" has to exist under that exact name
 * for tinygltf to find it - which rules out the guid this used to rename the file to. And the
 * directory is what makes the real names safe to use: two imports of the same scene, or a scene
 * whose buffer is called something as ordinary as "data.bin", cannot collide.
 *
 * (The C++ side has to co-operate, and until recently did not: it read the bytes itself and
 * handed them to tinygltf's memory loaders with an empty base directory, so no external file
 * could be resolved however the path was arranged. It now uses LoadASCIIFromFile and
 * LoadBinaryFromFile, which derive the base directory from the path.)
 *
 * The extension is normalised rather than preserved verbatim: tinygltf picks the binary or the
 * JSON parser by looking at it, the comparison is case-sensitive, and a .GLB read as text fails
 * with a confusing complaint about invalid JSON.
 */
/**
 * Put a glTF and its sidecars in the module's filesystem, run something over it, and tidy up.
 *
 * Each import gets its own directory, with everything in it under the name the file actually has.
 * Both halves matter. A .gltf keeps its buffers and images in separate files and refers to them by
 * relative URI, so "scene.bin" has to exist under that exact name for tinygltf to find it. And the
 * directory is what makes the real names safe to use: two imports of the same scene, or a scene
 * whose buffer is called something as ordinary as "data.bin", cannot collide.
 *
 * Shared by the merged and the grouped readers, which differ only in what they call once the
 * files are in place.
 */
const withGltfInFilesystem = <T>(
    fileData: ArrayBufferLike,
    name: string,
    sidecars: GltfSidecar[],
    read: (path: string) => T
): T => {
    const directory = `gltf_${guid()}`
    const files: string[] = []
    const directories = new Set<string>([directory])
    ensureCootModuleDirectory(directory)

    /** Writes one file at a URI relative to the import directory, and returns its path. */
    const write = (relative: string, data: Uint8Array): string | null => {
        // "." and ".." are dropped rather than followed: a URI is not allowed to climb out of
        // the directory it was loaded from, and a file that tries is not one to accommodate.
        const parts = relative.split("/").filter(part => part.length > 0 && part !== "." && part !== "..")
        const fileName = parts.pop()
        if (!fileName) return null
        const parent = [directory, ...parts].join("/")
        if (parts.length > 0) {
            ensureCootModuleDirectory(parent)
            parts.reduce((path, part) => {
                const next = `${path}/${part}`
                directories.add(next)
                return next
            }, directory)
        }
        cootModule.FS_createDataFile(parent, fileName, data, true, true)
        const path = `${parent}/${fileName}`
        files.push(path)
        return path
    }

    try {
        // Sidecars first, so that they are in place before anything tries to read them.
        for (const sidecar of sidecars) write(sidecar.name, sidecar.data)

        const stem = (name.split("/").pop() || "model").replace(/\.(gltf|glb)$/i, "")
        // The extension is normalised rather than preserved verbatim: tinygltf picks the binary or
        // the JSON parser by looking at it, the comparison is case-sensitive, and a .GLB read as
        // text fails with a confusing complaint about invalid JSON.
        const extension = name.toLowerCase().endsWith(".glb") ? ".glb" : ".gltf"
        // Always a usable path: the stem falls back to "model" and the extension is one of two
        // literals, so there is a filename here whatever the file was called.
        const path = write(`${stem}${extension}`, new Uint8Array(fileData))

        return read(`./${path}`)
    } finally {
        // Best effort, and deepest first. A directory left behind would leak for the lifetime of
        // the worker, but a throw in here would replace a real error - or a real result - with a
        // complaint about tidying up.
        for (const path of files) {
            try { cootModule.FS_unlink(path) } catch (_err) { /* already gone */ }
        }
        for (const path of [...directories].sort((a, b) => b.length - a.length)) {
            try { cootModule.FS.rmdir(path) } catch (_err) { /* not empty, or already gone */ }
        }
    }
}

/** One material's worth of an import, as flat arrays the main thread can put straight into a part. */
type GltfGroupJS = {
    vertices: Float32Array;
    normals: Float32Array;
    colours: Float32Array;
    indices: Uint32Array;
    /** Empty when this material's geometry carried no coordinates. */
    texCoords: Float32Array;
    /** The glTF material index, or -1. The main thread maps it to a texture. */
    material: number;
};

/**
 * Read a glTF as one mesh per material.
 *
 * Beside load_gltf rather than replacing it: everything that only wants geometry can go on using
 * that, and if this path misbehaves there is something to fall back to.
 *
 * The material is passed through as the bare glTF index. What it means - which image, decoded how
 * - is settled on the main thread, which has a browser to decode PNGs with and would otherwise be
 * handed sixteen megabytes of pixels across the worker boundary for every texture.
 */
const load_gltf_groups = (
    fileData: ArrayBufferLike,
    name: string,
    sidecars: GltfSidecar[] = []
): { status: number; name: string; groups: GltfGroupJS[] } => {
    return withGltfInFilesystem(fileData, name, sidecars, path => {
        const groups = cootModule.LoadGltfGroupsFromFile(path)
        try {
            const out: GltfGroupJS[] = []
            let status = 1
            let meshName = ""

            for (let i = 0; i < groups.size(); i++) {
                const group = groups.get(i)
                const mesh = group.mesh
                // A failure arrives as a single group whose mesh says so, exactly as the merged
                // call reports it - so there is one place to look whichever was used.
                if (mesh.status === 0) {
                    status = 0
                    meshName = mesh.name
                    mesh.vertices.delete()
                    mesh.triangles.delete()
                    group.texCoords.delete()
                    break
                }

                const vertexCount = mesh.vertices.size()
                const triangleCount = mesh.triangles.size()
                const vertices = new Float32Array(vertexCount * 3)
                const normals = new Float32Array(vertexCount * 3)
                const colours = new Float32Array(vertexCount * 4)
                const indices = new Uint32Array(triangleCount * 3)
                // The vectors, not the mesh. A simple_mesh_t is a value_object and crosses by
                // copy, so handing the whole mesh back makes embind rebuild it - every vertex -
                // on the way in; a registered vector crosses by reference and costs nothing.
                cootModule.getPositionsFromVertices(mesh.vertices, vertices)
                cootModule.getNormalsFromVertices(mesh.vertices, normals)
                cootModule.getColoursFromVertices(mesh.vertices, colours)
                cootModule.getTriangleIndicesFromTriangles(mesh.triangles, indices)

                // One memcpy rather than a call per element: a bound vector's `get` is a call
                // across the boundary, and a large mesh has millions of these.
                const texCoordCount = group.texCoords.size()
                const texCoords = new Float32Array(texCoordCount)
                if (texCoordCount > 0) cootModule.getFloatsFromVector(group.texCoords, texCoords)

                // These are C++ objects behind handles, not collected with the JS wrapper. The
                // mesh accessors above do not take ownership, so both are released here.
                mesh.vertices.delete()
                mesh.triangles.delete()
                group.texCoords.delete()

                out.push({ vertices, normals, colours, indices, texCoords, material: group.material })
            }

            return { status, name: meshName, groups: status === 0 ? [] : out }
        } finally {
            groups.delete()
        }
    })
}

const load_gltf = (
    fileData: ArrayBufferLike,
    name: string,
    sidecars: GltfSidecar[] = []
// The return type is spelt out, and deliberately requires status and name. simpleMeshToMeshData
// returns the five buffer arrays and nothing else, so returning its result directly - which this
// used to do, under a comment claiming it "carries status through" - silently dropped both. The
// importer's reason then died here, one hop short of the person who needed it, and every failure
// arrived as "contained no triangles". Requiring them makes that a compile error next time.
): libcootApi.SimpleMeshJS & { status: number; name: string } => {
    return withGltfInFilesystem(fileData, name, sidecars, path => {
        const simpleMesh = cootModule.LoadGltFromFile(path)
        // Read before the conversion, which deletes the two vectors. These two are plain
        // value_object fields rather than embind handles, so they survive that - but taking them
        // first keeps the dependency obvious.
        const status = simpleMesh.status
        const meshName = simpleMesh.name
        return { ...simpleMeshToMeshData(simpleMesh), status, name: meshName }
    })
}

const read_ccp4_map = (mapData: ArrayBufferLike, name: string, isDiffMap: boolean) => {
    const theGuid = guid()
    const asUint8Array = new Uint8Array(mapData)
    let fileExtension = ''
    if (name.toLowerCase().endsWith('.map.gz')) {
        fileExtension = 'map.gz'
    } else if (name.toLowerCase().endsWith('.mrc.gz')) {
        fileExtension = 'mrc.gz'
    }
    cootModule.FS_createDataFile(".", `${theGuid}${fileExtension}`, asUint8Array, true, true);
    const tempFilename = `./${theGuid}${fileExtension}`
    const read_map_args: [string, boolean] = [tempFilename, isDiffMap]
    let molNo = -1
    try {
        molNo = molecules_container.read_ccp4_map(...read_map_args)
    } catch (err) {
        console.warn(err)
    } finally {
        cootModule.FS_unlink(tempFilename)
    }
    return molNo
}

const setUserDefinedBondColours = (imol: number, colours: { cid: string; rgba: [number, number, number, number] }[], applyColourToNonCarbonAtoms: boolean = false) => {
    let colourMap = new cootModule.MapIntFloat4()
    let indexedResiduesVec = new cootModule.VectorStringUInt_pair()

    colours.forEach((colour, index) => {
        colourMap.set(index + 51, colour.rgba)
        const i = { first: colour.cid, second: index + 51 }
        indexedResiduesVec.push_back(i)
    })

    molecules_container.set_user_defined_bond_colours(imol, colourMap)
    molecules_container.set_user_defined_atom_colour_by_selection(imol, indexedResiduesVec, applyColourToNonCarbonAtoms)

    indexedResiduesVec.delete()
    colourMap.delete()
}

/**
 * Bloboids (DrawBloboids, wasm_src/bloboids.hh): an ellipsoid per chain of `cid`, coloured by the
 * representation's colour rules, each a CID and an RGBA colour, as getUserDefinedColours gives them.
 */
const drawBloboids = (imol: number, cid: string, colours: { cid: string; rgba: [number, number, number, number] }[]) => {
    const cids = new cootModule.VectorString()
    const rgba = new cootModule.VectorFloat()
    colours.forEach(colour => {
        cids.push_back(colour.cid)
        colour.rgba.forEach(c => rgba.push_back(c))
    })
    const mesh = molecules_container.DrawBloboids(imol, cid, cids, rgba)
    cids.delete()
    rgba.delete()
    return mesh
}

const privateerValidationToJSArray = (results: emscriptem.vector<privateer.ResultsEntry>): privateer.ResultsEntry[] => {

    const sanitizeID = (id: string): string => {
        const regex = /: *32/g;
        return id.replace(regex, '');
    }

    const data: privateer.ResultsEntry[] = [];
    const resultSize = results.size();
    for (let i = 0; i < resultSize; i++) {
        const entry = results.get(i);

        const collectedTorsions: privateer.TorsionEntry[] = [];
        const torsionsVec = entry.torsions;
        const torsionSize = torsionsVec.size();
        for (let j = 0; j < torsionSize; j++) {
            collectedTorsions.push(torsionsVec.get(j));
        }
        torsionsVec.delete()

        const regex: RegExp = /: *32/g;
        const sanitisedSVG = entry.svg.replace(regex, '');
        const sanitisedID = sanitizeID(entry.id as string);
        const entryJS: privateer.ResultsEntry = {
            torsions: collectedTorsions,
            svg: sanitisedSVG,
            id: sanitisedID,
            chain: entry.chain,
            wurcs: entry.wurcs,
            glyconnect_id: entry.glyconnect_id,
            glytoucan_id: entry.glytoucan_id,
            torsion_err: entry.torsion_err,
            anomer_err: entry.anomer_err,
            conformation_err: entry.conformation_err,
            puckering_err: entry.puckering_err,
            chirality_err: entry.chirality_err
        }

        data.push(entryJS);
    }

    results.delete();
    return data;
}

const privateerCremerPopleParametersToJSArray = (results: emscriptem.vector<privateer.CremerPopleParameters>): privateer.CremerPopleParameters[] => {
    const data: privateer.CremerPopleParameters[] = [];
    const resultSize = results.size();
    for (let i = 0; i < resultSize; i++) {
        const entry = results.get(i);
        const entryJS: privateer.CremerPopleParameters = {
            q: entry.q,
            phi: entry.phi, 
            theta: entry.theta,
            chain_id: entry.chain_id,
            residue_id: entry.residue_id
        }

        data.push(entryJS);
    }

    results.delete();
    return data;
}

const headerInfoGemmiAsJSObject = (result: libcootApi.headerInfoGemmi): libcootApi.headerInfoGemmiJS => {

    const journalMapKeys = result.journal.keys();

    const author_journal: libcootApi.AuthorJournal[] = []

    for(let i=0;i<journalMapKeys.size();i++){
         const key = journalMapKeys.get(i)
         if(key){
             const journalLines = result.journal.get(key)
             const authorLines = result.author.get(key)
             if(journalLines&&authorLines){
                  const author: string[] = stringArrayToJSArray(authorLines)
                  const journal: string[] = stringArrayToJSArray(journalLines)
                  author_journal.push({author,journal,id:key})
             }
         }
    }
    journalMapKeys.delete()

    return {
        title: result.title,
        compound: result.compound,
        software: result.software,
        author_journal
    }
}

const cellInfoAsJSObject = (result: libcootApi.mapCell): libcootApi.mapCellJS => {

        const cell: libcootApi.mapCellJS = {
            a: result.a(),
            b: result.b(),
            c: result.c(),
            alpha: result.alpha(),
            beta: result.beta(),
            gamma: result.gamma(),
        }
        return cell
}

const headerInfoAsJSObject = (result: libcootApi.headerInfo): libcootApi.headerInfoJS => {

    const authorLines = result.author_lines
    const author_lines: string[] = stringArrayToJSArray(authorLines)

    const compoundLines = result.compound_lines
    const compound_lines: string[] = stringArrayToJSArray(compoundLines)

    const journalLines = result.journal_lines
    const journal_lines: string[] = stringArrayToJSArray(journalLines)

    return {
        title: result.title,
        author_journal: [{author:author_lines,journal:journal_lines,id:"primary"}],
        compound_lines,
    }
}

const doPrivateerValidate = (messageData: {
    myTimeStamp: number;
    chainID?: string;
    messageId?: string;
    message: string;
    returnType: string;
    command: string;
    commandArgs: any[];
}) => {
    const fileDataString = messageData.commandArgs[0]
    const retCode = cootModule.validate(fileDataString,"thing.cif")
    const returnResult = privateerValidationToJSArray(retCode)
    return {
            messageId: messageData.messageId,
            myTimeStamp: messageData.myTimeStamp,
            messageTag: "result",
            result: {result: returnResult},
    }
}

// Turn a caught error into readable text. A C++ exception thrown in libcoot reaches JS
// as a WebAssembly.Exception, which stringifies to "[object WebAssembly.Exception]";
// with this build's ASSERTIONS, Emscripten puts [type, what()] in its message instead.
const describeError = (err: any): string => {
    const message = err?.message
    if (Array.isArray(message)) {
        return message.filter(Boolean).join(': ')
    }
    if (typeof message === 'string' && message.length > 0) {
        return err?.name ? `${err.name}: ${message}` : message
    }
    return String(err)
}

type SmoothSurfaceOptions = Record<string, number | boolean>
type SmoothAtomSurface = { positions: Float32Array; normals: Float32Array; indices: Uint32Array; atom: Int32Array; other: Int32Array; weight: Float32Array; near: Int32Array; nearGap: Float32Array }
/** What the C++ smoothSurfaceUnblurredFieldFromAtoms returns: the opened field before the blur, and what the blur needs. */
type SmoothNativeUnblurred = {
    field: Float32Array; changed: Uint8Array | null; interior: number; clamp: number
    nx: number; ny: number; nz: number; origin: number[]; spacing: number
    timings: { sas: number; seeds: number; transform: number; distance: number }
}
/** What the C++ smoothSurfaceFieldFromAtoms returns: the field ready to contour, its grid, and timings. */
type SmoothNativeField = {
    input: Float32Array; nx: number; ny: number; nz: number; origin: number[]; spacing: number
    timings: { sas: number; seeds: number; transform: number; distance: number; blur: number }
}
/** What the C++ smoothSurfaceFromAtoms (moorhen-wrappers-helpers.h) returns: the surface, its grid and timings. */
type SmoothNativeSurface = SmoothAtomSurface & {
    grid: { nx: number; ny: number; nz: number; spacing: number }
    timings: { sas: number; seeds: number; transform: number; distance: number; blur: number; contour: number; atoms: number }
}

/**
 * Moorhen's smooth surface of atoms packed x, y, z, r (wasm_src/smooth-surface.cc, threaded): the mesh
 * and each vertex's atoms, for colouring afterwards on the main thread (colours and residue owners
 * come from each vertex's atoms). `residueOf`: each atom's residue, as an index. { surface }, or
 * { surface: null } if there is nothing to contour.
 */
const smoothSurfaceFromAtoms = (packedAtoms: Float32Array, residueOf: Int32Array, probe: number, options: SmoothSurfaceOptions) => {
    const native = (cootModule as unknown as { smoothSurfaceFromAtoms?: (atoms: Float32Array, residueOf: Int32Array, probe: number,
        options: SmoothSurfaceOptions) => SmoothNativeSurface | null }).smoothSurfaceFromAtoms
    if (!native) throw new Error("This build of the Coot WASM has no smoothSurfaceFromAtoms: rebuild it with the current wasm_src")
    const surface = native(packedAtoms, residueOf, probe, options)
    if (!surface) return { surface: null }
    const t = surface.timings
    const field = t.sas + t.seeds + t.transform + t.distance + t.blur
    console.debug(`Smooth surface: ${packedAtoms.length / 4} atoms, grid ${surface.grid.nx}x${surface.grid.ny}x${surface.grid.nz} ` +
        `at ${surface.grid.spacing.toFixed(2)} Å, σ ${options.sigma} Å, max shift ${options.maxShift} Å; ` +
        `${surface.positions.length / 3} vertices, ${surface.indices.length / 3} triangles; field ${field.toFixed(0)} ms ` +
        `(sas ${t.sas.toFixed(0)}, seeds ${t.seeds.toFixed(0)}, transform ${t.transform.toFixed(0)}, distance ${t.distance.toFixed(0)}, ` +
        `blur ${t.blur.toFixed(0)}), contour (C++) ${(t.contour + t.atoms).toFixed(0)} ms`)
    const { grid, timings, ...arrays } = surface
    return { surface: arrays as SmoothAtomSurface }
}

/**
 * The smooth surface's field only (C++ smoothSurfaceFieldFromAtoms), for the rest of the surface to be
 * made on the GPU on the main thread (src/WebGPUComponents/smoothSurface): { field } with the field
 * ready to contour and its grid, or { field: null }.
 */
const smoothSurfaceFieldFromAtoms = (packedAtoms: Float32Array, probe: number, options: SmoothSurfaceOptions) => {
    const native = (cootModule as unknown as { smoothSurfaceFieldFromAtoms?: (atoms: Float32Array, probe: number,
        options: SmoothSurfaceOptions) => SmoothNativeField | null }).smoothSurfaceFieldFromAtoms
    if (!native) throw new Error("This build of the Coot WASM has no smoothSurfaceFieldFromAtoms: rebuild it with the current wasm_src")
    return { field: native(packedAtoms, probe, options) }
}

/**
 * The smooth surface's field up to the opening, unblurred (C++ smoothSurfaceUnblurredFieldFromAtoms),
 * for the GPU to blur and finish on the main thread (stage 2): { field } or { field: null }.
 */
const smoothSurfaceUnblurredFieldFromAtoms = (packedAtoms: Float32Array, probe: number, options: SmoothSurfaceOptions) => {
    const native = (cootModule as unknown as { smoothSurfaceUnblurredFieldFromAtoms?: (atoms: Float32Array, probe: number,
        options: SmoothSurfaceOptions) => SmoothNativeUnblurred | null }).smoothSurfaceUnblurredFieldFromAtoms
    if (!native) throw new Error("This build of the Coot WASM has no smoothSurfaceUnblurredFieldFromAtoms: rebuild it with the current wasm_src")
    return { field: native(packedAtoms, probe, options) }
}

const doCootCommand = (messageData: {
    myTimeStamp: number;
    chainID?: string;
    messageId?: string;
    message: string;
    returnType: string;
    command: string;
    commandArgs: any[];
}) => {

    const { returnType, command, commandArgs, messageId, myTimeStamp, message } = messageData


    try {

        let cootResult
        switch (command) {
            case 'shim_set_colour_map_for_map_coloured_by_other_map':
                cootResult = setColourMapForMapColouredByOtherMap(commandArgs as [number, [number, number, number]][])
                break
            case 'shim_get_map_contours_mesh_coloured_by_other_map': {
                // The colour map is one setting for all maps in Coot: set and used in one command, so that maps
                // coloured with different gradients cannot use each other's (map-display.md)
                const [colourTable, ...contourArgs] = commandArgs as [[number, [number, number, number]][], ...unknown[]]
                setColourMapForMapColouredByOtherMap(colourTable)
                cootResult = molecules_container.get_map_contours_mesh_using_other_map_for_colours(...(contourArgs as Parameters<typeof molecules_container.get_map_contours_mesh_using_other_map_for_colours>))
                break
            }
            case 'shim_generate_assembly':
                cootResult = generate_assembly(...commandArgs as [string, string, string])
                break
            case 'shim_new_positions_for_residue_atoms':
                cootResult = new_positions_for_residue_atoms(...commandArgs as [number, libcootApi.AtomInfo[][]])
                break
            case 'shim_read_mtz':
                cootResult = read_mtz(...commandArgs as [ArrayBufferLike, string, { F: string; PHI: string; isDifference: boolean; }])
                break
            case 'shim_auto_read_mtz':
                cootResult = auto_read_mtz(...commandArgs as [ArrayBuffer])
                break
            case 'shim_load_gltf':
                cootResult = load_gltf(...commandArgs as [ArrayBuffer, string, GltfSidecar[]])
                break
            case 'shim_load_gltf_groups':
                cootResult = load_gltf_groups(...commandArgs as [ArrayBuffer, string, GltfSidecar[]])
                break
            case 'shim_read_ccp4_map':
                cootResult = read_ccp4_map(...commandArgs as [ArrayBuffer, string, boolean])
                break
            case 'shim_associate_data_mtz_file_with_map':
                cootResult = associate_data_mtz_file_with_map(...commandArgs as [number, { data: ArrayBufferLike; fileName: string; }, string, string, string])
                break
            case 'shim_replace_map_by_mtz_from_file':
                cootResult = replace_map_by_mtz_from_file(...commandArgs as [number, ArrayBufferLike, { F: string; PHI: string; }])
                break
            case 'shim_set_bond_colours':
                cootResult = setUserDefinedBondColours(...commandArgs as [number, { cid: string; rgba: [number, number, number, number] }[], boolean])
                break
            case 'shim_draw_bloboids':
                cootResult = drawBloboids(...commandArgs as [number, string, { cid: string; rgba: [number, number, number, number] }[]])
                break
            case 'shim_export_map_as_mesh_file':
                cootResult = export_map_as_mesh_file(...commandArgs as [number, number, number, number, number, number, string])
                break
            case 'shim_export_molecule_as_mesh_file':
                cootResult = export_molecule_as_mesh_file(...commandArgs as [number, string, string, boolean, number, number, boolean, boolean, boolean, boolean, number, boolean, string])
                break
            case 'shim_export_molecular_representation_as_mesh_file':
                cootResult = export_molecular_representation_as_mesh_file(...commandArgs as [number, string, string, string, number, string, string?, Record<string, number>?])
                break
            case 'shim_get_molecular_representation_mesh': {
                // get_molecular_representation_mesh's arguments, then a worm's residue properties' JSON
                // and M2T integer parameters (or nulls)
                const [imol, cid, colourScheme, style, ssUsageScheme, residuePropertiesJson, intParameters] =
                    commandArgs as [number, string, string, string, number, string | null, Record<string, number> | null]
                cootResult = withM2tMoleculeState(imol, ssUsageScheme, residuePropertiesJson, intParameters,
                    () => molecules_container.get_molecular_representation_mesh(imol, cid, colourScheme, style, ssUsageScheme))
                break
            }
            case "parse_mon_lib_list_cif":
                cootResult = parseMonLibListCif(...commandArgs as [string])
                break
            case "shim_detect_xhpi_interactions":
                cootResult = detectXhpiInteractions(...commandArgs as [number, Record<string, string>?, string?])
                break
            case "SmallMoleculeCifToMMCif":
                cootResult = cootModule.SmallMoleculeCifToMMCif(...commandArgs as [string])
                break
            case "is64bit":
                cootResult = cootModule.is64bit()
                break
            case "shim_get_memory_stats":
                cootResult = workerMemoryStats()
                break
            case "get_coord_header_info":
                cootResult = cootModule.get_coord_header_info(...commandArgs as [string,string])
                break
            case "shim_export_metaballs_as_mesh_file":
                cootResult =  export_metaballs_as_mesh_file(...commandArgs as [number, string, number, number, number, string])
                break
            case "shim_get_map_unit_cell_grid":
                cootResult = getMapUnitCellGrid(...commandArgs as [number])
                break
            case "shim_smooth_surface_from_atoms":
                cootResult = smoothSurfaceFromAtoms(...commandArgs as [Float32Array, Int32Array, number, SmoothSurfaceOptions])
                break
            case "shim_smooth_surface_field_from_atoms":
                cootResult = smoothSurfaceFieldFromAtoms(...commandArgs as [Float32Array, number, SmoothSurfaceOptions])
                break
            case "shim_smooth_surface_unblurred_field_from_atoms":
                cootResult = smoothSurfaceUnblurredFieldFromAtoms(...commandArgs as [Float32Array, number, SmoothSurfaceOptions])
                break
            default:
                console.log("Calling",command)
                cootResult = molecules_container[command](...commandArgs)
                break
        }

        let returnResult;
        if (command === 'get_atom_overlaps') {
            console.log("get_atom_overlaps diagnostics:", {
                returnType,
                commandArgs,
                resultSize: cootResult?.size?.(),
                resultType: typeof cootResult,
                hasGet: typeof cootResult?.get,
            });
        }
        switch (returnType) {
            case 'number':
                returnResult = cootResult
                break
            case 'clipper_spacegroup':
                returnResult = cootResult.symbol_hm().as_string()
                break
            case 'map_cell_info_t':
                returnResult = cellInfoAsJSObject(cootResult)
                break
            case 'header_info_t':
                returnResult = headerInfoAsJSObject(cootResult)
                break
            case 'header_info_gemmi_t':
                returnResult = headerInfoGemmiAsJSObject(cootResult)
                break
            case 'texture_as_floats_t':
                returnResult = textureAsFloatsToJSTextureAsFloats(cootResult)
                break;
            case 'fit_ligand_info_array':
                returnResult = fitLigandInfoArrayToJSArray(cootResult)
                break;
            case 'string_array_array':
                returnResult = stringArrayArrayToJSArray(cootResult)
                break;
            case 'instanced_mesh_perm':
                returnResult = instancedMeshToMeshData(cootResult, true)
                break;
            case 'histogram_info_t':
                returnResult = histogramInfoToJSData(cootResult)
                break
            case 'symmetry':
                returnResult = symmetryToJSData(cootResult)
                break;
            case 'mmrrcc_stats':
                returnResult = mmrrccStatsToJSArray(cootResult)
                break;
            case 'fsc_result':
                returnResult = fscResultToJSArray(cootResult)
                break;
            case 'colour_rules':
                returnResult = colourRulesToJSArray(cootResult)
                break;
            case 'instanced_mesh_perfect_spheres':
                returnResult = instancedMeshToMeshData(cootResult, false, true)
                break;
            case 'instanced_mesh':
                returnResult = instancedMeshToMeshData(cootResult, false, false, 5)
                break;
            case 'instanced_mesh_bonds_only':
                // The bond cylinders of a bonds mesh without its atoms: what a link between two
                // representations needs, since each end's atom is already drawn by its own.
                returnResult = instancedMeshToMeshData(cootResult, false, false, 5, name => name.startsWith("cylinder-"))
                break;
            case 'mesh_perm3':
                returnResult = simpleMeshToMeshData(cootResult, true, true)
                break;
            case 'PickableMeshPerm':
                const mesh = cootResult.mesh
                const influence_index_offsets = cootResult.influence_index_offsets
                const influence_point_indexes = cootResult.influence_point_indexes
                const influence_weights = cootResult.influence_weights

                let influence_weights_C = new Float32Array(influence_weights.size())
                let influence_index_offsets_C = new Uint32Array(influence_index_offsets.size())
                let influence_point_indexes_C = new Uint32Array(influence_point_indexes.size())
                cootModule.getFloat32ArrayFromVector(influence_weights, influence_weights_C)
                cootModule.getUint32ArrayFromVector(influence_point_indexes, influence_point_indexes_C)
                cootModule.getUint32ArrayFromVector(influence_index_offsets, influence_index_offsets_C) // Size of vertices

                influence_index_offsets.delete()
                influence_point_indexes.delete()
                influence_weights.delete()

                const pick_points = cootResult.pick_points
                const pick_points_js = vectorArray3ToJSArray(pick_points)

                returnResult = {mesh:simpleMeshToMeshData(mesh, true),pick_info:{influence_weights:influence_weights_C,influence_index_offsets:influence_index_offsets_C,influence_point_indexes:influence_point_indexes_C,pick_points:pick_points_js}}
                break;
            case 'mesh_perm':
                returnResult = simpleMeshToMeshData(cootResult, true)
                break;
            case 'mesh_array':
                returnResult = simpleMeshVectorToMeshData(cootResult)
                console.log('array_mesh', returnResult);
                break;
            case 'mesh':
                returnResult = simpleMeshToMeshData(cootResult)
                break;
            case 'lit_lines_mesh':
                returnResult = simpleMeshToLineMeshData(cootResult, true)
                break;
            case 'lines_mesh':
                returnResult = simpleMeshToLineMeshData(cootResult, false)
                break;
            case 'float_array':
                returnResult = floatArrayToJSArray(cootResult)
                break;
            case 'int_array':
                returnResult = intArrayToJSArray(cootResult)
                break;
            case 'auto_read_mtz_info_array':
                returnResult = autoReadMtzInfoVectToJSArray(cootResult)
                break;
            case 'map_molecule_centre_info_t':
                returnResult = mapMoleculeCentreInfoToJSObject(cootResult)
                break;
            case 'string_array':
                returnResult = stringArrayToJSArray(cootResult)
                break;
            case 'residue_specs':
                returnResult = residueSpecToJSArray(cootResult)
                break;
            case 'atom_specs':
                returnResult = atomSpecToJSArray(cootResult)
                break;
            case 'vector_plain_atom_overlap':
                console.log("Converting plain atom overlaps");
                returnResult = plainAtomOverlapToJSArray(cootResult);
                console.log("Converted overlaps:", returnResult);
                break;
            case 'ramachandran_data':
                returnResult = ramachandranDataToJSArray(cootResult, messageData.chainID as string)
                break;
            case 'acedrg_types_for_bond_data':
                returnResult = acedrgTypesForBondDataToJSArray(cootResult.bond_types)
                break;
            case 'validation_data_json':
                returnResult = validationDataJSONToJSArray(JSON.parse(cootResult), messageData.chainID)
                break;
            case 'validation_data':
                returnResult = validationDataToJSArray(cootResult, messageData.chainID)
                break;
            case 'interesting_places_data':
                returnResult = interestingPlaceDataToJSArray(cootResult)
                break;
            case 'superpose_results':
                returnResult = SuperposeResultsToJSArray(cootResult)
                break
            case 'generic_3d_lines_bonds_box':
                returnResult = linesBoxToJSArray(cootResult)
                break;
            case 'vector_hbond':
                returnResult = vectorHBondToJSArray(cootResult)
                break;
            case 'status_instanced_mesh_pair':
                returnResult = { status: cootResult.first, mesh: instancedMeshToMeshData(cootResult.second, false, false, 5) }
                break;
            case 'string_string_pair_vector':
                returnResult = stringPairVectorToJSArray(cootResult)
                break
            case 'void':
                returnResult = null
                break
            case 'vector_pair_clipper_coord_float':
                returnResult = vectorPairClipperCoordFloatToJSArray(cootResult)
                break
            case 'vector_pair_string_int':
                returnResult = vectorPairStringIntToJSArray(cootResult)
                break
            case 'privateer_results':
                returnResult = privateerValidationToJSArray(cootResult)
                break
            case 'privateer_cremer_pople_parameters':
                returnResult = privateerCremerPopleParametersToJSArray(cootResult)
                break
            case 'status':
            default:
                returnResult = cootResult
                break;
        }

        try {
            cootResult.delete()
        } catch (err) {
            // pass
        }

        return {
            messageId, messageSendTime: Date.now(), command: command,
            consoleMessage: `Completed ${command} in ${Date.now() - myTimeStamp} ms`,
            result: { status: 'Completed', result: returnResult }
        }
    }

    catch (err) {
        console.log(err)
        return {
            messageId, myTimeStamp, message,
            consoleMessage: `EXCEPTION RAISED IN ${command}, ${describeError(err)}`,
            result: { status: 'Exception' }
        }
    }
}

// Reply to a message with an Exception status, so the caller's promise is settled
// instead of left pending for ever (which keeps the app's busy spinner on).
const postExceptionReply = (data: { messageId?: string; myTimeStamp?: number; message?: string; command?: string }, err: unknown) => {
    try {
        postMessage({
            messageId: data.messageId,
            myTimeStamp: data.myTimeStamp,
            message: data.message,
            consoleMessage: `EXCEPTION RAISED IN ${data.command ?? data.message}, ${describeError(err)}`,
            result: { status: 'Exception' },
        })
    } catch (postErr) {
        console.error(postErr)
    }
}

// Every message posted to the worker must get exactly one reply. Branches post their
// reply as their last statement, so anything they throw -- a wasm trap, a dead module
// after an abort, or a result that cannot be structured-cloned -- means no reply was
// sent, and we send an Exception reply instead.
onmessage = function (e) {
    try {
        dispatchMessage(e)
    } catch (err) {
        console.error(err)
        postExceptionReply(e.data, err)
    }
}

// The libcoot module, loaded once. Started by CootLoadModule, or by CootInitialize for a host
// that sends only that.
/**
 * The worker's memory, for the Dev menu's Memory section: the wasm heap (get_heap_stats_json, null in a
 * module built before it), and the files Coot keeps in its in-memory filesystem (undo backups among
 * them), whose contents are in the worker's JS heap rather than the wasm heap.
 */
function workerMemoryStats(): { heap: Record<string, number> | null; memfsBytes: number; memfsFiles: number; memfsByDir: Record<string, number> } {
    const heap = typeof cootModule.get_heap_stats_json === "function" ? JSON.parse(cootModule.get_heap_stats_json()) : null
    let memfsBytes = 0
    let memfsFiles = 0
    const memfsByDir: Record<string, number> = {}
    const fs = cootModule.FS
    const walk = (dir: string) => {
        for (const name of fs.readdir?.(dir) ?? []) {
            if (name === "." || name === "..") continue
            const path = dir === "/" ? `/${name}` : `${dir}/${name}`
            if (["/dev", "/proc", "/sys"].includes(path)) continue
            const stat = fs.stat?.(path)
            if (!stat) continue
            if (fs.isDir?.(stat.mode)) {
                walk(path)
            } else if (fs.isFile?.(stat.mode)) {
                memfsBytes += stat.size
                memfsFiles++
                const key = path.split("/").slice(0, 3).join("/") || "/"
                memfsByDir[key] = (memfsByDir[key] ?? 0) + stat.size
            }
        }
    }
    try {
        walk("/")
    } catch (err) {
        console.warn("Could not walk the in-memory filesystem:", err)
    }
    return { heap, memfsBytes, memfsFiles, memfsByDir }
}

let cootModulePromise: Promise<{ returnedModule: libcootApi.CootModule; scriptName: string; memory64: boolean }> | null = null

type LoadedCootModule = { returnedModule: libcootApi.CootModule; scriptName: string; memory64: boolean }

const createModuleFrom = async (scriptName: string, memory64: boolean): Promise<LoadedCootModule> => {
    // Fetch the Emscripten glue once and run it from a blob: URL. Emscripten starts each of the
    // pthread workers from mainScriptUrlOrBlob, so handing it that blob: URL means they start
    // from memory, instead of each requesting moorhen64.js from the server again (which showed up
    // in the Network panel as one more download for each worker, competing with the WASM). The glue still finds
    // moorhen64.wasm next to this worker, because it locates it from self.location, not from the
    // URL it was loaded from.
    //
    // The page puts ?v=<asset version> on this worker's URL (versionedAssetUrl in
    // src/utils/versionedUrl.ts), so that a new build is not served from the browser's cache of
    // an older one. The same query goes on the glue and the WASM, which have the same problem
    // and belong to the same build. It is empty for a host that starts the worker without one.
    const assetQuery = self.location.search
    const response = await fetch(`./${scriptName}${assetQuery}`)
    if (!response.ok) {
        throw new Error(`Could not fetch ${scriptName}: ${response.status} ${response.statusText}`)
    }
    let glueUrl = URL.createObjectURL(new Blob([await response.text()], { type: "text/javascript" }))
    try {
        // @ts-ignore
        importScripts(glueUrl);
    } catch (err) {
        // A host page whose Content Security Policy forbids blob: scripts: load the glue by its
        // URL, as before, and let the thread workers fetch it too.
        console.warn(`Could not run ${scriptName} from a blob: URL; loading it from the server instead`, err)
        glueUrl = `./${scriptName}${assetQuery}`
        // @ts-ignore
        importScripts(glueUrl);
    }
    // @ts-ignore
    const mod = memory64 ? createCoot64Module : createCootModule
    console.log(`Successfully loaded ${memory64 ? "64" : "32"}-bit libcoot in worker thread`)
    // glueUrl is never revoked: the pthread workers are created from it, and the pool can grow
    // later on.
    const returnedModule: libcootApi.CootModule = await mod({
        onRuntimeInitialized: () => { },
        mainScriptUrlOrBlob: glueUrl,
        // Needs locateFile in the glue's INCOMING_MODULE_JS_API (wasm_src/CMakeLists.txt). A glue
        // built without it ignores this and asks for the WASM without the query.
        locateFile: (path: string, scriptDirectory: string) => `${scriptDirectory}${path}${assetQuery}`,
        print: print,
        printErr: printErr,
    })
    return { returnedModule, scriptName, memory64 }
}

const loadCootModule = () => {
    if (cootModulePromise) {
        return cootModulePromise
    }
    let loading: Promise<LoadedCootModule>
    const memory64 = WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 5, 3, 1, 4, 1]))
    if (memory64) {
        // A browser can accept 64-bit memory yet still fail to run the 64-bit build: Safari
        // Technology Preview validates memory64, but Emscripten's glue rejects any Safari older
        // than the 64-bit build's MIN_SAFARI_VERSION. So fall back to the 32-bit build if the
        // 64-bit one fails at any stage: fetching its script or starting the module.
        loading = createModuleFrom("moorhen64.js", true).catch((err: any) => {
            console.error(err)
            console.log("Failed to start 64-bit libcoot in worker thread. Falling back to 32-bit.")
            return createModuleFrom("moorhen.js", false)
        })
    } else {
        loading = createModuleFrom("moorhen.js", false)
    }
    // Mark the promise handled here: CootInitialize may not attach its handler until data.tar.gz
    // has arrived, and a rejection before then would otherwise be logged as unhandled.
    loading.catch(() => { })
    cootModulePromise = loading
    return loading
}

const dispatchMessage = function (e: MessageEvent) {

    if (e.data.message === 'CootLoadModule') {
        // Sent by the command centre as soon as the worker exists, so libcoot downloads and
        // compiles while the main thread is still fetching data.tar.gz. CootInitialize then
        // waits for the same load. Reply now; a failure to load is reported by CootInitialize.
        loadCootModule()
        postMessage({ consoleMessage: 'Started loading libcoot', message: e.data.message, messageId: e.data.messageId })
    }

    else if (e.data.message === 'CootInitialize') {
        loadCootModule()
            .then(({ returnedModule, scriptName, memory64 }) => {
                console.log("Loaded",scriptName,". Is 64-bit:",memory64)

                cootModule = returnedModule;

                // Start-up timing, logged to the console and recorded as User Timing measures so
                // they also appear in a DevTools Performance trace.
                const recordStep = (label: string, start: number) => {
                    const end = performance.now()
                    performance.measure(`Coot start-up: ${label}`, { start, end })
                    console.log(`Coot start-up: ${label} took ${(end - start).toFixed(1)} ms`)
                }

                cootModule.FS.mkdir("data_tmp")
                const unpackStart = performance.now()
                return unpackCootData(e.data.data.cootData).then(() => {
                    recordStep("unpack data.tar.gz", unpackStart)

                    const containerStart = performance.now()
                    molecules_container = new cootModule.molecules_container_js(false)
                    recordStep("new molecules_container", containerStart)

                    molecules_container.set_use_gemmi(false)
                    molecules_container.set_show_timings(false)
                    molecules_container.set_refinement_is_verbose(false)
                    molecules_container.set_map_sampling_rate(1.7)
                    molecules_container.set_map_is_contoured_with_thread_pool(true)
                    // The pthread worker pool was sized for this limit when the module started
                    // (wasm_src/coot_env_web.js), so don't give coot a bigger one.
                    const threadLimit = cootModule.moorhenThreadLimit ?? 8
                    molecules_container.set_max_number_of_threads(threadLimit)
                    console.log(`Coot thread limit ${threadLimit}, pthread pool of ${cootModule.moorhenPthreadPoolSize ?? "?"} workers`)
                    cootModule.FS.mkdir("COOT_BACKUP")
                    // Only report success once molecules_container actually exists.
                    postMessage({ consoleMessage: 'Initialized molecules_container', message: e.data.message, messageId: e.data.messageId })
                })
            })
            .catch((err) => {
                console.error(err)
                postExceptionReply(e.data, err)
            })
    }

    else if (e.data.message === 'loadRotamerTables') {
        molecules_container.fill_rotamer_probability_tables()
        postMessage({
            messageId: e.data.messageId,
            myTimeStamp: e.data.myTimeStamp,
            consoleMessage: `Loaded rotamer probability tables`,
            message: e.data.message,
            result: { }
        })
    }
    else if (e.data.message === 'loadExtraData') {
        const unpackStart = performance.now()
        unpackCootData(e.data.data.cootData)
            .then(() => {
                console.log(`Unpacked extra Coot data in ${(performance.now() - unpackStart).toFixed(1)} ms`)
                postMessage({
                    messageId: e.data.messageId,
                    myTimeStamp: e.data.myTimeStamp,
                    consoleMessage: `Extracted data file`,
                    message: e.data.message,
                    result: { }
                })
            })
            .catch((err) => {
                console.error(err)
                postExceptionReply(e.data, err)
            })
    }

    else if (e.data.message === 'close') {
        molecules_container?.delete()
        postMessage({
            messageId: e.data.messageId,
            myTimeStamp: e.data.myTimeStamp,
            consoleMessage: `Closed molecules container`,
            message: e.data.message,
            result: {}
        })
    }

    else if (e.data.message === 'get_mtz_data') {
        const mtzData = cootModule.FS.readFile(e.data.fileName, { encoding: 'binary' });
        postMessage({
            messageId: e.data.messageId,
            myTimeStamp: e.data.myTimeStamp,
            consoleMessage: `Fetched mtz data for map ${e.data.molNo}`,
            message: e.data.message,
            result: { molNo: e.data.molNo, mtzData: mtzData }
        })
    }

    else if (e.data.message === 'get_map') {
        const theGuid = guid()
        const tempFilename = `./${theGuid}.map`
        molecules_container.writeCCP4Map(e.data.molNo, tempFilename)

        const mapData = cootModule.FS.readFile(tempFilename, { encoding: 'binary' }) as Uint8Array;
        cootModule.FS_unlink(tempFilename)
        postMessage({
            messageId: e.data.messageId,
            myTimeStamp: e.data.myTimeStamp,
            consoleMessage: `Fetched map of map ${e.data.molNo}`,
            message: e.data.message,
            result: { molNo: e.data.molNo, mapData: mapData.buffer }
        })
    }

    else if (e.data.message === 'delete_file_name') {
        const result = cootModule.FS_unlink(e.data.fileName)

        postMessage({
            messageId: e.data.messageId,
            myTimeStamp: e.data.myTimeStamp,
            messageTag: "result",
            result: result,
        })

    } else if (e.data.message === 'coot_command_list') {
        const resultList = e.data.commandList.map((command: any) => doCootCommand({ ...e.data, ...command }))
        postMessage({
            messageId: e.data.messageId, resultList
        })
    } else if (e.data.message === 'get_nef_restraints') {
        const noeString = e.data.commandArgs[0]
        const retCode = cootModule.get_nef_restraints(noeString)
        postMessage({
            messageId: e.data.messageId,
            myTimeStamp: e.data.myTimeStamp,
            messageTag: "result",
            result: retCode,
        })

    } else if (e.data.message === 'run_conkit_validate') {

        const fileDataPdb = e.data.commandArgs[0]
        const fileDataModel = e.data.commandArgs[1]
        const pdb_file_str = e.data.commandArgs[2]
        const model_file_str = e.data.commandArgs[3]
        const pdb_chain = e.data.commandArgs[4]
        const use_model_chain = e.data.commandArgs[5]
        const model_chain = e.data.commandArgs[6]
        const renumber = e.data.commandArgs[7]
        const specifySequence = e.data.commandArgs[8]
        const sequenceText = e.data.commandArgs[9]
        const sequenceFileName = e.data.commandArgs[10]

        if(specifySequence&&sequenceText&&sequenceFileName){
            cootModule.FS_createDataFile(".", sequenceFileName, sequenceText, true, true);
        }

        cootModule.FS_createDataFile(".", pdb_file_str, fileDataPdb, true, true);
        cootModule.FS_createDataFile(".", model_file_str, fileDataModel, true, true);

        const options: libcootApi.ValidateOptions = {
            pdb_file:pdb_file_str,
            model_file: model_file_str,
            seqfile: ((specifySequence&&sequenceFileName) ? sequenceFileName : ""),
            seqformat: "fasta",
            output: "conkit.json",
            overwrite: false,
            pdb_chain: pdb_chain,
            model_chain: (use_model_chain ? model_chain : ""),
            gap_opening_penalty: -1.0,
            gap_extension_penalty: -0.01,
            seq_separation_cutoff: 3,
            n_iterations: 20,
            use_gap_ss: false,
            gap_ss_w: 2.0,
            use_prf: false,
            prf_w: 1.0,
            map_align_silent: true,
            silent: false,
            renumber: renumber,
        }

        const retCode = cootModule.run_conkit_validate(options)
        cootModule.FS_unlink(pdb_file_str)
        cootModule.FS_unlink(model_file_str)
        if(specifySequence&&sequenceText&&sequenceFileName){
            cootModule.FS_unlink(sequenceFileName);
        }

        let jsonContents = JSON.stringify({residues:[]})
        if(retCode === 0 ){
            jsonContents = cootModule.FS.readFile("conkit.json", { encoding: 'utf8' }) as string
            cootModule.FS_unlink("conkit.json")
        }

        postMessage({
            messageId: e.data.messageId,
            myTimeStamp: e.data.myTimeStamp,
            messageTag: "result",
            result: jsonContents,
        })
    } else if (e.data.message === 'DrawCremerPopleSphere') {
        const fileDataString = e.data.commandArgs[0]
        const showRadialConformations = e.data.commandArgs[1]
        const retCode = cootModule.DrawCremerPopleSphere(fileDataString,showRadialConformations)
        const returnResult = simpleMeshToMeshData(retCode)
        postMessage({
            messageId: e.data.messageId,
            myTimeStamp: e.data.myTimeStamp,
            messageTag: "result",
            result: {result: returnResult},
        })
    } else if (e.data.message === 'privateer_calculate_cremer_pople_parameters') {
        const fileDataString = e.data.commandArgs[0]
        const retCode = cootModule.calculate_cremer_pople_parameters(fileDataString,"thing.cif")
        const returnResult = privateerCremerPopleParametersToJSArray(retCode)
        postMessage({
            messageId: e.data.messageId,
            myTimeStamp: e.data.myTimeStamp,
            messageTag: "result",
            result: {result: returnResult},
        })
    } else if (e.data.message === 'privateer_validate') {
        const returnResult = doPrivateerValidate(e.data)
        postMessage(returnResult)
    }

    if (e.data.message === 'coot_command') {
        const result = doCootCommand(e.data)
        // A unit-cell map grid can be hundreds of MB: hand its buffer over rather than copy it.
        const grid = e.data.command === "shim_get_map_unit_cell_grid"
            ? (result as { result?: { result?: { data?: unknown } } }).result?.result?.data : null
        // A smooth surface's arrays were made for this reply: hand them over too.
        const surface = e.data.command === "shim_smooth_surface_from_atoms"
            ? (result as { result?: { result?: { surface?: SmoothAtomSurface | null } } }).result?.result?.surface : null
        const field = e.data.command === "shim_smooth_surface_field_from_atoms"
            ? (result as { result?: { result?: { field?: SmoothNativeField | null } } }).result?.result?.field : null
        const unblurred = e.data.command === "shim_smooth_surface_unblurred_field_from_atoms"
            ? (result as { result?: { result?: { field?: SmoothNativeUnblurred | null } } }).result?.result?.field : null
        // So are a bonds topology's (get_bonds_topology).
        const topology = e.data.command === "get_bonds_topology"
            ? (result as { result?: { result?: Record<string, unknown> } }).result?.result : null
        const topologyBuffers = topology
            ? [...new Set(Object.values(topology).filter(v => ArrayBuffer.isView(v)).map(v => (v as ArrayBufferView).buffer as ArrayBuffer))]
            : []
        const smoothed = surface ? [...new Set(Object.values(surface).map(v => v.buffer as ArrayBuffer))]
            : field ? [field.input.buffer as ArrayBuffer]
            : unblurred ? [unblurred.field.buffer as ArrayBuffer, ...(unblurred.changed ? [unblurred.changed.buffer as ArrayBuffer] : [])] : []
        postMessage(result, grid instanceof Float32Array ? [grid.buffer] : topology ? topologyBuffers : smoothed)
    }
}
