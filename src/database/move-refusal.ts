// A reason the person can meet: the screen says it in its own language, the message stays for logs.

import { DockError } from "../core/contract.ts";

export type RefusalReason = "space" | "storage" | "fileMissing" | "filePath" | "fileUpload" | "defaultFolder" | "mismatch" | "changed" | "notCarried" | "unconfirmed";

export class MoveRefusal extends DockError {
  constructor(
    public reason: RefusalReason,
    message: string,
    public values: Record<string, string | number> = {},
  ) {
    super("bad_request", message);
  }
}
