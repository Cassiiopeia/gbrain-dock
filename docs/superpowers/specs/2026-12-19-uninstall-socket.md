# Preserve brain data when uninstalling

For #282, leave the PGlite IPC socket out of the backup before removal. It represents a running process and Windows can deny metadata access. Apply the same rule to a separate brain inside the settings backup. Preserve ordinary files and keep stopping on other backup errors.
