/**
 * Exact musical time expressed in quarter-note units. A quarter note is 1,
 * an eighth note is 1/2, a half note is 2, and a whole note is 4.
 */
export interface MusicalTime {
  readonly numerator: number;
  readonly denominator: number;
  readonly value: number;
}

function greatestCommonDivisor(left: number, right: number): number {
  let a = Math.abs(left);
  let b = Math.abs(right);
  while (b !== 0) {
    const remainder = a % b;
    a = b;
    b = remainder;
  }
  return a === 0 ? 1 : a;
}

export function createMusicalTime(
  numerator: number,
  denominator = 1,
): MusicalTime {
  if (!Number.isSafeInteger(numerator)) {
    throw new RangeError("Musical-time numerator must be a safe integer");
  }
  if (!Number.isSafeInteger(denominator) || denominator === 0) {
    throw new RangeError("Musical-time denominator must be a non-zero safe integer");
  }

  const sign = denominator < 0 ? -1 : 1;
  const normalizedNumerator = numerator * sign;
  const normalizedDenominator = denominator * sign;
  const divisor = greatestCommonDivisor(
    normalizedNumerator,
    normalizedDenominator,
  );
  const reducedNumerator = normalizedNumerator / divisor;
  const reducedDenominator = normalizedDenominator / divisor;

  return Object.freeze({
    numerator: reducedNumerator,
    denominator: reducedDenominator,
    value: reducedNumerator / reducedDenominator,
  });
}

export const ZERO_MUSICAL_TIME = createMusicalTime(0);

export function addMusicalTime(
  left: MusicalTime,
  right: MusicalTime,
): MusicalTime {
  return createMusicalTime(
    left.numerator * right.denominator + right.numerator * left.denominator,
    left.denominator * right.denominator,
  );
}

export function subtractMusicalTime(
  left: MusicalTime,
  right: MusicalTime,
): MusicalTime {
  return createMusicalTime(
    left.numerator * right.denominator - right.numerator * left.denominator,
    left.denominator * right.denominator,
  );
}

export function multiplyMusicalTime(
  time: MusicalTime,
  numerator: number,
  denominator = 1,
): MusicalTime {
  return createMusicalTime(
    time.numerator * numerator,
    time.denominator * denominator,
  );
}

export function compareMusicalTime(
  left: MusicalTime,
  right: MusicalTime,
): number {
  const difference =
    left.numerator * right.denominator - right.numerator * left.denominator;
  return difference === 0 ? 0 : difference < 0 ? -1 : 1;
}

export function maxMusicalTime(
  left: MusicalTime,
  right: MusicalTime,
): MusicalTime {
  return compareMusicalTime(left, right) >= 0 ? left : right;
}

export function musicalTimeEquals(
  left: MusicalTime,
  right: MusicalTime,
): boolean {
  return (
    left.numerator === right.numerator && left.denominator === right.denominator
  );
}

export function musicalTimeKey(time: MusicalTime): string {
  return `${time.numerator}_${time.denominator}`;
}

