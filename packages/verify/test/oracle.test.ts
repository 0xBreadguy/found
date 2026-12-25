import { describe, expect, test } from "bun:test";
import { checkNVersion, runOracle } from "../src/n-version-oracle.ts";

describe("MoonBit oracle", () => {
  test("a malformed payload throws instead of returning verdicts", () => {
    expect(() => runOracle(["L|a|nonsense"], 1)).toThrow("line 1");
    expect(() => runOracle([], 0)).toThrow("empty payload");
  });

  test("agrees with core on every case", () => {
    const result = checkNVersion();
    expect(result.discrepancies).toEqual([]);
    expect(result.livingCases).toBeGreaterThan(5000);
    expect(result.chronologyCases).toBeGreaterThan(2000);
  }, 60_000);
});
