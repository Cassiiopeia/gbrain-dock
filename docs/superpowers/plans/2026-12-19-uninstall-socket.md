# Check the uninstall backup

1. Exercise runBackup on macOS using a disposable Unix socket beside real sample files.
2. Filter the specific PGlite socket before recursive copy in src/uninstall/backup.ts. Keep the rest of the backup and the low disk space refusal intact.
3. Verify both locations, a regular .sock file and a failing copy. Run typecheck, the existing suite and Windows clean installation in CI.
