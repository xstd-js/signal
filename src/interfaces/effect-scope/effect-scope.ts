import type { UndoFunction } from '@xstd/undo-function';

/**
 * Describes an effect-scope:
 *
 * A function creating a context where effects are scoped.
 *
 * Returns a function used as _cleanup_ when the effect-scope is stopped.
 *
 * Stopping from within the execution of an effect it transitively owns (through child effects or solely-observed computeds) throws: stop from outside instead. A rejected stop leaves everything intact and can be retried.
 */
export interface EffectScope {
  (fn: RunEffectScope): UndoFunction;
}

/**
 * The _context_ function of an effect-scope where effects are scoped.
 */
export interface RunEffectScope {
  (): undefined | void;
}
