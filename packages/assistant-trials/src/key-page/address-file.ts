import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/** Where the runner finds the key page's server. The token opens that server alone; it is no credential of a vendor's. */
export interface ServerAddress {
  readonly address: string;
  readonly token: string;
}

const fileIn = (resultsDir: string): string => join(resultsDir, "key-page.json");

/** The address a server left in `resultsDir`; `undefined` when none did. It may be of a server that was killed. */
export function readAddress(resultsDir: string): ServerAddress | undefined {
  const file = fileIn(resultsDir);
  return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as ServerAddress) : undefined;
}

/** Leave `address` in `resultsDir`, for the owner of the files alone to read. Throws when one stands there. */
export function writeAddress(resultsDir: string, address: ServerAddress): void {
  const file = fileIn(resultsDir);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(address)}\n`, { flag: "wx", mode: 0o600 });
}

/** Take the address in `resultsDir` away. */
export function removeAddress(resultsDir: string): void {
  rmSync(fileIn(resultsDir), { force: true });
}
