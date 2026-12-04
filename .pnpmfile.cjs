// noinspection JSUnresolvedReference

/**
 * pnpm hook to resolve @wireio packages from the local wire-libraries-ts monorepo.
 *
 * Usage:
 *   1. Build any supported sibling package outputs you want to use locally.
 *   2. Run `pnpm install --lockfile=false` to consume available local packages.
 *   3. Remove those outputs to resolve packages from the registry again.
 *
 * Docs: https://pnpm.io/pnpmfile
 */

const Path = require("path")
const Fs = require("node:fs")

/**
 * Checks whether a path exists and is a directory, without throwing.
 *
 * @param {string} dirPath
 * @returns {boolean}
 */
function isDirectory(dirPath) {
  try {
    return Fs.lstatSync(dirPath).isDirectory()
  } catch {
    return false
  }
}

/** Map of locally available packages keyed by package name. */
const localOverrides = {}

// AS THE PROTOBUF LIBS HAVE BEEN RELOCATED TO SYSIO
// WE CAN NOW USE THE MODELS WITHOUT ISSUE.
// CIRCULAR DEP REMOVED

/**
 * Sibling repo roots. They default to the platform layout — `../wire-sysio`,
 * `../wire-ethereum` and `../wire-solana` beside this repo — and a feature
 * worktree whose siblings are ALSO worktrees points them at those with
 * `WIRE_SYSIO_PATH`, `WIRE_ETHEREUM_PATH` and `WIRE_SOLANA_PATH`, so its
 * `@wireio/*` links resolve to the sibling branches it is developed against.
 * The `Linked …` lines `pnpm install` prints are the record of what resolved.
 *
 * @param {string} repo sibling repo directory name, e.g. `wire-sysio`
 * @param {string} variable environment variable that overrides it
 * @returns {string}
 */
function siblingRepoPath(repo, variable) {
  return Path.resolve(process.env[variable] || Path.resolve(__dirname, "..", repo))
}

const wireSysioPath = siblingRepoPath("wire-sysio", "WIRE_SYSIO_PATH")

const wirePkgPaths = [
  ...["typescript", "solidity"].map(target => [
    `@wireio/opp-${target}-models`,
    Path.join(wireSysioPath, "build", "opp", target)
  ]),
  ...["ethereum", "solana"].map(target => [
    `@wireio/outpost-${target}-artifacts`,
    Path.join(
      siblingRepoPath(`wire-${target}`, `WIRE_${target.toUpperCase()}_PATH`),
      "build",
      "sdk-artifacts"
    )
  ])
]

wirePkgPaths
  .filter(([, path]) => isDirectory(path))
  .forEach(([pkgName, path]) => {
    localOverrides[pkgName] = path
  })

/**
 * `readPackage` hook, which links locally available packages.
 *
 * @param pkg
 * @param context
 * @returns {*}
 */
function readPackage(pkg, context) {
  for (const [name, localPath] of Object.entries(localOverrides)) {
    if (pkg.dependencies && pkg.dependencies[name]) {
      pkg.dependencies[name] = `link:${localPath}`
      context.log(`Linked ${name} -> ${localPath}`)
    }
    if (pkg.devDependencies && pkg.devDependencies[name]) {
      pkg.devDependencies[name] = `link:${localPath}`
      context.log(`Linked ${name} -> ${localPath}`)
    }
  }
  return pkg
}

module.exports = {
  hooks: {
    readPackage
  }
}
