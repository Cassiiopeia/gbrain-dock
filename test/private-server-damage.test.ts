// Only broken content may lead to a new data folder; a file that could not be read never does.
import { expect, test } from "bun:test";
import { isDamagedDatabase } from "../src/database/private-server-swap.ts";

const noControlFile = (reason: string) =>
  `the database server did not start: postgres: could not find the database system\nExpected to find it in the directory "/x/data",\nbut could not open file "/x/data/global/pg_control": ${reason}`;

const CASES: [message: string, isDamaged: boolean][] = [
  [noControlFile("No such file or directory"), true],
  [noControlFile("Operation not permitted"), false],
  [noControlFile("Permission denied"), false],
  [noControlFile("Access is denied."), false],
  [noControlFile("Resource busy"), false],
  [noControlFile("some error nobody listed"), false],
  ['PANIC:  could not read file "global/pg_control": Input/output error', false],
  ['PANIC:  could not read file "global/pg_control": read 100 of 8192', true],
  ["PANIC:  could not locate a valid checkpoint record", true],
  ['FATAL:  could not open file "global/pg_control": The process cannot access the file because it is being used by another process.', false],
  ['FATAL:  could not read block 3 in file "base/1/2": sharing violation', false],
  ["FATAL:  incorrect checksum in control file", true],
  ["Dock's database is damaged: PG_VERSION is missing in /x/data", true],
  ["Dock's database folder cannot be read (EPERM): /x/data", false],
  ["FATAL:  database files are incompatible with server\nDETAIL:  The data directory was initialized by PostgreSQL version 17, which is not compatible with this version 18.", false],
  ["FATAL:  database files are incompatible with server\nDETAIL:  The database cluster was initialized with PG_CONTROL_VERSION 1300, but the server was compiled with PG_CONTROL_VERSION 1700.", false],
  ["PANIC:  something new", false],
];

test.each(CASES)("%s", (message, isDamaged) => expect(isDamagedDatabase(message)).toBe(isDamaged));
