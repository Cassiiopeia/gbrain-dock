// What one AI tool has to say about its past conversations. A new tool is one file implementing this and one line in index.ts.

import type { BackfillTool } from "../../core/contract-backfill.ts";
import type { SessionInfo } from "../backfill-page.ts";

/** Where a profile of the tool keeps its sessions. */
export interface ProfileLocation {
  /** Tool name in the page slug and title, as the live capture names it. */
  slugTool: string;
  /** Profile folder. */
  folder: string;
  sessionsDir: string;
}

export interface BackfillSource {
  id: BackfillTool;
  /** Name in the profile list: "<label> (<folder name>)". */
  label: string;
  /** The harness (src/harness/registry.ts) whose detected profile roots are this tool's profiles. */
  harnessId: string;
  /** Past conversations can be imported, but automatic saving never reads this tool. */
  isImportOnly?: boolean;
  /** Location of the profile a harness root stands for. */
  profile(root: string): ProfileLocation;
  /** Further profile folders the harness detection does not report. */
  extraProfileFolders?(home: string): string[];
  /** The main session files below a sessions folder. */
  sessionFiles(sessionsDir: string): string[];
  /** Id and start time from the lines of a file's head; a field the lines do not (yet) show is left empty. */
  scanHead(lines: string[]): { sessionId: string; startedAt: string };
  /** Whether the head must show the session id too before reading stops. */
  headNeedsSessionId: boolean;
  /** The session id from what the head said (may be empty), the file name without ".jsonl" and the file path. */
  sessionId(fromHead: string, fileName: string, path: string): string;
  /** The conversation of one session file in the shape the page renderer takes. */
  parse(ref: SessionRef): Promise<SessionInfo>;
}

/** One session file with what the first lines say about it. */
export interface SessionRef {
  profileId: string;
  tool: BackfillTool;
  slugTool: string;
  path: string;
  size: number;
  /** Changes when the file does (size and modified time): a session found empty is looked at again then. */
  changeStamp: string;
  sessionId: string;
  /** ISO time of the first entry. */
  startedAt: string;
  /** Local calendar day of startedAt: what the range limits compare with. */
  day: string;
}
