// Session storage and secret masking as they are really set (GET /api/capture): a screen that says "conversations are saved" reads it here.

import { apiFetch } from "../core.js";

/** Both values are null when the setting could not be read, so the screen then claims nothing. */
export async function loadSessionStorageState(signal) {
  try {
    const capture = await apiFetch("/api/capture?worklogs=0", { signal });
    return { isSessionStorageOn: capture.sessions === true, isAutoSaveOn: capture.autoSave?.isOn === true, isSecretMaskingOn: capture.maskSecrets === true };
  } catch {
    return { isSessionStorageOn: null, isAutoSaveOn: null, isSecretMaskingOn: null };
  }
}
