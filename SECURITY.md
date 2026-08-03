# Security Policy

## Reporting A Vulnerability

Do not open a public issue for a suspected vulnerability, leaked credential, wallet material, or transaction-signing bypass.

Use the repository host's private security-advisory channel. Include the affected revision, impact, reproduction steps, and an operator-safe Trace ID when available. Do not include private keys, mnemonics, wallet passwords, keystores, raw signed transactions, bearer tokens, JWTs, verification codes, guardian proofs, or production database contents.

If a private advisory channel is not yet configured, contact the repository owner through a private channel and wait for a secure intake location before sending sensitive evidence.

## Supported Version

Security fixes currently target the latest `0.2.x` revision. Earlier prototype revisions are not supported for production use.

## Incident Boundary

For suspected duplicate dispatch, unknown transaction state, identity-validation failure, or secret exposure, disable writes with `GATEWAY_WRITE_MODE=disabled` before collecting evidence. Preserve the database, worker journal, audit events, and Trace IDs; do not retry with a new prepare intent or delete wallet state.
