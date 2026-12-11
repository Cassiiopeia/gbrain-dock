// What is not worth indexing: boilerplate files every repository carries, and folders that only hold templates,
// samples, test data or vendored copies.

const NOISE_FILES = new Set([
  "readme", "license", "licence", "changelog", "changes", "history", "contributing", "code_of_conduct", "security", "notice",
  "authors", "contributors", "maintainers", "codeowners", "support", "funding", "pull_request_template", "issue_template",
  "release_notes", "releasenotes", "todo", "copying", "third_party_notices", "thirdpartynotices",
]);

const NOISE_SEGMENTS = new Set([
  "template", "templates", "sample", "samples", "example", "examples", "fixture", "fixtures", "testdata", "test-data",
  "snapshots", "licenses", "licences", "vendor", "vendored", "third_party", "third-party", "thirdparty", "site-packages",
  "locale", "locales", "i18n", "man", "mocks", "__mocks__", "archive-old", "\uc591\uc2dd", "\uc11c\uc2dd", "\ud15c\ud50c\ub9bf",
]);

export function isNoiseFileName(name: string): boolean {
  const dot = name.lastIndexOf(".");
  const stem = (dot > 0 ? name.slice(0, dot) : name).toLowerCase();
  return NOISE_FILES.has(stem) || NOISE_FILES.has(stem.replace(/[-.\s]/g, "_"));
}

/** The first folder name of the path (below the scan roots) that marks it as templates, samples, vendored or test data. */
export function noiseSegment(path: string): string | null {
  for (const segment of path.toLowerCase().split("/")) if (NOISE_SEGMENTS.has(segment)) return segment;
  return null;
}
