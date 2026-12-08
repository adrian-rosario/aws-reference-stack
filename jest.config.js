module.exports = {
  testEnvironment: "node",
  roots: ["<rootDir>/test"],
  testMatch: ["**/*.test.ts"],
  preset: "ts-jest",
  // CDK assertion tests each synth a full stack (CPU-heavy, not I/O-bound). Running them serially is
  // deterministic and avoids parallel-worker crashes on constrained runners; the suite is small/fast.
  maxWorkers: 1,
};
