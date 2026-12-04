// Injected at build time by --define (scripts/build.ts); dev runs report 0.1.0-dev.
declare const GBRAIN_DOCK_BUILD_VERSION: string | undefined;
export const VERSION: string = typeof GBRAIN_DOCK_BUILD_VERSION === "string" ? GBRAIN_DOCK_BUILD_VERSION : "0.1.0-dev";
