// Trial features in the console: which are on, and the one being previewed. A preview lives only in this page,
// so closing the window, reloading or a crash starts with the old screen and nothing stored.
import { apiFetch } from "./core.js";

let known = [];
let previewedId = null;
const listeners = new Set();

const notify = () => listeners.forEach((listener) => listener());

export const onFeaturesChanged = (listener) => listeners.add(listener);
export const knownFeatures = () => known;
export const previewedFeatureId = () => previewedId;

/** The one check a screen makes before showing a trial feature. */
export const isFeatureOn = (id) => previewedId === id || known.some((feature) => feature.id === id && feature.isEnabled);

export async function loadTrialFeatures() {
  known = await apiFetch("/api/trials").catch(() => []);
  notify();
}

export function startPreview(id) {
  previewedId = id;
  notify();
}

export function stopPreview() {
  previewedId = null;
  notify();
}

/** Stores a choice (or, without isEnabled, that the introduction was seen). Throws when it was not saved. */
export async function saveFeature(id, isEnabled) {
  known = await apiFetch("/api/trials", { method: "POST", body: JSON.stringify({ id, isEnabled }) });
  notify();
}
