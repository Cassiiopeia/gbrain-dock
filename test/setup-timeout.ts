// Windows file operations are slower than the 5 s default; keeps CI from failing on time, not on logic (#180)
import { setDefaultTimeout } from "bun:test";

setDefaultTimeout(30_000);
