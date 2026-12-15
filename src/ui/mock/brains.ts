// Mock team brains for the UI preview: two connected brains, one of them managed from this PC (none on a first run).

import type { AccessKey, Project } from "../../brains/admin.ts";
import type { BrainView } from "../../brains/brains.ts";
import { parseInvite } from "../../brains/invite.ts";
import { m } from "../../core/i18n.ts";
import type { BrainViewMethods } from "../types-brains.ts";

export function mockBrainMethods(opts: { empty?: boolean } = {}): BrainViewMethods {
  let brains: BrainView[] = opts.empty ? [] : [
    { id: "platform", name: "Platform team", url: "https://brain.example.com/mcp", enabled: true, hasKey: true, hasAdminKey: true },
    { id: "design", name: "Design team", url: "https://design.example.com/mcp", enabled: false, hasKey: true, hasAdminKey: false },
  ];
  const projects: Project[] = ["common", "mobile-app", "server", "website"].map((id) => ({ id, name: id }));
  let keys: AccessKey[] = [
    { id: "k1", name: "owner", projects: projects.map((p) => p.id), write: "common", lastUsedAt: "2026-12-12T09:00:00Z" },
    { id: "k2", name: "member-a", projects: ["mobile-app", "common"], write: "mobile-app", lastUsedAt: null },
    { id: "k3", name: "member-b", projects: ["common"], write: null, lastUsedAt: "2026-12-10T02:30:00Z" },
  ];
  let next = 4;
  const find = (id: string) => brains.find((brain) => brain.id === id)!;
  const changes = (id: string, tools: boolean) => [
    { harness: "claude-code", target: "default", path: "~/.claude.json", add: tools ? [`gbrain-team-${id}`] : [], remove: tools ? [] : [`gbrain-team-${id}`] },
    { harness: "codex", target: "default", path: "~/.codex/config.toml", add: tools ? [`gbrain-team-${id}`] : [], remove: tools ? [] : [`gbrain-team-${id}`] },
  ];
  return {
    previewBrainTools: async (id, tools) => ({ changes: changes(id, tools) }),
    setBrainTools: async ({ id, tools }) => {
      Object.assign(find(id), { tools });
      return { changes: changes(id, tools) };
    },
    listBrains: async () => ({ brains }),
    connectBrain: async (request) => {
      const brain = { id: `team-${next++}`, name: request.name, url: request.url, enabled: true, hasKey: true, hasAdminKey: !!request.adminKey };
      brains = [...brains, brain];
      return brain;
    },
    setBrainEnabled: async ({ id, enabled }) => Object.assign(find(id), { enabled }),
    removeBrain: async ({ id }) => {
      brains = brains.filter((brain) => brain.id !== id);
      return { removed: id };
    },
    createBrainInvite: async ({ id, person, read, write }) => {
      const brain = find(id);
      const keyId = `k${next++}`;
      const granted = read?.length ? read : projects.map((project) => project.id);
      keys = [...keys, { id: keyId, name: person, projects: [...new Set([...(write ? [write] : []), ...granted])], write: write ?? null, lastUsedAt: null }];
      const invite = { kind: "gbrain-dock-invite", version: 1, name: brain.name, url: brain.url, key: `gbrain_mock_${keyId}_in_the_file` };
      return { keyId, fileName: `${id}-invite.json`, text: `${JSON.stringify(invite, null, 2)}\n`, notice: m("invite.containsKey") };
    },
    checkBrainInvite: async ({ text }) => {
      const { name, url } = parseInvite(text);
      return { name, url };
    },
    searchBrains: async (q, wanted) => {
      const ids = ["local", ...brains.filter((brain) => brain.enabled).map((brain) => brain.id)].filter((id) => wanted === null || wanted.split(",").includes(id));
      return { hits: q ? ids.map((brainId) => ({ id: `${brainId}-1`, kind: "doc" as const, slug: "guide", sourceId: "common", factId: null, title: `${q} — ${brainId}`, date: "2026-12-01", hint: "guide.md", snippet: `${q} …`, text: null, deletable: false, brainId })) : [], failed: [] };
    },
    browseBrain: async (id, params) => {
      const offset = Number(params.offset) || 0;
      const items = Array.from({ length: 8 }, (_, index) => ({ id: `common:note-${offset + index}`, kind: params.filter === "session" ? ("session" as const) : ("doc" as const), slug: `note-${offset + index}`, sourceId: "common", factId: null, title: `Made-up page ${offset + index + 1}`, date: "2026-12-01", hint: "note", snippet: "", text: null, deletable: false, brainId: id }));
      return { items, nextOffset: offset + 8 < 20 ? offset + 8 : null };
    },
    brainPage: async (_id, slug) => ({ item: { id: slug, kind: "doc" as const, slug, sourceId: "common", factId: null, title: slug, date: "2026-12-01", hint: slug, snippet: "", text: null, deletable: false }, text: `Made-up page ${slug}.`, truncated: false }),
    brainAccess: async () => ({ projects, keys }),
    saveBrainKey: async (change) => {
      const id = `k${next++}`;
      const read = [...new Set([...(change.write ? [change.write] : []), ...change.read])];
      keys = [...keys.filter((key) => key.id !== change.replace), { id, name: change.name, projects: read, write: change.write, lastUsedAt: null }];
      return { id, key: `gbrain_mock_${id}_shown_once` };
    },
    revokeBrainKey: async ({ keyId }) => {
      keys = keys.filter((key) => key.id !== keyId);
      return { revoked: keyId };
    },
  };
}
