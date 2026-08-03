# Open-Source Readiness Review - 2026-08-03

## Verdict

`READY_FOR_PUBLICATION`: the sanitized tree starts at the parentless `codex/public-0.2.0` root and the publication candidate is `codex/aelf-agent-gateway-rename` under the MIT license. The existing private Git history must not be published; only this reviewed clean-root history may be sent to a public remote.

## Findings

### Resolved By Isolation - Existing Git History Contains Personal Author Metadata

The current refs contain 225 commits authored with a personal name, machine-local email address, and workstation hostname. Historical commits also contain local home-directory paths. Sanitizing only the current files does not remove those values from Git objects.

Resolution: publish the reviewed history rooted at the fresh public snapshot. Do not push all local branches, backup refs, tags, or old mission branches to the public remote.

### Resolved - Project License Selected

The repository owner selected MIT. The sanitized tree includes the standard MIT `LICENSE` text with the non-personal copyright holder `aelf Agent Gateway contributors`, and `package.json` declares `MIT`.

Resolution: complete.

### P2 - Tracked governance evidence contained local paths

The working tree contained machine-specific home paths and a local operator identifier across generated Spec Kitty artifacts, completion evidence, and the original-plan checker. These values have been replaced with generic placeholders. The completion audit now reads the private source plan only when `NYXID_AELF_SOURCE_PLAN_PATH` is explicitly configured.

### P2 - Public release evidence contained linkable chain fingerprints

Truncated transaction identifiers, block numbers, exact amounts, and fee details were removed from the public release evidence. Full live evidence remains private with the operator.

### P2 - Runtime-state ignore rules were incomplete

The repository now ignores local `.env` files, database files, wallet/keystore/journal directories, sockets, logs, certificates, coverage, local worktrees, and NyxID/Gateway runtime state. `.env.example` remains tracked.

## Secret Review

- Gitleaks 8.30.1 scanned 1,249 commits with a narrowly scoped false-positive allowlist: no leaks found.
- A clean 5.29 MB public-tree copy excluding `.git`, worktrees, dependencies, build output, and coverage: no leaks found.
- No tracked or historical PEM private key, JWT-shaped value, real NyxID node/registration token, wallet keystore, SQLite database, log file, or non-example `.env` file was found.
- Known wallet addresses, node/service IDs, private LAN address, and full transaction IDs used during the local pilot were not found in the repository.
- Current tracked content contains no operator username, workstation hostname, or operator home path.
- Gitleaks false-positive allowances are constrained by rule, path, and exact fake fixture pattern. They do not suppress a whole file or commit.

## Dependency And License Review

Direct runtime providers use MIT licenses; other direct runtime dependencies are MIT, Apache-2.0, or BSD-3-Clause. The transitive graph has no unknown-license bucket in `pnpm licenses list`.

`pnpm audit:dependencies` passes with two time-bounded exceptions expiring on 2026-09-30:

- low-severity transitive `elliptic@6.6.1`
- moderate `@hono/node-server@1.19.14`, limited to a Windows static-file path not used by the pilot runtime

These exceptions must be re-evaluated before expiry and do not authorize high/critical findings.

## Public Release Gate

Completed locally:

1. Added the MIT license and matching package metadata.
2. Created the parentless `codex/public-0.2.0` root, then added the reviewed `aelf-agent-gateway` rename and bilingual README commits with non-personal project commit metadata.
3. Gitleaks reported zero findings for the clean public history and exact exported tree.
4. PII checks reported zero known operator identifiers in the exact exported tree.
5. Build, full tests, security tests, completion audit, and generated API documentation checks passed.

Required when the public remote is created:

1. Push only `codex/aelf-agent-gateway-rename` as the initial public branch. Do not push `--all`, backup refs, stale worktree refs, or internal branches.
2. Enable GitHub secret scanning, private vulnerability reporting, branch protection, required CI, and Dependabot/Renovate policy.
3. Re-check the public remote after push by cloning it into a new directory and repeating PII, secret, license, and release-gate scans.

The current runtime remains release-blocked for the separate production pilot gates documented in `docs/v0.2.0-release-evidence.md`; open-source readiness does not imply production-funds readiness.
