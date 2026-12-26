import { trpc } from "@/lib/trpc";
import { businessDate } from "@shared/businessDate";

/** Keeps balance and blind-operator reads separate, including refresh/error recovery. */
export function useCashRegisterData({
  canViewBalances,
  canManageCash,
  operatorOnly,
}: {
  canViewBalances: boolean;
  canManageCash: boolean;
  operatorOnly: boolean;
}) {
  const fullSessionQuery = trpc.cashRegister.activeSession.useQuery(undefined, {
    enabled: canViewBalances,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  });
  const tillStatusQuery = trpc.cashRegister.tillStatus.useQuery(undefined, {
    enabled: operatorOnly,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  });
  const sessionQuery = canViewBalances ? fullSessionQuery : tillStatusQuery;
  const {
    isLoading: sessionLoading,
    isFetching: sessionRefreshing,
    isError: sessionError,
  } = sessionQuery;
  const retrySession = () => sessionQuery.refetch();
  const session = canViewBalances ? fullSessionQuery.data : undefined;
  const operatorSession = operatorOnly
    ? (tillStatusQuery.data?.session ?? null)
    : null;
  const currentSession = canViewBalances ? (session ?? null) : operatorSession;
  const {
    data: transactions,
    isLoading: transactionsLoading,
    isFetching: transactionsRefreshing,
    isError: transactionsError,
    refetch: retryTransactions,
  } = trpc.cashRegister.transactions.useQuery(undefined, {
    enabled: canViewBalances && !!session && !sessionError,
  });
  const {
    data: history,
    isLoading: historyLoading,
    isFetching: historyRefreshing,
    isError: historyError,
    refetch: retryHistory,
  } = trpc.cashRegister.history.useQuery(undefined, {
    enabled: canViewBalances,
  });
  const closedHistory = history?.filter(entry => entry.status === "closed");
  const lastClosed = closedHistory?.[0] ?? null;
  const operatorLastClose = tillStatusQuery.data?.lastClose ?? null;
  const lastClose = canViewBalances
    ? lastClosed && lastClosed.closingBalanceIQD != null
      ? {
          iqd: Number(lastClosed.closingBalanceIQD) || 0,
          usd: Number(lastClosed.closingBalanceUSD) || 0,
        }
      : null
    : operatorLastClose
      ? { iqd: operatorLastClose.iqd, usd: operatorLastClose.usd }
      : null;

  const today = businessDate();
  const isStale = Boolean(
    currentSession && currentSession.sessionDate !== today
  );
  const canPostCash =
    canManageCash &&
    Boolean(currentSession) &&
    !isStale &&
    !sessionRefreshing &&
    !sessionError;
  return {
    fullSessionQuery,
    tillStatusQuery,
    sessionQuery,
    sessionLoading,
    sessionRefreshing,
    sessionError,
    retrySession,
    session,
    operatorSession,
    currentSession,
    transactions,
    transactionsLoading,
    transactionsRefreshing,
    transactionsError,
    retryTransactions,
    history,
    historyLoading,
    historyRefreshing,
    historyError,
    retryHistory,
    closedHistory,
    lastClosed,
    operatorLastClose,
    lastClose,
    today,
    isStale,
    canPostCash,
  };
}
