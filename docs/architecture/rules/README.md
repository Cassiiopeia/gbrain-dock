# Architecture rules

One rule = a `.rule` file, plus an `.allow` file when violations already exist. The one test file
`test/architecture/architecture.rules.test.mjs` reads this folder and judges it in `bun test`: one test runs every `.rule` file and the translation check, and names each rule or language that fails.
A new rule is a new data file here, never a new test file.

## `<id>.rule`

```
description=Service URLs live only in src/core/endpoints.ts; tests and mock fixtures use example hosts
paths=src/
extensions=.ts
exclude=src/core/endpoints.ts,src/ui/mock/
pattern=https?://(github\.com|registry\.npmjs\.org|ollama\.com)/
```

- `paths`, `exclude`: path prefixes relative to the repo root, comma-separated. Not globs
- `pattern`: a regex (multiline mode). Everything after the first `=` is the value
- Empty `paths` means the whole repo

## `<id>.allow` (frozen list)

- The list of files that violated the rule when it was created. One path per line, `#` for comments
- **Lines can only be removed, never added.** Fix the code for new violations
- If a fixed file is still on the list, the test fails — remove that line

Verdict: violations − list = new violations (fail); list − violations = fixed items (fail, asking you to remove them from the list).
