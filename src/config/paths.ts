import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
export const localDataDirectory = resolve(
  process.env.GATECARRY_DATA_DIRECTORY ?? join(projectRoot, ".data"),
);
