// What the PostgreSQL brain holds, table by table, and which of it export and import cannot bring along.
// Read-only. A table named nowhere below counts as not carried, so a later gbrain version cannot hide a loss.

import { openByUrl } from "./checks.ts";
import { BUILT_IN_SKILLS, readNextSteps } from "./move-back-next-steps.ts";
import { isInsideFolder } from "./move-back-sources.ts";

/** Arrives in the built-in brain through export, import, the file upload or the row copy of move-back-carry. */
const CARRIED = ["fact_withdrawals", "files", "facts", "links", "page_aliases", "pages", "sources", "tags", "takes", "timeline_entries"];

/** Made again by the new brain, or bookkeeping, caches, logs and queues that belong to one database. */
const REBUILT = new Set(
  `access_group_members access_policy_migrations access_policy_revisions access_policy_state budget_ledger budget_reservations chronicle_judge_reservations chronicle_page_state
  chunk_fts code_edges_chunk code_edges_symbol code_traversal_cache content_chunks context_volunteer_events conversation_parser_llm_cache
  decide_review_queue decide_spend decide_state decide_sweep_deferred derived_generation_activations derived_generation_attempts
  derived_generation_items derived_generation_valve derived_generations dream_verdicts extract_atoms_page_state extract_atoms_transcript_state
  extract_rollup_7d fact_relink_attempts file_migration_ledger gbrain_cycle_locks git_canonical_brain ingest_applied_captures ingest_log
  mention_gazetteer_entries mention_index_status migration_impact_log oauth_codes oauth_grant_audit oauth_tokens op_checkpoint_paths
  op_checkpoints conversation_publication_clock core_edit_notices derivation_inputs episode_enrollments needs_rederive
  engine_writer_coverage_gaps engine_writer_observations engine_writer_sessions model_batch_attempts model_batch_items
  model_batch_source_grants model_batches oauth_refresh_rotations subagent_messages subagent_tool_executions sync_wanted_markers
  take_grade_cache wake_cron_runs page_body_manifest page_body_staging_parts page_body_staging_texts page_body_stagings page_derivation_spend
  page_embedding_budget page_extraction_state page_facts_reconcile page_generation_clock page_links page_mention_state page_projection_jobs
  page_retrievals page_segment_derivation_purge_pages page_segment_derivation_purges page_segment_derivations page_segment_texts
  page_view_digests page_write_guards persistence_brain persistence_consumers persistence_counters persistence_effects persistence_graduation
  persistence_host_bindings persistence_local_writers persistence_source_bindings persistence_topology_changes persistence_worktree_refreshes
  persistence_worktrees persistence_writer_protocols planner_stats_deltas planner_stats_state query_cache retrieval_event_links
  retrieval_event_pages retrieval_events search_telemetry secret_store_occurrence session_context_state shared_skill_delivery_batches
  shared_skill_packs shared_skill_policies shared_skill_policy_audit shared_skill_revision_leases shared_skill_revisions shared_skill_state
  subagent_rate_leases sync_notifier_leases sync_notifier_sources trust_policy_state wanted_links chat_usage_log eval_candidates
  eval_capture_failures eval_contradictions_cache eval_contradictions_runs eval_takes_quality_runs mcp_request_log mcp_request_log_rollup
  mcp_spend_log mcp_spend_reservations minion_attachments minion_budget_log minion_inbox minion_jobs minion_lease_pressure_log
  minion_self_fix_log`.split(/\s+/),
);

/** Not carried, under the name the screen has a sentence for. */
const NAMED: Record<string, string[]> = {
  versions: ["page_versions"],
  tokens: ["access_tokens"],
  oauth: ["oauth_clients"],
  history: ["persistence_requests"],
  rawData: ["raw_data"],
  slugAliases: ["slug_aliases"],
  secrets: ["secret_store"],
  accessRules: ["access_rules"],
  members: ["access_members", "access_groups"],
  sharedSkills: ["shared_skill_members"],
  pinnedQuestions: ["pinned_questions"],
  openLoops: ["open_loops"],
  mutedSenders: ["loop_suppressions"],
};

/** May stay behind, listed on screen first: page history, trash, access tokens, app registrations, write history, settings, unpinned questions, closed items, removed member names. Anything else stops the move. */
const ACCEPTED_LOSSES = new Set(["versions", "deletedPages", "tokens", "oauth", "history", "settings", "unpinnedQuestions", "closedItems", "removedMembers"]);
/** Settings every brain writes itself; the embedding ones travel in the config file. */
const OWN_SETTING = /^(version|engine|embed\..*|embedding_.*|persistence\..*|trust\..*|write_gate\..*|shared_skills\..*|graduation\..*|_internal\..*|schema\..*|search\.mode_source|search\.chunk_fts_.*)$/;
const DEFAULT_SETTINGS: Record<string, string> = { chunk_strategy: "semantic", "search.mode": "conservative", "search.reranker.enabled": "false", "brain.audience": "personal" };

export interface LeftBehind {
  kind: string;
  count: number;
  /** The move is refused while these exist. */
  isBlocking?: boolean;
  /** Which tables, for a blocking item the person cannot settle: for the report and the log, never for a sentence on screen. */
  tables?: string;
  /** Terminal commands that settle a blocking item; absent when nothing a person does can settle it. */
  commands?: string[];
}

