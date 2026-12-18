// gbrain-dock's own MCP calls (metrics samples, memory search, summaries) show up in the gbrain server's output like any
// AI tool's call. Each own call is noted when it is sent; the server output line it causes is matched to it and does not count
// as "an AI tool used gbrain" (the confirmation of a manual gbrain update).

/** The server line is read a moment after the call was sent: this far apart still counts as the same call. */
const MATCH_WINDOW_MS = 2_000;
/** A note that no server line ever matched (a call to another server, a refused call) is dropped after this long. */
const NOTE_KEEP_MS = 60_000;

const ownCallStarts: number[] = [];

/** Call right before sending a tools/call to the local gbrain server. */
export function noteOwnToolCall(at: number = Date.now()): void {
  ownCallStarts.push(at);
  while (ownCallStarts.length && at - ownCallStarts[0]! > NOTE_KEEP_MS) ownCallStarts.shift();
}

/** True (and the note is used up) when a tool-call line seen at `at` is caused by one of gbrain-dock's own calls. */
export function consumeOwnToolCall(at: number): boolean {
  const index = ownCallStarts.findIndex((start) => Math.abs(at - start) <= MATCH_WINDOW_MS);
  if (index < 0) return false;
  ownCallStarts.splice(index, 1);
  return true;
}

/** Forgets every note (tests). */
export function resetOwnToolCalls(): void {
  ownCallStarts.length = 0;
}
