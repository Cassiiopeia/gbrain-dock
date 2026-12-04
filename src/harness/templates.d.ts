// Extension templates imported as text (`with { type: "text" }`) so `bun build --compile` embeds them.
declare module "*.ts.tmpl" {
  const content: string;
  export default content;
}

declare module "*.md.tmpl" {
  const content: string;
  export default content;
}
