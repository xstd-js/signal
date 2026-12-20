---
'@xstd/signal': patch
---

Fixed memory retention in unobserved signals: `signal.set()` now commits the new value immediately when the signal has no subscribers, instead of retaining the previous value until the next read.
