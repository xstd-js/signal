# @xstd/signal

## 1.2.2 (2026-12-20)

### Patch Changes

- Fixed memory retention in unobserved signals: `signal.set()` now commits the new value immediately when the signal has no subscribers, instead of retaining the previous value until the next read. ([#3](https://github.com/xstd-js/signal/pull/3))

## 1.2.1 (2026-12-20)

### Patch Changes

- Fixed package resolution for consumers by declaring `alien-signals` as a runtime dependency: it was mistakenly listed under `devDependencies` while being imported at runtime. ([#2](https://github.com/xstd-js/signal/pull/2))

## 1.2.0 (2026-12-15)

### Minor Changes

- Add `onBecomeObserved`, `onBecomeUnobserved`, `isObserved` and `watched`: invoke callbacks when a signal (or computed) becomes observed/unobserved by a live effect, directly or through a chain of computeds. ([#1](https://github.com/xstd-js/signal/pull/1))
  
  Behavior change: computeds without observers are no longer tracked nor cached — they re-evaluate on every read outside of a reactive context, and a getter that throws no longer leaves the computed in a stale state.
