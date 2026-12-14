import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ProjectContentManifest, PublishVersionBump } from "@wendoo/app-host";
import {
  bumpVersion,
  parseProjectContentManifest,
  serializeProjectContentManifest,
  WENDOO_JSON_PATH,
} from "@wendoo/app-host";

const VERSION_USAGE = `usage: wendoo version <patch|minor|major> [--dir <path>]

Increments the version of the Wendoo project in --dir (default: the current
directory) by the named component and writes it back to the project's
wendoo.json. Run this before packaging a target so the built bundle is baked
at the new version; the target is then published verbatim, without a bump.

  --dir <path>     project directory (default: current directory)
`;

/** Stable identifiers for version command failures. */
export const VersionCommandErrorCode = {
  MANIFEST_MISSING: "VERSION_MANIFEST_MISSING",
  MANIFEST_INVALID: "VERSION_MANIFEST_INVALID",
} as const;

/** Union of all {@link VersionCommandErrorCode} values. */
export type VersionCommandErrorCode = (typeof VersionCommandErrorCode)[keyof typeof VersionCommandErrorCode];

const VERSION_BUMPS: readonly PublishVersionBump[] = ["patch", "minor", "major"];

interface VersionArguments {
  /** Version component to increment. */
  bump: PublishVersionBump;
  dir: string;
}

function isVersionBump(value: string): value is PublishVersionBump {
  return (VERSION_BUMPS as readonly string[]).includes(value);
}

function parseVersionArguments(args: readonly string[]): VersionArguments | string {
  let bump: PublishVersionBump | undefined;
  let dir = process.cwd();

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--dir") {
      const value = args[i + 1];
      if (value === undefined) {
        return `${arg} requires a value`;
      }
      i++;
      dir = path.resolve(value);
    } else if (isVersionBump(arg)) {
      if (bump !== undefined) {
        return `unexpected argument "${arg}"`;
      }
      bump = arg;
    } else {
      return `unexpected argument "${arg}"`;
    }
  }

  if (bump === undefined) {
    return "a version component (patch, minor, or major) is required";
  }
  return { bump, dir };
}

function isFileNotFound(error: unknown): boolean {
  return error instanceof Error && "code" in error && (error as NodeJS.ErrnoException).code === "ENOENT";
}

/** A project's parsed `wendoo.json`, as {@link readVersionedManifest} reads it. */
export interface VersionedManifest {
  /** Absolute path of the project's `wendoo.json`. */
  readonly path: string;
  /** The manifest as parsed. */
  readonly manifest: ProjectContentManifest;
}

/** A read {@link VersionedManifest}, or the failure's stable code and one-line detail. */
export type VersionedManifestRead =
  | { readonly ok: true; readonly read: VersionedManifest }
  | { readonly ok: false; readonly code: VersionCommandErrorCode; readonly detail: string };

/**
 * Read and parse the `wendoo.json` of the project in `dir`. Returns
 * {@link VersionCommandErrorCode.MANIFEST_MISSING} when the file does not
 * exist and {@link VersionCommandErrorCode.MANIFEST_INVALID} when it is not a
 * valid content manifest; rethrows any other read error.
 */
export async function readVersionedManifest(dir: string): Promise<VersionedManifestRead> {
  const manifestPath = path.join(dir, WENDOO_JSON_PATH);
  let manifestText: string;
  try {
    manifestText = await readFile(manifestPath, "utf8");
  } catch (error) {
    if (isFileNotFound(error)) {
      return { ok: false, code: VersionCommandErrorCode.MANIFEST_MISSING, detail: `${manifestPath} does not exist.` };
    }
    throw error;
  }

  const parseResult = parseProjectContentManifest(manifestText);
  if (!parseResult.ok) {
    const details = parseResult.errors.map((error) => `${error.code} at ${error.path}: ${error.message}`).join(" ");
    return {
      ok: false,
      code: VersionCommandErrorCode.MANIFEST_INVALID,
      detail: `${manifestPath} is not a valid content manifest. ${details}`,
    };
  }
  return { ok: true, read: { path: manifestPath, manifest: parseResult.manifest } };
}

/**
 * Write `version` into the manifest `read` came from, leaving every other
 * field as parsed, and print the new version.
 */
export async function writeManifestVersion(read: VersionedManifest, version: string): Promise<void> {
  await writeFile(read.path, serializeProjectContentManifest({ ...read.manifest, version }));
  process.stdout.write(`version ${version}\n`);
}

/**
 * Run `wendoo version` with the arguments following the subcommand name:
 * read the project's `wendoo.json`, increment its version by the named
 * component through the shared bump engine, and write it back. Returns the
 * process exit code.
 */
export async function runVersionCommand(args: readonly string[]): Promise<number> {
  const parsed = parseVersionArguments(args);
  if (typeof parsed === "string") {
    process.stderr.write(`wendoo version: ${parsed}\n${VERSION_USAGE}`);
    return 1;
  }

  const manifest = await readVersionedManifest(parsed.dir);
  if (!manifest.ok) {
    process.stderr.write(`wendoo version: ${manifest.code}: ${manifest.detail}\n`);
    return 1;
  }
  await writeManifestVersion(manifest.read, bumpVersion(manifest.read.manifest.version, parsed.bump));
  return 0;
}
