// Ask the npm registry whether it has a package or a version of one.

const { execFile } = require("node:child_process");

/**
 * Whether the registry has what was asked about, from the result of
 * `npm view <spec> version --json`. Throws when the lookup failed for any
 * reason other than the registry answering that it does not have it.
 *
 * @param {{ status: number | string | null, stdout: string }} result
 */
function readLookup(result) {
  if (result.status === 0) return true;
  let error;
  try {
    error = JSON.parse(result.stdout).error;
  } catch {
    // Output that is not JSON carries no error code.
  }
  if (error?.code === "E404") return false;
  throw new Error(`the registry lookup failed: ${error?.summary ?? "npm view gave no reason"}`);
}

/**
 * Look `spec` up on the registry. Rejects when the registry cannot be asked.
 *
 * @param {string} spec - A package name, or `<name>@<version>`
 * @returns {Promise<boolean>} Whether the registry has it
 */
function isPublished(spec) {
  return new Promise((resolve, reject) => {
    execFile("npm", ["view", spec, "version", "--json"], { encoding: "utf8" }, (error, stdout) => {
      try {
        resolve(readLookup({ status: error ? error.code : 0, stdout }));
      } catch (failure) {
        reject(failure);
      }
    });
  });
}

module.exports = { isPublished, readLookup };
