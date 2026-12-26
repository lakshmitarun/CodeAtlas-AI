import "server-only";
import { parseWebConfig } from "./config";

export function getWebConfig() {
  return parseWebConfig(process.env);
}
