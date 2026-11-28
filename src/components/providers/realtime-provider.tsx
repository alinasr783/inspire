"use client";

import { createContext, useContext, useCallback, useState, useEffect, useRef, useMemo, useSyncExternalStore } from "react";
import { usePathname } from "@/i18n/navigation";
import { toast } from "sonner";
import { getUserColor, getUserInitials } from "@/lib/realtime-user-color";
import { usePresence } from "@/hooks/use-presence";
import { useCursorBroadcast, type RemoteCursor } from "@/hooks/use-cursor-broadcast";
import { createRealtimeClient, setSharedEditChannel, type PresenceState, type CellEditPayload, type StyleChangePayload } from "@/lib/supabase/realtime";

type ConnectionState = "connected" | "connecting" | "disconnected";

const CELL_EDIT_CHANNEL = "broadcast:inspire:celledits";
const EDIT_TTL_MS = 30000;
const EMPTY_EDITS: CellEditPayload[] = [];

type CurrentUser = {
  id: string;
  firstName: string;
  secondName: string;
  email: string;
  role: string;
  color: string;
  initials: string;
  avatarUrl: string | null;
};

type RealtimeContextValue = {
  onlineUsers: PresenceState[];
  onlineCount: number;
  connectionState: ConnectionState;
  currentUser: CurrentUser | null;
  cellEditEvents: CellEditPayload[];
  notifyCellEdit: (payload: Omit<CellEditPayload, "userId" | "userName" | "userColor" | "initials" | "ts">) => void;
  styleChangeEvents: StyleChangePayload[];
  refreshCurrentUser: (data: { firstName?: string; secondName?: string; avatarUrl?: string | null }) => void;
};

const RealtimeContext = createContext<RealtimeContextValue>({
  onlineUsers: [],
  onlineCount: 0,
  connectionState: "connecting",
  currentUser: null,
  cellEditEvents: [],
  notifyCellEdit: () => {},
  styleChangeEvents: [],
  refreshCurrentUser: () => {},
});

/**
 * مؤشرات الماوس للمستخدمين الآخرين في سياق منفصل تماماً.
 * كانت سابقاً داخل RealtimeContext فتتحدث ~20 مرة/ثانية لكل مستخدم متصل،
 * مما يعيد رسم كل خلية في كل جدول يستخدم useRealtime() — سبب رئيسي لبطء المنصة.
 */
const CursorsContext = createContext<RemoteCursor[]>([]);

/**
 * مخزن خفيف لأحداث تعديل الخلايا يسمح لكل خلية بالاشتراك في مفتاحها فقط
 * بدلاً من إعادة رسم آلاف الخلايا مع كل حدث.
 */
class CellEditStore {
  private byKey = new Map<string, CellEditPayload[]>();
  private listeners = new Map<string, Set<() => void>>();

  get(key: string): CellEditPayload[] {
    return this.byKey.get(key) ?? EMPTY_EDITS;
  }

  subscribe(key: string, cb: () => void) {
    let set = this.listeners.get(key);
    if (!set) { set = new Set(); this.listeners.set(key, set); }
    set.add(cb);
    return () => {
      set!.delete(cb);
      if (set!.size === 0) this.listeners.delete(key);
    };
  }

  private emit(key: string) {
    this.listeners.get(key)?.forEach((cb) => cb());
  }

  add(e: CellEditPayload) {
    const key = `${e.rowId}:${e.field}`;
    this.byKey.set(key, [...this.get(key).slice(-4), e]);
    this.emit(key);
  }

  remove(e: CellEditPayload) {
    const key = `${e.rowId}:${e.field}`;
    const next = this.get(key).filter((x) => x.ts !== e.ts || x.userId !== e.userId);
    if (next.length === 0) this.byKey.delete(key); else this.byKey.set(key, next);
    this.emit(key);
  }
}

const CellEditStoreContext = createContext<CellEditStore | null>(null);

export function useRealtime() {
  return useContext(RealtimeContext);
}

export function useRemoteCursors() {
  return useContext(CursorsContext);
}

const noopSubscribe = () => () => {};

