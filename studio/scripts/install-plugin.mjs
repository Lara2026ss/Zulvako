#!/usr/bin/env node
import path from "node:path";
import { fileURLToPath } from "node:url";
import { installStudioPlugin } from "../src/installer/client-installer.mjs";

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const result = installStudioPlugin(ROOT_DIR);
console.log(JSON.stringify(result, null, 2));
if (!result.ok) process.exit(1);
