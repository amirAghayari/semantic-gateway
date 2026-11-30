const { createDefaultEsmPreset } = require("ts-jest");

/** @type {import("jest").Config} **/
module.exports = {
  ...createDefaultEsmPreset({ tsconfig: "tsconfig.spec.json" }),
  testEnvironment: "node",
  testPathIgnorePatterns: ["<rootDir>/dist/", "<rootDir>/load-tests/"],
  moduleNameMapper: {
    "^(\\.{1,2}/.*)\\.js$": "$1",
  },
};
