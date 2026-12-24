# gbrain features and how GBrain-Dock treats them

Read from gbrain 0.60.739.0 (`src/core/cycle.ts`, `src/core/feature-flags.ts`, `src/core/config-runtime-keys.ts`) and from Dock's own calls in `src/maintenance/` and `src/serve/`.

**UI switch**: a person chooses it in Settings. **Automatic**: Dock applies it without a question. **Not offered**: gbrain keeps its own default; `gbrain config set` still works from a terminal.

| gbrain feature | What it does | gbrain default | Dock | Why |
|---|---|---|---|---|
| Keyword search and page read | find and open pages | on | Automatic | the base of every tool connection |
| MCP HTTP server (`serve --http`) | the brain for AI tools | off | Automatic | Dock starts and supervises it |
| Import of documents and conversations | write pages into the brain | off | UI switch (folders, save conversations) | the person decides what enters the brain |
| Semantic search (embeddings) | search by meaning | on when a model is set | UI switch (Settings > Search by meaning) | needs Ollama or another model |
| `embed --stale` | fills missing vectors | off (manual) | Automatic, after an import, while semantic search is on | an import without vectors is half done |
| Chat and query-expansion model | rewrites queries, answers `think` | per provider | UI switch (Settings > LLM) | a key or account is the person's |
| `think` (answer with sources) | synthesis over the brain | on when a chat model is set | Not offered as a switch | follows the LLM choice; the tools call it |
| Hot memory: `recall`, `remember`, `forget` | short facts across sessions | on | Automatic | used by the recall step of omp and pi; recall itself has a UI switch |
| Soft delete and restore (72 h) | a deleted page can be put back | on | Automatic | Dock's session cleanup relies on it |
| Cycle phases (`dream`: lint, backlinks, synthesize, extract, extract_facts, extract_atoms, skillopt, orphans, purge) | nightly enrichment of the brain | off until `gbrain dream` or autopilot runs | Not offered | paid model calls and page rewrites without a request; Dock's own schedule only imports, embeds and summarizes |
| Autopilot and jobs supervisor | runs the cycle on a schedule | off | Not offered | Dock has its own schedule; two schedulers would compete for the database |
| `sync.federated_v2` | parallel sync of several sources | on | Automatic | correctness default, no user choice needed |
| Transcript archive (`transcripts.archive.*`) | keeps raw conversation logs | off | Not offered | Dock imports conversations itself, with secret masking |
| Image OCR on import | reads text from images | on, capped ($1 per run) | Not offered | a cost cap already applies |
| `writer.lint_on_put_page` | checks a page after writing | off | Not offered | adds work to every write |
| Schema packs, skills, integrations (`schema`, `skillify`, `integrations install`) | extends the brain's types and tools | off | Not offered | expert setup |
| Low-value sessions | gbrain has no rule that classifies or skips them | none | Dock's own rule, UI switch ("skip non-conversations") plus cleanup with per-session keep | see below |

## Low-value sessions

gbrain 0.60.739.0 has no classifier for empty or greeting-only conversations, so Dock keeps the rule: [`templates/omp/session-rules.json`](../templates/omp/session-rules.json) holds the greetings, the "who are you" questions, the length below which a message counts as noise, and the slash-command pattern. A session is skipped only when **every** user message matches, or when it ran in a tool's own scratch folder.

- Cleanup of sessions already stored shows a list first, lets you keep single sessions, copies the pages into `session-copies` in the state folder before removing them (one file per session, deleted after 30 days and by an uninstall), deletes softly (gbrain keeps the pages for 72 hours) and can put them back. Nothing runs on its own.
- Not done: a second pass by the chat model for unclear cases.
