// Pages already in the brain that came from subfolders a docs folder leaves out.

export interface LeftOutPages {
  count: number;
  /** The files, relative to the folder; only the first of them when there are many. */
  paths: string[];
  /** There may be more than counted. */
  isPartial?: boolean;
}
