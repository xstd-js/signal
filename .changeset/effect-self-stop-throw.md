---
'@xstd/signal': patch
_:
  pr: 4
---

Stopping an effect from within its own function now throws instead of silently leaving a partially-detached effect which remains subscribed to the signals read after the stop and never runs again. Stopping from within the returned cleanup is still supported and aborts the pending re-run.
