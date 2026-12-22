---
'@xstd/signal': patch
_:
  pr: 4
---

Hardens self-detach behaviors: `watched` now runs its pending cleanup exactly once and no longer re-arms when detached from within `onWatched` or from its cleanup (and the cleanup returned by a synchronously self-detaching `onWatched` runs immediately). Stopping an effect from within its own function or from within the execution of one of its child effects — or stopping an effect scope from within the execution of one of its child effects — now throws before any ownership mutation, leaving everything intact and retryable from outside. Stopping from within the returned cleanup is still supported and aborts the pending re-run.
