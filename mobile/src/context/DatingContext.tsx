import AsyncStorage from "@react-native-async-storage/async-storage";
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { useAuth } from "./AuthContext";
import { apiConfigured, apiFetch, getAccessToken, refreshAccessToken } from "../services/api";
import {
  mapBackendConversation,
  mapBackendMessage,
  mapBackendProfile,
  type BackendConversation,
  type BackendMessage,
  type BackendProfile,
} from "../services/mappers";
import type {
  Chat,
  ChatMessage,
  DistanceUnit,
  MatchPreferences,
  Profile,
} from "../types";

const STORE_KEY = "@pagalpagal/dating/v1";

/** Remember the matchId returned when a like creates a mutual match. */
const matchIds = new Map<string, string>();

type PersistedState = {
  likedIds: string[];
  skippedIds: string[];
  blockedIds: string[];
  preferences: MatchPreferences;
  distanceUnit: DistanceUnit;
};

type DatingContextValue = {
  ready: boolean;
  apiEnabled: boolean;
  profiles: Profile[];
  likedIds: string[];
  skippedIds: string[];
  blockedIds: string[];
  chats: Chat[];
  preferences: MatchPreferences;
  distanceUnit: DistanceUnit;
  visitorIds: string[];
  incomingLikes: string[];
  incomingLikeProfiles: Profile[];
  deckIds: string[];
  unreadCount: number;
  likedProfiles: Profile[];
  skippedProfiles: Profile[];
  blockedProfiles: Profile[];
  visitorProfiles: Profile[];
  getProfile: (id: string) => Profile | undefined;
  likeProfile: (id: string) => Promise<void>;
  skipProfile: (id: string) => Promise<void>;
  resetSkipped: (id: string) => void;
  resetAllSkipped: () => void;
  blockProfile: (id: string) => Promise<void>;
  unblockProfile: (id: string) => Promise<void>;
  restartDeck: () => Promise<void>;
  ensureChat: (profileId: string) => Promise<string>;
  loadMessages: (matchId: string) => Promise<void>;
  sendMessage: (
    profileId: string,
    text: string,
    attachment?: { type: "image" | "video"; mediaId: string }
  ) => Promise<void>;
  markChatRead: (profileId: string) => Promise<void>;
  unmatch: (profileId: string) => Promise<void>;
  setPreferences: (prefs: MatchPreferences) => Promise<void>;
  setDistanceUnit: (unit: DistanceUnit) => void;
  getChat: (profileId: string) => Chat | undefined;
  refresh: () => Promise<void>;
};

const DatingContext = createContext<DatingContextValue | null>(null);

const defaultPreferences: MatchPreferences = {
  minAge: 18,
  maxAge: 99,
  city: "",
  showPhotosOnly: false,
  showOtherCities: true,
  radiusKm: 100,
};

const defaultState: PersistedState = {
  likedIds: [],
  skippedIds: [],
  blockedIds: [],
  preferences: defaultPreferences,
  distanceUnit: "Kilometers",
};

