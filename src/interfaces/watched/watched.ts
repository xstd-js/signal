import type { UndoFunction } from '@xstd/undo-function';
import type { Signal } from '../signal/signal.ts';
import type { OnWatched } from './on-watched.ts';

/**
 * Watches a signal: invokes `onWatched` when the signal becomes _observed_ (transitively watched by a live effect, directly or through a chain of computeds) and invokes the returned _cleanup_ when it stops being watched.
 *
 * If the signal is already observed at call time, `onWatched` runs synchronously.
 *
 * Automatically re-arms across observe/unobserve cycles, including when `onWatched` returns no cleanup.
 *
 * The returned function detaches the watcher and runs the pending cleanup, if any.
 *
 * Calling the returned function from within `onWatched` or from the returned _cleanup_ is supported: the _cleanup_ runs exactly once and the watcher is detached without re-arming.
 */
export interface Watched {
  (signal: Signal<unknown>, onWatched: OnWatched): UndoFunction;
}
