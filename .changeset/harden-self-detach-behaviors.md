---
'@xstd/signal': patch
_:
  pr: 4
---

Hardens self-detach behaviors: `watched` now runs its pending cleanup exactly once and no longer re-arms when detached from within `onWatched` or from its cleanup (and the cleanup returned by a synchronously self-detaching `onWatched` runs immediately). Stopping an effect from within its own function or from within the execution of an effect it transitively owns — directly, through child effects, or through computeds whose subscribers are all disposed by the same stop — now throws before any ownership mutation, leaving everything intact and retryable from outside. Stopping an effect scope from within the execution of an effect it transitively owns is rejected the same way. Stopping from within the returned cleanup is still supported and aborts the pending re-run.
