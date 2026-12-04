import { DockError } from "./contract.ts";

const SEMVER = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

export function isSemver(version: string): boolean {
  return SEMVER.test(version);
}

/** Semver precedence: -1, 0 or 1. A prerelease sorts before its release (0.1.0-dev < 0.1.0). */
export function compareSemver(a: string, b: string): number {
  const matchA = SEMVER.exec(a.trim());
  const matchB = SEMVER.exec(b.trim());
  if (!matchA || !matchB) throw new DockError("bad_version", `not a semver version: ${!matchA ? a : b}`);
  for (let i = 1; i <= 3; i++) {
    const diff = Number(matchA[i]) - Number(matchB[i]);
    if (diff !== 0) return diff < 0 ? -1 : 1;
  }
  const prereleaseA = matchA[4];
  const prereleaseB = matchB[4];
  if (prereleaseA === undefined && prereleaseB === undefined) return 0;
  if (prereleaseA === undefined) return 1;
  if (prereleaseB === undefined) return -1;
  const partsA = prereleaseA.split(".");
  const partsB = prereleaseB.split(".");
  for (let i = 0; i < Math.max(partsA.length, partsB.length); i++) {
    if (partsA[i] === undefined) return -1;
    if (partsB[i] === undefined) return 1;
    const isNumericA = /^\d+$/.test(partsA[i]);
    const isNumericB = /^\d+$/.test(partsB[i]);
    if (isNumericA && isNumericB) {
      const diff = Number(partsA[i]) - Number(partsB[i]);
      if (diff !== 0) return diff < 0 ? -1 : 1;
    } else if (isNumericA !== isNumericB) return isNumericA ? -1 : 1;
    else if (partsA[i] !== partsB[i]) return partsA[i] < partsB[i] ? -1 : 1;
  }
  return 0;
}
