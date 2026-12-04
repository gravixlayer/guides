#!/usr/bin/env tsx
/** Executable entrypoint — the thinnest possible shim over the tested library. */
import { main } from "./main.js";

main()
  .then((code) => process.exit(code))
  .catch((e: unknown) => {
    console.error(`error: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  });