export function DatingProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<PersistedState>(defaultState);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [chats, setChats] = useState<Chat[]>([]);
  const [visitorIds, setVisitorIds] = useState<string[]>([]);
  const [incomingLikes, setIncomingLikes] = useState<string[]>([]);
  const [ready, setReady] = useState(false);
  const hydrated = useRef(false);
  const chatsRef = useRef<Chat[]>([]);
  const { signedIn } = useAuth();

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const raw = await AsyncStorage.getItem(STORE_KEY);
        if (raw && mounted) {
          const parsed = JSON.parse(raw) as Partial<PersistedState>;
          setState({
            ...defaultState,
            ...parsed,
            preferences: { ...defaultPreferences, ...(parsed.preferences ?? {}) },
          });
        }
      } catch {
        // Ignore a broken cache.
      } finally {
        hydrated.current = true;
        if (mounted) setReady(true);
      }
    })();
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    if (!hydrated.current) return;
    void AsyncStorage.setItem(STORE_KEY, JSON.stringify(state)).catch(() => {});
  }, [state]);

  const refresh = useCallback(async () => {
    if (!apiConfigured) return;
    const token = await getAccessToken();
    if (!token) return;
    try {
      const prefs = state.preferences;
      const query = new URLSearchParams({
        limit: "50",
        minAge: String(prefs.minAge),
        maxAge: String(prefs.maxAge),
        radiusKm: String(prefs.radiusKm),
        showPhotosOnly: String(prefs.showPhotosOnly),
        showOtherCities: String(prefs.showOtherCities),
      });
      if (prefs.city) query.set("city", prefs.city);

      const [discovery, conversations, likes] = await Promise.all([
        apiFetch<{ profiles: BackendProfile[] }>(`/api/discover?${query}`, { token }),
        apiFetch<{ conversations: BackendConversation[] }>("/api/chats", { token }),
        apiFetch<{ likes: { profile: BackendProfile }[] }>("/api/likes", { token }),
      ]);

      const merged = new Map<string, Profile>();
      discovery.profiles.forEach((profile, index) =>
        merged.set(profile.id, mapBackendProfile(profile, index))
      );
      likes.likes.forEach((like) =>
        merged.set(like.profile.id, mapBackendProfile(like.profile))
      );

      const mappedChats = conversations.conversations.map((conversation) => {
        const profile = conversation.profile
          ? mapBackendProfile(conversation.profile)
          : merged.get(conversation.profileId);
        if (profile) merged.set(profile.id, profile);
        return mapBackendConversation(conversation, "", profile);
      });

      for (const id of [...state.likedIds, ...state.blockedIds]) {
        if (merged.has(id)) continue;
        try {
          const result = await apiFetch<{ profile: BackendProfile }>(`/api/users/${id}`, {
            token: token ?? undefined,
          });
          merged.set(id, mapBackendProfile(result.profile));
        } catch {
          // Profile may have been removed; skip it.
        }
      }

      setProfiles([...merged.values()]);
      setChats(mappedChats);
      setVisitorIds(likes.likes.map((like) => like.profile.id));
      setIncomingLikes(likes.likes.map((like) => like.profile.id));
    } catch {
      // Keep the previous state if the API is temporarily unavailable.
    }
  }, [state.likedIds, state.blockedIds, state.preferences]);

  // Load live data once the API is configured, storage is hydrated and the user
  // has signed in. Without signedIn here, the first refresh runs before a token
  // exists and the deck stays empty until the user takes an action.
  useEffect(() => {
    if (apiConfigured && ready && signedIn) void refresh();
  }, [apiConfigured, ready, signedIn, refresh]);

  useEffect(() => {
    // Open the socket only once a session exists, and reconnect if it drops
    // (access tokens expire after an hour and the server closes stale sockets).
    if (!apiConfigured || !signedIn) return;
    let socket: WebSocket | null = null;
    let closed = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = async () => {
      const token = await getAccessToken();
      if (!token || closed) return;
      const url = (process.env.EXPO_PUBLIC_API_BASE_URL ?? "").replace(/^http/, "ws");
      socket = new WebSocket(`${url.replace(/\/+$/, "")}/ws?token=${encodeURIComponent(token)}`);
      socket.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data as string) as {
            type?: string;
            matchId?: string;
            message?: {
              id: string;
              text?: string | null;
              senderId: string;
              mine?: boolean;
              type?: "text" | "image" | "video";
              media?: {
                id: string;
                url: string;
                kind: "image" | "video";
                mimeType?: string;
                expiresAt?: string | null;
              } | null;
              createdAt: string;
            };
          };
          if (data.type === "message:new" && data.message && data.matchId) {
            const message: ChatMessage = mapBackendMessage(data.message, "");
            setChats((current) =>
              current.map((chat) =>
                chat.id === data.matchId && !chat.messages.some((m) => m.id === message.id)
                  ? {
                      ...chat,
                      messages: [...chat.messages, message],
                      unread: message.sender === "them" ? chat.unread + 1 : chat.unread,
                      updatedAt: message.at,
                      newMatch: false,
                    }
                  : chat
              )
            );
          }
          if (data.type === "match:new") void refresh();
          if (data.type === "match:removed" && data.matchId) {
            setChats((current) => current.filter((chat) => chat.id !== data.matchId));
          }
        } catch {
          // Ignore malformed events.
        }
      };
      socket.onclose = () => {
        if (closed) return;
        reconnectTimer = setTimeout(async () => {
          if (closed) return;
          // Refresh first: the socket may have been rejected for an expired token.
          await refreshAccessToken();
          void connect();
        }, 2000);
      };
    };

    void connect();
    return () => {
      closed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      socket?.close();
    };
  }, [refresh, signedIn]);

  const getProfile = useCallback(
    (id: string) => profiles.find((profile) => profile.id === id),
    [profiles]
  );

  const likeProfile = useCallback(
    async (id: string) => {
      if (apiConfigured) {
        try {
          const token = await getAccessToken();
          const result = await apiFetch<{ matched: boolean; matchId?: string | null }>(
            `/api/users/${id}/like`,
            { method: "POST", token: token ?? undefined }
          );
          if (result.matchId) matchIds.set(id, result.matchId);
          if (result.matched) await refresh();
        } catch {
          // Still update locally so the UI stays responsive.
        }
      }
      setState((current) => ({
        ...current,
        likedIds: [id, ...current.likedIds.filter((item) => item !== id)],
        skippedIds: current.skippedIds.filter((item) => item !== id),
      }));
    },
    [refresh]
  );

  const skipProfile = useCallback(async (id: string) => {
    if (apiConfigured) {
      try {
        const token = await getAccessToken();
        await apiFetch(`/api/users/${id}/pass`, { method: "POST", token: token ?? undefined });
      } catch {
        // Ignore.
      }
    }
    setState((current) => ({
      ...current,
      skippedIds: [id, ...current.skippedIds.filter((item) => item !== id)],
      likedIds: current.likedIds.filter((item) => item !== id),
    }));
  }, []);

  const resetSkipped = useCallback((id: string) => {
    setState((current) => ({
      ...current,
      skippedIds: current.skippedIds.filter((item) => item !== id),
    }));
  }, []);

  const resetAllSkipped = useCallback(() => {
    setState((current) => ({ ...current, skippedIds: [] }));
  }, []);

  const blockProfile = useCallback(
    async (id: string) => {
      if (apiConfigured) {
        try {
          const token = await getAccessToken();
          await apiFetch(`/api/users/${id}/block`, { method: "POST", token: token ?? undefined });
        } catch {
          // Ignore.
        }
      }
      setState((current) => ({
        ...current,
        blockedIds: [id, ...current.blockedIds.filter((item) => item !== id)],
        likedIds: current.likedIds.filter((item) => item !== id),
        skippedIds: current.skippedIds.filter((item) => item !== id),
      }));
      setChats((current) => current.filter((chat) => chat.profileId !== id));
    },
    []
  );

  const unblockProfile = useCallback(async (id: string) => {
    if (apiConfigured) {
      try {
        const token = await getAccessToken();
        await apiFetch(`/api/users/${id}/block`, { method: "DELETE", token: token ?? undefined });
      } catch {
        // Ignore.
      }
    }
    setState((current) => ({
      ...current,
      blockedIds: current.blockedIds.filter((item) => item !== id),
    }));
  }, []);

  const restartDeck = useCallback(async () => {
    setState((current) => ({ ...current, skippedIds: [], likedIds: [] }));
    await refresh();
  }, [refresh]);

  const ensureChat = useCallback(async (profileId: string) => {
    const existing = chats.find((chat) => chat.profileId === profileId);
    if (existing) return existing.id;
    const knownMatchId = matchIds.get(profileId);
    if (knownMatchId) {
      setChats((current) => [
        {
          id: knownMatchId,
          profileId,
          unread: 0,
          newMatch: true,
          updatedAt: new Date().toISOString(),
          messages: [],
        },
        ...current,
      ]);
      return knownMatchId;
    }
    if (!apiConfigured) {
      const id = `chat-${profileId}`;
      setChats((current) => [
        {
          id,
          profileId,
          unread: 0,
          newMatch: true,
          updatedAt: new Date().toISOString(),
          messages: [],
        },
        ...current,
      ]);
      return id;
    }
    try {
      const token = await getAccessToken();
      const result = await apiFetch<{ id: string; profile?: BackendProfile }>(
        `/api/chats/with/${profileId}`,
        { token: token ?? undefined }
      );
      const profile = result.profile
        ? mapBackendProfile(result.profile)
        : getProfile(profileId);
      if (profile) setProfiles((current) => [...current.filter((p) => p.id !== profile.id), profile]);
      const chat: Chat = {
        id: result.id,
        profileId,
        messages: [],
        unread: 0,
        newMatch: true,
        updatedAt: new Date().toISOString(),
      };
      setChats((current) =>
        current.some((item) => item.id === chat.id) ? current : [chat, ...current]
      );
      return result.id;
    } catch {
      return "";
    }
  }, [chats, getProfile]);

  const loadMessages = useCallback(async (matchId: string) => {
    if (!apiConfigured) return;
    const token = await getAccessToken();
    if (!token) return;
    try {
      const result = await apiFetch<{ messages: BackendMessage[] }>(
        `/api/chats/${matchId}/messages?limit=100`,
        { token }
      );
      const history = result.messages.map((message) => mapBackendMessage(message, ""));
      setChats((current) =>
        current.map((chat) =>
          chat.id === matchId
            ? {
                ...chat,
                messages: [
                  ...history,
                  ...chat.messages.filter((message) => !history.some((item) => item.id === message.id)),
                ],
              }
            : chat
        )
      );
    } catch {
      // Keep whatever messages came from the realtime stream.
    }
  }, []);

  const sendMessage = useCallback(
    async (
      profileId: string,
      text: string,
      attachment?: { type: "image" | "video"; mediaId: string }
    ) => {
      const value = text.trim();
      if (!value && !attachment) return;
      const chat = chats.find((item) => item.profileId === profileId);
      if (!apiConfigured || !chat) {
        const message: ChatMessage = {
          id: `local-${Date.now()}`,
          text: value,
          sender: "me",
          at: new Date().toISOString(),
          type: attachment?.type ?? "text",
        };
        setChats((current) =>
          current.map((item) =>
            item.profileId === profileId
              ? { ...item, messages: [...item.messages, message], updatedAt: message.at }
              : item
          )
        );
        return;
      }
      try {
        const token = await getAccessToken();
        const result = await apiFetch<{ message: BackendMessage }>(
          `/api/chats/${chat.id}/messages`,
          {
            method: "POST",
            token: token ?? undefined,
            body: attachment
              ? { type: attachment.type, text: value || undefined, mediaId: attachment.mediaId }
              : { type: "text", text: value },
          }
        );
        const message = mapBackendMessage(result.message, "");
        setChats((current) =>
          current.map((item) =>
            item.id === chat.id && !item.messages.some((m) => m.id === message.id)
              ? {
                  ...item,
                  messages: [...item.messages, message],
                  updatedAt: message.at,
                  newMatch: false,
                }
              : item
          )
        );
      } catch {
        // Ignore send failures; the UI stays usable.
      }
    },
    [chats]
  );

  // Keep a ref so markChatRead has a stable identity. Depending on `chats`
  // here made ChatScreen's effect re-run after every setChats, causing an
  // endless /read request loop.
  useEffect(() => {
    chatsRef.current = chats;
  }, [chats]);

  const markChatRead = useCallback(async (profileId: string) => {
    const chat = chatsRef.current.find((item) => item.profileId === profileId);
    if (!chat || chat.unread === 0) return;
    chatsRef.current = chatsRef.current.map((item) =>
      item.profileId === profileId ? { ...item, unread: 0 } : item
    );
    setChats((current) =>
      current.map((item) => (item.profileId === profileId ? { ...item, unread: 0 } : item))
    );
    if (!apiConfigured) return;
    try {
      const token = await getAccessToken();
      await apiFetch(`/api/chats/${chat.id}/read`, { method: "POST", token: token ?? undefined });
    } catch {
      // Ignore.
    }
  }, []);

  const unmatch = useCallback(
    async (profileId: string) => {
      const chat = chats.find((item) => item.profileId === profileId);
      if (apiConfigured && chat) {
        try {
          const token = await getAccessToken();
          await apiFetch(`/api/chats/${chat.id}`, { method: "DELETE", token: token ?? undefined });
        } catch {
          // Ignore.
        }
      }
      setChats((current) => current.filter((item) => item.profileId !== profileId));
    },
    [chats]
  );

  const setPreferences = useCallback(
    async (prefs: MatchPreferences) => {
      setState((current) => ({ ...current, preferences: prefs }));
      if (!apiConfigured) return;
      try {
        const token = await getAccessToken();
        await apiFetch("/api/users/me", {
          method: "PATCH",
          token: token ?? undefined,
          body: {
            minAge: prefs.minAge,
            maxAge: prefs.maxAge,
            city: prefs.city || null,
            showPhotosOnly: prefs.showPhotosOnly,
            showOtherCities: prefs.showOtherCities,
            radiusKm: prefs.radiusKm,
          },
        });
        await refresh();
      } catch {
        // Ignore.
      }
    },
    [refresh]
  );

  const setDistanceUnit = useCallback((unit: DistanceUnit) => {
    setState((current) => ({ ...current, distanceUnit: unit }));
  }, []);

  const unreadCount = useMemo(
    () => chats.reduce((total, chat) => total + chat.unread, 0),
    [chats]
  );

  const deckIds = useMemo(() => {
    const blocked = new Set(state.blockedIds);
    return profiles
      .filter((profile) => !state.likedIds.includes(profile.id))
      .filter((profile) => !state.skippedIds.includes(profile.id))
      .filter((profile) => !blocked.has(profile.id))
      .filter((profile) => profile.gender !== "man")
      .map((profile) => profile.id);
  }, [profiles, state.likedIds, state.skippedIds, state.blockedIds]);

  const byIds = useCallback(
    (ids: string[]) => ids.map(getProfile).filter((p): p is Profile => Boolean(p)),
    [getProfile]
  );

  const getChat = useCallback(
    (profileId: string) => chats.find((chat) => chat.profileId === profileId),
    [chats]
  );

  const value = useMemo<DatingContextValue>(
    () => ({
      ready,
      apiEnabled: apiConfigured,
      profiles,
      likedIds: state.likedIds,
      skippedIds: state.skippedIds,
      blockedIds: state.blockedIds,
      chats,
      preferences: state.preferences,
      distanceUnit: state.distanceUnit,
      visitorIds,
      incomingLikes,
      incomingLikeProfiles: byIds(incomingLikes),
      deckIds,
      unreadCount,
      likedProfiles: byIds(state.likedIds),
      skippedProfiles: byIds(state.skippedIds),
      blockedProfiles: byIds(state.blockedIds),
      visitorProfiles: byIds(visitorIds),
      getProfile,
      likeProfile,
      skipProfile,
      resetSkipped,
      resetAllSkipped,
      blockProfile,
      unblockProfile,
      restartDeck,
      ensureChat,
      loadMessages,
      sendMessage,
      markChatRead,
      unmatch,
      setPreferences,
      setDistanceUnit,
      getChat,
      refresh,
    }),
    [
      ready,
      profiles,
      state,
      chats,
      visitorIds,
      incomingLikes,
      deckIds,
      unreadCount,
      byIds,
      getProfile,
      likeProfile,
      skipProfile,
      resetSkipped,
      resetAllSkipped,
      blockProfile,
      unblockProfile,
      restartDeck,
      ensureChat,
      loadMessages,
      sendMessage,
      markChatRead,
      unmatch,
      setPreferences,
      setDistanceUnit,
      getChat,
      refresh,
    ]
  );

  return <DatingContext.Provider value={value}>{children}</DatingContext.Provider>;
}

export function useDating(): DatingContextValue {
  const context = useContext(DatingContext);
  if (!context) throw new Error("useDating must be used inside DatingProvider");
  return context;
}
