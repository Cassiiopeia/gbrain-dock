import { timingSafeEqual } from "node:crypto";

/** Constant-time comparison of a request token with the expected one. */
export function isTokenMatch(given: string | null, expected: string): boolean {
  if (!given) return false;
  const givenBytes = Buffer.from(given);
  const expectedBytes = Buffer.from(expected);
  return givenBytes.length === expectedBytes.length && timingSafeEqual(givenBytes, expectedBytes);
}
