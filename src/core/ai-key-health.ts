// Whether the AI gateway last accepted the stored API key, as seen by the replies of this process (summaries, document discovery).

let rejected = false;

/** Records the HTTP status of one AI request: 401/403 mean the key was refused, any other success clears it. */
export function noteAiStatus(status: number): void {
  if (status === 401 || status === 403) rejected = true;
  else if (status < 400) rejected = false;
}

export function aiKeyRejected(): boolean {
  return rejected;
}

/** A new key starts without the old verdict. */
export function resetAiKeyHealth(): void {
  rejected = false;
}
