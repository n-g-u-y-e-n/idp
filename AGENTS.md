# AGENTS.md

## Package Manager: Yarn 4

This repository has been migrated from Yarn 1.22 to **Yarn 4.19.0**.

- **Pinned release:** `packageManager` in `package.json` is `yarn@4.19.0`, and `.yarnrc.yml` pins `yarnPath: .yarn/releases/yarn-4.19.0.cjs` with `nodeLinker: node-modules`.
- **Do not revert to Yarn 1:**
  - Keep `.yarn/releases/yarn-4.19.0.cjs` and `.yarnrc.yml` intact.
  - Do not create a legacy `.yarnrc` file or regenerate `yarn.lock` with Yarn 1 (`yarn lockfile v1`).
- **Use Yarn 4 CLI flags:**
  - Immutable install: `yarn install --immutable` (not `--frozen-lockfile`).
  - Production workspace install: `yarn workspaces focus --all --production` (workspace-tools is built into Yarn 4).
- **Workspace lockfile sync:** Yarn 4 records all workspace entries (`packages/*`, `plugins/*`, `modules/*`, `libraries/*`) in `yarn.lock`. Whenever you add, remove, or change dependencies of any workspace package, run `yarn install` so `yarn.lock` stays consistent with `yarn install --immutable`.
- **Formatting:** Keep `.yarn` ignored in `.prettierignore` so Prettier does not process `.yarn/releases/yarn-4.19.0.cjs`.
- **Node version:** `^24.15.0 || ^26.13.0` (see `engines.node` in `package.json`).
