#!/usr/bin/env node
import { runCli } from "../src/cli/init-cli.mjs";

runCli(process.argv.slice(2))
  .then((res) => {
    if (!res?.ok) process.exit(1);
  })
  .catch((err) => {
    console.error(`[zalvryx-plus] Fatal: ${err?.message || err}`);
    process.exit(1);
  });