/** أحداث التعديل لخلية واحدة فقط — لا تعيد الرسم إلا عند تغيّر هذه الخلية */
export function useCellEditEvents(rowId: string, colKey: string): CellEditPayload[] {
  const store = useContext(CellEditStoreContext);
  const key = `${rowId}:${colKey}`;
  const subscribe = useCallback(
    (cb: () => void) => (store ? store.subscribe(key, cb) : noopSubscribe()),
    [store, key]
  );
  const getSnapshot = useCallback(() => (store ? store.get(key) : EMPTY_EDITS), [store, key]);
  return useSyncExternalStore(subscribe, getSnapshot, () => EMPTY_EDITS);
}

export function RealtimeProvider({
  children,
  user,
}: {
  children: React.ReactNode;
  user: {
    id: string;
    firstName?: string;
    secondName?: string;
    email?: string;
    role?: string;
    avatarUrl?: string | null;
  } | null;
}) {
  const [cursors, setCursors] = useState<RemoteCursor[]>([]);
  const [connectionState, setConnectionState] = useState<ConnectionState>("connecting");
  const [cellEditEvents, setCellEditEvents] = useState<CellEditPayload[]>([]);
  const [styleChangeEvents, setStyleChangeEvents] = useState<StyleChangePayload[]>([]);
  const [userData, setUserData] = useState<{
    firstName?: string;
    secondName?: string;
    avatarUrl?: string | null;
  }>({});
  const pathname = usePathname();
  const [editStore] = useState(() => new CellEditStore());
  const editChannelRef = useRef<ReturnType<ReturnType<typeof createRealtimeClient>["channel"]> | null>(null);
  const editChannelReadyRef = useRef(false);
  const pendingSendsRef = useRef<CellEditPayload[]>([]);

  const avatarUrl = userData.avatarUrl !== undefined ? userData.avatarUrl : (user?.avatarUrl ?? null);

  const presenceUser = useMemo(
    () =>
      user
        ? {
            id: user.id,
            firstName: user.firstName,
            secondName: user.secondName,
            email: user.email,
            role: user.role,
            avatarUrl,
            page: pathname,
          }
        : null,
    [user?.id, user?.firstName, user?.secondName, user?.email, user?.role, avatarUrl, pathname] // eslint-disable-line react-hooks/exhaustive-deps
  );

  const { onlineUsers, onlineCount } = usePresence(presenceUser);

  const prevIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    const currentIds = new Set(onlineUsers.map((u) => u.userId));
    const prevIds = prevIdsRef.current;

    for (const u of onlineUsers) {
      if (!prevIds.has(u.userId) && u.userId !== user?.id) {
        const name = `${u.firstName} ${u.secondName}`.trim();
        toast(name || u.email, {
          description: "Joined the workspace",
          icon: (
            <span
              className="flex h-6 w-6 items-center justify-center rounded-full text-[10px] font-bold text-white"
              style={{ backgroundColor: u.color }}
            >
              {u.initials}
            </span>
          ),
          duration: 3000,
        });
      }
    }

    prevIdsRef.current = currentIds;
  }, [onlineUsers, user?.id]);

  useEffect(() => {
    if (!user) { setConnectionState("disconnected"); return; }
    setConnectionState("connecting");
    const timer = setTimeout(() => setConnectionState("connected"), 1500);
    const handleOnline = () => setConnectionState("connected");
    const handleOffline = () => setConnectionState("disconnected");
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const firstName = userData.firstName ?? user?.firstName ?? "";
  const secondName = userData.secondName ?? user?.secondName ?? "";

  // كائن ثابت المرجع — كان يُنشأ من جديد مع كل render فيكسر كل useCallback/memo تعتمد عليه
  const currentUser = useMemo<CurrentUser | null>(() => {
    if (!user) return null;
    return {
      id: user.id,
      firstName,
      secondName,
      email: user.email ?? "",
      role: user.role ?? "user",
      color: getUserColor(user.id),
      initials: getUserInitials(firstName, secondName),
      avatarUrl,
    };
  }, [user?.id, user?.email, user?.role, firstName, secondName, avatarUrl]); // eslint-disable-line react-hooks/exhaustive-deps

  const currentUserRef = useRef(currentUser);
  useEffect(() => { currentUserRef.current = currentUser; }, [currentUser]);

  const refreshCurrentUser = useCallback(
    (data: { firstName?: string; secondName?: string; avatarUrl?: string | null }) => {
      setUserData((prev) => ({ ...prev, ...data }));
    },
    []
  );

  const handleCursors = useCallback((newCursors: RemoteCursor[]) => {
    setCursors(newCursors);
  }, []);

  useCursorBroadcast(currentUser, handleCursors);

  // قناة واحدة دائمة لأحداث تعديل الخلايا — بدلاً من إنشاء قناة جديدة والاشتراك ثم حذفها مع كل تعديل
  useEffect(() => {
    if (!user?.id) return;
    const supabase = createRealtimeClient();
    const ch = supabase.channel(CELL_EDIT_CHANNEL, { config: { broadcast: { self: false } } });
    editChannelRef.current = ch;
    editChannelReadyRef.current = false;
    const timers = new Set<ReturnType<typeof setTimeout>>();
    ch.on("broadcast" as never, { event: "cellEdit" }, (payload: { payload: CellEditPayload }) => {
      const edit = payload.payload;
      editStore.add(edit);
      setCellEditEvents((prev) => [...prev.slice(-20), edit]);
      const timer = setTimeout(() => {
        timers.delete(timer);
        editStore.remove(edit);
        setCellEditEvents((prev) => prev.filter((e) => e.ts !== edit.ts || e.userId !== edit.userId));
      }, EDIT_TTL_MS);
      timers.add(timer);
    });
    ch.on("broadcast" as never, { event: "styleChange" }, (msg: { payload: StyleChangePayload }) => {
      setStyleChangeEvents((prev) => [...prev.slice(-20), msg.payload]);
    });
    ch.subscribe((status) => {
      if (status === "SUBSCRIBED") {
        editChannelReadyRef.current = true;
        setSharedEditChannel(ch);
        const queued = pendingSendsRef.current;
        pendingSendsRef.current = [];
        for (const p of queued) void ch.send({ type: "broadcast", event: "cellEdit", payload: p });
      }
    });
    return () => {
      timers.forEach(clearTimeout);
      editChannelRef.current = null;
      editChannelReadyRef.current = false;
      setSharedEditChannel(null);
      supabase.removeChannel(ch);
    };
  }, [user?.id, editStore]);

  const notifyCellEdit = useCallback(
    (payload: Omit<CellEditPayload, "userId" | "userName" | "userColor" | "initials" | "ts">) => {
      const cu = currentUserRef.current;
      if (!cu) return;
      const fullPayload: CellEditPayload = {
        ...payload,
        userId: cu.id,
        userName: `${cu.firstName} ${cu.secondName}`.trim(),
        userColor: cu.color,
        initials: cu.initials,
        ts: Date.now(),
      };
      const ch = editChannelRef.current;
      if (ch && editChannelReadyRef.current) {
        void ch.send({ type: "broadcast", event: "cellEdit", payload: fullPayload });
      } else {
        pendingSendsRef.current = [...pendingSendsRef.current.slice(-20), fullPayload];
      }
    },
    []
  );

  const value = useMemo<RealtimeContextValue>(
    () => ({
      onlineUsers,
      onlineCount,
      connectionState,
      currentUser,
      cellEditEvents,
      notifyCellEdit,
      styleChangeEvents,
      refreshCurrentUser,
    }),
    [onlineUsers, onlineCount, connectionState, currentUser, cellEditEvents, notifyCellEdit, styleChangeEvents, refreshCurrentUser]
  );

  return (
    <RealtimeContext.Provider value={value}>
      <CellEditStoreContext.Provider value={editStore}>
        <CursorsContext.Provider value={cursors}>
          {children}
        </CursorsContext.Provider>
      </CellEditStoreContext.Provider>
    </RealtimeContext.Provider>
  );
}
