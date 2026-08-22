import {
  createContext,
  type PropsWithChildren,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';

import {sessionStorage, type SessionTokens} from './session-storage';

type SessionStorage = {
  clear(): Promise<void>;
  restore(): Promise<SessionTokens | null>;
  save(tokens: SessionTokens): Promise<void>;
  saveIfCurrent(tokens: SessionTokens, isCurrent: () => boolean): Promise<boolean>;
  subscribe(listener: (tokens: SessionTokens | null) => void): () => void;
};

type SessionContextValue = {
  isBootstrapping: boolean;
  session: SessionTokens | null;
  clearSession(): Promise<void>;
  setSession(tokens: SessionTokens, isCurrent?: () => boolean): Promise<boolean>;
};

const SessionContext = createContext<SessionContextValue | null>(null);

type SessionProviderProps = PropsWithChildren<{
  storage?: SessionStorage;
}>;

export function SessionProvider({children, storage = sessionStorage}: SessionProviderProps) {
  const [session, setSessionState] = useState<SessionTokens | null>(null);
  const [isBootstrapping, setIsBootstrapping] = useState(true);

  useEffect(() => {
    let isMounted = true;
    const unsubscribe = storage.subscribe(tokens => {
      if (isMounted) {
        setSessionState(tokens);
      }
    });

    void storage
      .restore()
      .then(restoredSession => {
        if (isMounted) {
          setSessionState(restoredSession);
        }
      })
      .catch(() => {
        if (isMounted) {
          setSessionState(null);
        }
      })
      .finally(() => {
        if (isMounted) {
          setIsBootstrapping(false);
        }
      });

    return () => {
      isMounted = false;
      unsubscribe();
    };
  }, [storage]);

  const setSession = useCallback(
    async (tokens: SessionTokens, isCurrent = () => true) => {
      const saved = await storage.saveIfCurrent(tokens, isCurrent);
      if (saved) setSessionState(tokens);
      return saved;
    },
    [storage],
  );

  const clearSession = useCallback(async () => {
    await storage.clear();
    setSessionState(null);
  }, [storage]);

  const value = useMemo(
    () => ({clearSession, isBootstrapping, session, setSession}),
    [clearSession, isBootstrapping, session, setSession],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionContextValue {
  const context = useContext(SessionContext);

  if (context === null) {
    throw new Error('useSession must be used within a SessionProvider');
  }

  return context;
}
