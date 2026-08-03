**Issue 1**: `docs/security-review.md` still lists `3.Credential Node live integration and NyxID catalog verification` under "Follow-Up Security Work" even though this WP updates the same review to say mission 3 is contract-ready and manual-live-verifiable. Please update that follow-up list so mission 3 is no longer presented as unresolved future work. Keep hosted live evidence as pending/operator-gated, but move only genuinely future work into the follow-up section.

Validation after the fix:

```bash
pnpm secret:scan
pnpm test:security
pnpm test:contract
pnpm lint
```
