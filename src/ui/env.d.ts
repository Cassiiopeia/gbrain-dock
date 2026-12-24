// TypeScript declarations for static UI assets imported as text for single-exe bundling.
declare module "*.html" {
  const content: string;
  export default content;
}

// Scripts handed to gbrain's bun at run time (database/move-back-carry.ts, backup/count-facts.ts)
declare module "*.mjs" {
  const content: string;
  export default content;
}

declare module "*.css" {
  const content: string;
  export default content;
}

declare module "*.js" {
  const content: string;
  export default content;
}

declare module "*.svg" {
  const content: string;
  export default content;
}

// A font imported with { type: "file" } gives the path of the embedded file.
declare module "*.woff2" {
  const path: string;
  export default path;
}
declare module "*.png" {
  const path: string;
  export default path;
}
// The pgvector files of the private PostgreSQL, imported with { type: "file" } too.
declare module "*.dll" {
  const path: string;
  export default path;
}
declare module "*.control" {
  const path: string;
  export default path;
}
declare module "*.sql" {
  const path: string;
  export default path;
}
declare module "*pgvector-LICENSE.txt" {
  const path: string;
  export default path;
}
