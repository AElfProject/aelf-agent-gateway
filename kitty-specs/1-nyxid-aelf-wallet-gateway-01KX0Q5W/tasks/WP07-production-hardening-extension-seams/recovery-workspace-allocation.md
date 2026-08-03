**Issue**: WP07 entered `blocked` because Spec Kitty could not auto-merge approved dependency lane-b into lane-g during workspace allocation.

**Resolution**: The WP07 lane-g workspace was manually fast-forwarded to `feat/1-nyxid-aelf-wallet-gateway`, then the approved WP06 lane-f baseline was merged. This brought in the full dependency chain from WP01 through WP06 and left the lane-g worktree clean.

**Verification**: In lane-g, `feat/1-nyxid-aelf-wallet-gateway` is an ancestor of `HEAD`, and there is no `kitty-specs/` diff between target and lane-g. Full project validation will run again after the WP07 implementation changes.
