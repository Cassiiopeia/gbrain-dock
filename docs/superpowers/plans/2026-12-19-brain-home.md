# Verify brain selection and import

1. Reproduce copy, separate and import with isolated PGlite homes using the external #283 runner.
2. Reuse withSavedConfig in src/serve/api.ts. Compare the saved home with the planned runner in src/commands/setup.ts inside the exclusive job.
3. Add --no-embed to importArgs in src/maintenance/ingest.ts. Keep the embed step separate.
4. Run bun run typecheck and bun test without a competing QA server. Repeat the scenarios and compare original tokens, search results and imported pages. Verify the release feed and downloaded artifacts.
