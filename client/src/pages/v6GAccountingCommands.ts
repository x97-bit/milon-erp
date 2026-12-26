type Mutation = {
  mutate: (...args: any[]) => void;
  mutateAsync: (...args: any[]) => Promise<any>;
};

/** Check current grants at submission, not just when a dialog was rendered.
 * This boundary owns authorization only: validation, confirmation, pending state,
 * request identities and query invalidation remain with existing mutation/form owners.
 */
export function ownAccountingMutation<M extends Mutation>(
  mutation: M,
  allowed: () => boolean,
  denied: () => Error,
  reportDenied: (error: Error) => void,
): M {
  return {
    ...mutation,
    mutate: (...args: Parameters<M["mutate"]>) => {
      if (!allowed()) { reportDenied(denied()); return; }
      mutation.mutate(...args);
    },
    mutateAsync: (...args: Parameters<M["mutateAsync"]>) => {
      if (!allowed()) return Promise.reject(denied());
      return mutation.mutateAsync(...args);
    },
  };
}