export interface Inventory {
  leftBehind: LeftBehind[];
  /** A source keeps its files outside the brain folder. */
  hasOutsideFolders: boolean;
  /** Changes when someone writes to the brain. */
  fingerprint: string;
  /** Rows of pages that are not deleted: deleted pages stay behind, so their rows cannot be expected in the copy. */
  live: { links: number; tags: number; timeline: number };
}

export async function readInventory(databaseUrl: string, password: string, brainDir: string): Promise<Inventory> {
  const sql = openByUrl(databaseUrl, password);
  try {
    const tables = ((await sql`SELECT tablename FROM pg_tables WHERE schemaname = current_schema() ORDER BY 1`) as { tablename: string }[]).map((row) => row.tablename);
    const counts = new Map<string, number>();
    for (const table of tables) {
      // Names come from the catalog, quoted as identifiers; only the number of rows is read
      const [row] = (await sql.unsafe(`SELECT count(*)::int AS n FROM "${table.replaceAll('"', '""')}"`)) as { n: number }[];
      counts.set(table, row!.n);
    }
    const [pages] = (await sql`SELECT count(*) FILTER (WHERE deleted_at IS NOT NULL)::int AS deleted, coalesce(max(updated_at)::text, '') AS latest FROM pages`) as { deleted: number; latest: string }[];
    const settings = (await sql`SELECT key, value FROM config`) as { key: string; value: string }[];
    const folders = (await sql`SELECT local_path FROM sources WHERE local_path IS NOT NULL`) as { local_path: string }[];

    const [live] = (await sql`SELECT
      (SELECT count(*)::int FROM links l JOIN pages a ON a.id = l.from_page_id JOIN pages b ON b.id = l.to_page_id WHERE a.deleted_at IS NULL AND b.deleted_at IS NULL) AS links,
      (SELECT count(*)::int FROM tags t JOIN pages p ON p.id = t.page_id WHERE p.deleted_at IS NULL) AS tags,
      (SELECT count(*)::int FROM timeline_entries e JOIN pages p ON p.id = e.page_id WHERE p.deleted_at IS NULL) AS timeline`) as { links: number; tags: number; timeline: number }[];

    const present = new Set(tables);
    const nextSteps = await readNextSteps(sql, present);
    // Settled rows stay in the database: what the person unpinned or closed is listed as left behind, not as blocking
    const count = async (table: string, query: () => PromiseLike<unknown>) => (present.has(table) ? ((await query()) as { n: number }[])[0]!.n : 0);
    const unpinned = await count("pinned_questions", () => sql`SELECT count(*)::int AS n FROM pinned_questions WHERE state = 'archived'`);
    const closed = await count("open_loops", () => sql`SELECT count(*)::int AS n FROM open_loops WHERE status NOT IN ('open', 'stale')`);
    const liveSkills = await count("shared_skill_heads", () => sql`SELECT count(*)::int AS n FROM shared_skill_heads WHERE NOT deleted AND NOT name = ANY(string_to_array(${BUILT_IN_SKILLS.join(",")}, ','))`);
    const removed = await count("access_members", () => sql`SELECT count(*)::int AS n FROM access_members WHERE tombstoned_at IS NOT NULL`);
    const sum = (names: string[]) => names.reduce((total, name) => total + (counts.get(name) ?? 0), 0);
    const listed = new Set([...CARRIED, ...REBUILT, ...Object.values(NAMED).flat(), "config", "shared_skill_heads"]);
    const unknown = tables.filter((name) => !listed.has(name) && counts.get(name));
    const ownSettings = settings.filter(({ key, value }) => !OWN_SETTING.test(key) && DEFAULT_SETTINGS[key] !== value);
    const settled: Record<string, number> = { pinnedQuestions: unpinned, openLoops: closed, members: removed };
    const leftBehind: LeftBehind[] = [
      { kind: "deletedPages", count: pages!.deleted },
      ...Object.entries(NAMED).map(([kind, names]) => ({ kind, count: sum(names) - (settled[kind] ?? 0), tables: names.filter((name) => counts.get(name)).join(", ") })),
      { kind: "unpinnedQuestions", count: unpinned },
      { kind: "closedItems", count: closed },
      { kind: "removedMembers", count: removed },
      { kind: "skills", count: liveSkills },
      { kind: "settings", count: ownSettings.length },
      { kind: "other", count: sum(unknown), tables: unknown.join(", ") },
    ]
      .filter((item) => item.count > 0)
      .map(({ tables: names, ...item }: LeftBehind) => {
        const isBlocking = !ACCEPTED_LOSSES.has(item.kind);
        const commands = nextSteps[item.kind];
        return { ...item, isBlocking, ...(commands?.length ? { commands } : isBlocking && names ? { tables: names } : {}) };
      });
    // Every write through gbrain adds a history row, so an edit that changes no row count is seen too
    const watched = [...CARRIED, ...Object.values(NAMED).flat(), ...unknown];
    return {
      leftBehind,
      live: live!,
      hasOutsideFolders: folders.some((folder) => !isInsideFolder(brainDir, folder.local_path)),
      fingerprint: JSON.stringify([watched.map((name) => counts.get(name) ?? 0), unpinned, closed, removed, liveSkills, pages!.latest, ownSettings.map(({ key, value }) => `${key}=${value}`).sort()]),
    };
  } finally {
    await sql.close();
  }
}
