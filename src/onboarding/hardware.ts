// What this PC can run: operating system, chip kind, memory, free disk and NVIDIA video memory.
// Every probe may fail; a value that cannot be read is null and the rules treat it as unknown (never as zero).

import { statfsSync } from "node:fs";
import { dirname } from "node:path";
import { arch as hostArchitecture, platform as hostOperatingSystem, totalmem } from "node:os";
import { spawnHidden } from "../core/hidden-process.ts";

export type OperatingSystemId = "win32" | "darwin" | "linux";

export interface HardwareSnapshot {
  operatingSystem: OperatingSystemId;
  /** process.arch: arm64 on Apple silicon and ARM Windows. */
  cpuArchitecture: string;
  /** The machine is Apple silicon even when this process runs translated (Rosetta). */
  isAppleSilicon: boolean;
  /** Installed memory rounded to whole GiB (a "8 GB" Windows PC reports 7.7 GiB). */
  memoryGigabytes: number | null;
  /** Free space where the embedding model is stored, in GiB (one decimal). */
  freeDiskGigabytes: number | null;
  /** Largest NVIDIA card (nvidia-smi); null when there is none or its memory cannot be read. */
  nvidiaVideoMemoryGigabytes: number | null;
  /** Name of the NVIDIA card behind nvidiaVideoMemoryGigabytes. */
  nvidiaGpuName: string | null;
}

export interface HardwareProbes {
  operatingSystem: () => string;
  cpuArchitecture: () => string;
  totalMemoryBytes: () => number;
  /** Free bytes on the volume of this folder; null when it cannot be read. */
  freeBytesAt: (folder: string) => number | null;
  /** Runs a command and returns its standard output; null when it is missing, fails or runs too long. */
  runCommand: (command: string[]) => Promise<string | null>;
}

const BYTES_PER_GIBIBYTE = 1024 ** 3;
const MEBIBYTES_PER_GIBIBYTE = 1024;
const COMMAND_TIMEOUT_MILLISECONDS = 5000;

/** nvidia-smi also lives outside PATH on Windows (driver folder). */
const WINDOWS_NVIDIA_SMI = ["nvidia-smi", "C:\\Windows\\System32\\nvidia-smi.exe", "C:\\Program Files\\NVIDIA Corporation\\NVSMI\\nvidia-smi.exe"];

async function runWithTimeout(command: string[]): Promise<string | null> {
  try {
    const child = spawnHidden(command, { stdout: "pipe", stderr: "ignore" });
    const timer = setTimeout(() => child.kill(), COMMAND_TIMEOUT_MILLISECONDS);
    const output = await new Response(child.stdout).text();
    clearTimeout(timer);
    return (await child.exited) === 0 ? output : null;
  } catch {
    // The program is not installed: the probe has no answer.
    return null;
  }
}

/** Free bytes of the volume holding `folder`; a folder not created yet is answered by its nearest existing parent. */
function freeBytesOfVolume(folder: string): number | null {
  for (let candidate = folder; ; candidate = dirname(candidate)) {
    try {
      const stats = statfsSync(candidate);
      return stats.bavail * stats.bsize;
    } catch {
      // Not there (yet) or the volume cannot be asked: try the parent, and give up at the root.
      if (dirname(candidate) === candidate) return null;
    }
  }
}

export const HOST_PROBES: HardwareProbes = {
  operatingSystem: hostOperatingSystem,
  cpuArchitecture: hostArchitecture,
  totalMemoryBytes: totalmem,
  freeBytesAt: freeBytesOfVolume,
  runCommand: runWithTimeout,
};

function toOperatingSystemId(value: string): OperatingSystemId {
  return value === "win32" || value === "darwin" ? value : "linux";
}

/** "NVIDIA GeForce RTX 3060, 12288" lines (name, MiB) > the card with the most memory. */
export function parseNvidiaSmi(output: string): { name: string; videoMemoryGigabytes: number } | null {
  let best: { name: string; videoMemoryGigabytes: number } | null = null;
  for (const line of output.split(/\r?\n/)) {
    const separator = line.lastIndexOf(",");
    if (separator < 0) continue;
    const mebibytes = Number(line.slice(separator + 1).trim());
    if (!Number.isFinite(mebibytes) || mebibytes <= 0) continue;
    const videoMemoryGigabytes = Math.round((mebibytes / MEBIBYTES_PER_GIBIBYTE) * 10) / 10;
    if (!best || videoMemoryGigabytes > best.videoMemoryGigabytes) best = { name: line.slice(0, separator).trim(), videoMemoryGigabytes };
  }
  return best;
}

async function detectNvidia(operatingSystem: OperatingSystemId, probes: HardwareProbes): Promise<{ name: string; videoMemoryGigabytes: number } | null> {
  // macOS has no NVIDIA cards worth counting; Apple silicon shares its memory
  if (operatingSystem === "darwin") return null;
  const programs = operatingSystem === "win32" ? WINDOWS_NVIDIA_SMI : ["nvidia-smi"];
  for (const program of programs) {
    const output = await probes.runCommand([program, "--query-gpu=name,memory.total", "--format=csv,noheader,nounits"]);
    const card = output ? parseNvidiaSmi(output) : null;
    if (card) return card;
  }
  return null;
}

/** Apple silicon is read from the hardware flag: a translated (x64) process on an M-series Mac still counts. */
async function detectAppleSilicon(operatingSystem: OperatingSystemId, cpuArchitecture: string, probes: HardwareProbes): Promise<boolean> {
  if (operatingSystem !== "darwin") return false;
  if (cpuArchitecture === "arm64") return true;
  const flag = await probes.runCommand(["sysctl", "-in", "hw.optional.arm64"]);
  return flag?.trim() === "1";
}

/** Reads this PC; `modelsFolder` is where the embedding model will be stored (its volume's free space counts). */
export async function detectHardware(modelsFolder: string, probes: HardwareProbes = HOST_PROBES): Promise<HardwareSnapshot> {
  const operatingSystem = toOperatingSystemId(probes.operatingSystem());
  const cpuArchitecture = probes.cpuArchitecture();
  const memoryBytes = probes.totalMemoryBytes();
  const freeBytes = probes.freeBytesAt(modelsFolder);
  const [isAppleSilicon, nvidia] = await Promise.all([detectAppleSilicon(operatingSystem, cpuArchitecture, probes), detectNvidia(operatingSystem, probes)]);
  return {
    operatingSystem,
    cpuArchitecture,
    isAppleSilicon,
    memoryGigabytes: Number.isFinite(memoryBytes) && memoryBytes > 0 ? Math.round(memoryBytes / BYTES_PER_GIBIBYTE) : null,
    freeDiskGigabytes: freeBytes === null ? null : Math.round((freeBytes / BYTES_PER_GIBIBYTE) * 10) / 10,
    nvidiaVideoMemoryGigabytes: nvidia?.videoMemoryGigabytes ?? null,
    nvidiaGpuName: nvidia?.name ?? null,
  };
}
