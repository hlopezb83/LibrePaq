import { useMemo } from 'react';
import {
  useMutation,
  type QueryClient,
  type UseMutationOptions,
  type UseMutationResult
} from '@tanstack/react-query';
import { useSubmitLock, type SubmitLock } from './useSubmitLock';

export type LockedMutationResult<
  TData = unknown,
  TError = Error,
  TVariables = void,
  TContext = unknown
> = UseMutationResult<TData, TError, TVariables, TContext> & {
  lock: SubmitLock;
};

/**
 * Envuelve un `UseMutationResult` existente con un `SubmitLock` síncrono para evitar
 * ejecuciones concurrentes por doble clic o tecla Enter repetida antes de que React
 * actualice `isPending`. Libera el candado en `onSettled` / `finally`.
 */
export function wrapMutationWithLock<
  TData = unknown,
  TError = Error,
  TVariables = void,
  TContext = unknown
>(
  mutation: UseMutationResult<TData, TError, TVariables, TContext>,
  lock: SubmitLock
): UseMutationResult<TData, TError, TVariables, TContext> {
  const mutate: UseMutationResult<TData, TError, TVariables, TContext>['mutate'] = (
    ...[variables, options]: Parameters<
      UseMutationResult<TData, TError, TVariables, TContext>['mutate']
    >
  ) => {
    if (!lock.tryAcquire()) return;
    let handedOff = false;
    try {
      mutation.mutate(variables as TVariables, {
        ...options,
        onSettled: (...settledArgs) => {
          lock.release();
          options?.onSettled?.(...settledArgs);
        }
      });
      handedOff = true;
    } finally {
      if (!handedOff) {
        lock.release();
      }
    }
  };

  const mutateAsync: UseMutationResult<TData, TError, TVariables, TContext>['mutateAsync'] = async (
    ...[variables, options]: Parameters<
      UseMutationResult<TData, TError, TVariables, TContext>['mutateAsync']
    >
  ) => {
    if (!lock.tryAcquire()) {
      return undefined as TData;
    }
    try {
      return await mutation.mutateAsync(variables as TVariables, options);
    } finally {
      lock.release();
    }
  };

  return {
    ...mutation,
    mutate,
    mutateAsync
  };
}

/**
 * Combina `useMutation` de TanStack Query con `useSubmitLock` síncrono,
 * preservando `mutate`, `mutateAsync`, `isPending` y todas las propiedades del resultado.
 */
export function useLockedMutation<
  TData = unknown,
  TError = Error,
  TVariables = void,
  TContext = unknown
>(
  options: UseMutationOptions<TData, TError, TVariables, TContext>,
  queryClient?: QueryClient
): LockedMutationResult<TData, TError, TVariables, TContext> {
  const lock = useSubmitLock();
  const mutation = useMutation(options, queryClient);

  return useMemo(
    () => ({
      ...wrapMutationWithLock(mutation, lock),
      lock
    }),
    [mutation, lock]
  );
}
