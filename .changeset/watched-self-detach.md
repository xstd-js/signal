---
'@xstd/signal': patch
_:
  pr: 4
---

Makes `watched` resilient to being detached from within its own callbacks: the pending cleanup now runs exactly once (even if it invokes the returned undo function), and a detached watcher no longer re-arms when `onWatched` or its cleanup triggered the detach. The cleanup returned by an `onWatched` invocation which detached the watcher synchronously runs immediately.
