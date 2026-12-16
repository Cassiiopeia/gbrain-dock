// The part of EngineAdapter behind the brains screen: team brains, one search over local and team brains, member keys.

import type { Access, KeyRequest } from "../brains/admin.ts";
import type { BrainSearch, BrainView, NewBrain } from "../brains/brains.ts";
import type { CreatedInvite, InviteRequest } from "../brains/invite.ts";
import type { MemoryList, MemoryListParams, MemoryPage } from "../core/contract-memory.ts";
import type { ToolChange } from "../brains/tools.ts";

export interface KeyChange extends KeyRequest {
  id: string;
  /** The key these permissions replace. */
  replace?: string;
}

export interface BrainViewMethods {
  /** The AI tool files offering (or withdrawing) a brain would change; nothing is written. */
  previewBrainTools(id: string, tools: boolean): Promise<{ changes: ToolChange[] }>;
  setBrainTools(request: { id: string; tools: boolean }): Promise<{ changes: ToolChange[] }>;
  listBrains(): Promise<{ brains: BrainView[]; isJoinOnly?: boolean }>;
  connectBrain(request: NewBrain): Promise<BrainView>;
  setBrainEnabled(request: { id: string; enabled: boolean }): Promise<BrainView>;
  removeBrain(request: { id: string }): Promise<{ removed: string }>;
  /** `brains` is a comma list of brain ids; without it every connected brain is searched. */
  searchBrains(q: string, brains: string | null): Promise<BrainSearch>;
  /** The newest pages of one team brain without a search; `filter` is all, session or worklog. */
  browseBrain(id: string, params: MemoryListParams): Promise<MemoryList>;
  /** One page of a team brain in full. */
  brainPage(id: string, slug: string, sourceId: string): Promise<MemoryPage>;
  brainAccess(id: string): Promise<Access>;
  saveBrainKey(change: KeyChange): Promise<{ id: string; key: string }>;
  revokeBrainKey(request: { id: string; keyId: string }): Promise<{ revoked: string }>;
  /** A new key wrapped in an invite file; the answer holds the key and goes to the manager's screen only. */
  createBrainInvite(request: InviteRequest & { id: string }): Promise<CreatedInvite>;
  /** Where an invite leads; the key is not in the answer. */
  checkBrainInvite(request: { text: string }): Promise<{ name: string; url: string }>;
}
