module.exports = {
    // "globalSetup":  "<rootDir>/tests/setup.js",
    globalTeardown: "<rootDir>/tests/teardown.js",
    projects: [
        {
            displayName: "api-utils",
            testMatch: ["<rootDir>/tests/__tests__/**/*.test.js", "<rootDir>/tests/__tests__/**/*.test.ts"],
            // Node, stopping the wasm modules' threads after each test file (tests/environments/wasmThreads.cjs)
            testEnvironment: "<rootDir>/tests/environments/node.cjs",
            setupFilesAfterEnv: ["<rootDir>/tests/jestOutputFilter.js"],
            transform: {
                "^.+/public/MoorhenAssets/wasm/moorhen(?:64)?(?:\\.js)?$": "<rootDir>/tests/__mocks__/moorhenTransformer.cjs",
                "^.+/public/MoorhenAssets/wasm/gemmi(?:64)?(?:\\.js)?$": "<rootDir>/tests/__mocks__/moorhenTransformer.cjs",
                "^.+/public/MoorhenAssets/wasm/CootWorker(?:\\.js)?$": "<rootDir>/tests/__mocks__/cootWorkerTransformer.cjs",
                "^.+\\.(ts|tsx)?$": "babel-jest",
                "^.+\\.(js|jsx)$": "babel-jest",
            },
            transformIgnorePatterns: ["node_modules/(?!(uuid|node-fetch|delaunator|robust-predicates)/)"],
            moduleNameMapper: {
                "^localforage$": "<rootDir>/tests/__mocks__/mockLocalforage.js",
                "@/(.*)": "<rootDir>/src/$1"
            },
        },
        {
            displayName: "react-components",
            testMatch: ["<rootDir>/tests/__tests__/**/*.test.jsx", "<rootDir>/tests/__tests__/**/*.test.tsx"],
            setupFilesAfterEnv: ["<rootDir>/tests/jestOutputFilter.js"],
            // jsdom, stopping the wasm modules' threads after each test file (tests/environments/wasmThreads.cjs)
            testEnvironment: "<rootDir>/tests/environments/jsdom.cjs",
            preset: "ts-jest",
            transform: {
                "^.+/public/MoorhenAssets/wasm/moorhen(?:64)?(?:\\.js)?$": "<rootDir>/tests/__mocks__/moorhenTransformer.cjs",
                "^.+/public/MoorhenAssets/wasm/gemmi(?:64)?(?:\\.js)?$": "<rootDir>/tests/__mocks__/moorhenTransformer.cjs",
                "^.+/public/MoorhenAssets/wasm/CootWorker(?:\\.js)?$": "<rootDir>/tests/__mocks__/cootWorkerTransformer.cjs",
                "^.+\\.(ts|tsx)?$": "ts-jest",
                "^.+\\.(js|jsx)$": "babel-jest",
            },
            transformIgnorePatterns: ["node_modules/(?!(uuid|delaunator|robust-predicates)/)"],
            moduleNameMapper: {
                "\\.(css|less|scss)$": "<rootDir>/tests/__mocks__/mockStyle.js",
                "\\.(svg)$": "<rootDir>/tests/__mocks__/mockSvg.js",
                "^localforage$": "<rootDir>/tests/__mocks__/mockLocalforage.js",
                mockService: "<rootDir>/tests/__mocks__",
                "@/(.*)": "<rootDir>/src/$1"
            },
        },
    ],
};
