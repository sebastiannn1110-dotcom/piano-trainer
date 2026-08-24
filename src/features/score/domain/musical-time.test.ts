import { describe, expect, it } from "vitest";
import {
  addMusicalTime,
  compareMusicalTime,
  createMusicalTime,
  maxMusicalTime,
  multiplyMusicalTime,
  musicalTimeEquals,
  musicalTimeKey,
  subtractMusicalTime,
} from "./musical-time";

describe("musical time", () => {
  it("normalizes exact quarter-note fractions", () => {
    expect(createMusicalTime(4, 8)).toEqual({
      numerator: 1,
      denominator: 2,
      value: 0.5,
    });
    expect(createMusicalTime(1, -2)).toEqual({
      numerator: -1,
      denominator: 2,
      value: -0.5,
    });
  });

  it("adds, subtracts, multiplies and compares without float grouping", () => {
    const eighth = createMusicalTime(1, 2);
    const triplet = createMusicalTime(1, 3);
    expect(addMusicalTime(eighth, triplet)).toEqual(createMusicalTime(5, 6));
    expect(subtractMusicalTime(eighth, triplet)).toEqual(createMusicalTime(1, 6));
    expect(multiplyMusicalTime(triplet, 3)).toEqual(createMusicalTime(1));
    expect(compareMusicalTime(eighth, triplet)).toBe(1);
    expect(maxMusicalTime(eighth, triplet)).toBe(eighth);
    expect(musicalTimeEquals(createMusicalTime(2, 4), eighth)).toBe(true);
    expect(musicalTimeKey(createMusicalTime(2, 4))).toBe("1_2");
  });

  it("rejects unsafe or zero denominators", () => {
    expect(() => createMusicalTime(1, 0)).toThrow(RangeError);
    expect(() => createMusicalTime(Number.MAX_VALUE, 1)).toThrow(RangeError);
  });
});

