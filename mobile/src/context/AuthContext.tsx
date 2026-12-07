import AsyncStorage from "@react-native-async-storage/async-storage";
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";

import { avatarPlaceholder } from "../data/images";
import { defaultMyProfile } from "../data/profiles";
import {
  apiConfigured,
  apiFetch,
  clearTokens,
  getAccessToken,
  saveTokens,
  type SessionTokens,
} from "../services/api";
import type { UserPhoto } from "../services/media";
import type { MyProfile, SignUpDraft } from "../types";
import { ageFromDate } from "../utils/format";

const SESSION_KEY = "@pagalpagal/session/v1";
const PROFILE_KEY = "@pagalpagal/profile/v1";
const ACCOUNT_KEY = "@pagalpagal/account-created/v1";

type BackendUser = {
  id?: string;
  name?: string;
  email?: string;
  age?: number | null;
  city?: string | null;
  state?: string | null;
  gender?: string | null;
  interestedIn?: string | null;
  bio?: string | null;
  zodiac?: string | null;
  languages?: string[];
  interests?: string[];
  relationshipStatus?: string | null;
  lookingFor?: string | null;
  profession?: string | null;
  education?: string | null;
  drinking?: string | null;
  smoking?: string | null;
  eating?: string | null;
  hidden?: Record<string, boolean>;
  hiddenFields?: Record<string, boolean>;
  isPlus?: boolean;
  plusExpiresAt?: string | null;
  emailVerified?: boolean;
  verified?: boolean;
  facebookVerified?: boolean;
  avatarUrl?: string | null;
  avatar?: { url?: string } | null;
  photos?: UserPhoto[];
  joinedAt?: string | null;
  createdAt?: string | null;
};

type SessionResponse = { user: BackendUser; tokens: SessionTokens };
type OtpResponse = {
  otpRequired?: boolean;
  verificationRequired?: boolean;
  devCode?: string;
  email?: string;
};
type SimpleResponse = { ok?: boolean; devCode?: string; devLink?: string };

type RegisterInput = SignUpDraft & { email: string; password: string };
type OtpPurpose = "verify_email" | "login";

type AuthContextValue = {
  ready: boolean;
  user: MyProfile | null;
  signedIn: boolean;
  apiEnabled: boolean;
  accountCreated: boolean;
  /** Legacy mock-mode helpers (used by Welcome/Facebook preview). */
  signIn: (contact: string) => Promise<void>;
  signUp: (draft: SignUpDraft) => Promise<void>;
  /** Email/password sign-in (single step) and signup OTP flow. */
  signInWithPassword: (email: string, password: string) => Promise<void>;
  requestLoginOtp: (email: string, password: string) => Promise<OtpResponse>;
  verifyLoginOtp: (email: string, code: string) => Promise<void>;
  registerWithOtp: (input: RegisterInput) => Promise<OtpResponse>;
  signInWithGoogle: (idToken: string) => Promise<void>;
  verifySignupOtp: (email: string, code: string) => Promise<void>;
  completeSignupProfile: (input: RegisterInput) => Promise<void>;
  resendOtp: (email: string, purpose: OtpPurpose) => Promise<SimpleResponse>;
  forgotPassword: (email: string) => Promise<SimpleResponse>;
  updateUser: (patch: Partial<MyProfile>) => Promise<void>;
  /** Server-backed profile gallery (ids needed for delete/reorder/avatar). */
  profilePhotos: UserPhoto[];
  reloadProfile: () => Promise<void>;
  addProfilePhotos: (mediaIds: string[]) => Promise<void>;
  removeProfilePhoto: (photoId: string) => Promise<void>;
  reorderProfilePhotos: (mediaIds: string[]) => Promise<void>;
  setProfileAvatar: (mediaId: string) => Promise<void>;
  signOut: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

let pendingDraft: RegisterInput | null = null;
let pendingTokens: SessionTokens | null = null;
let pendingUser: BackendUser | null = null;

function toAge(day: string, month: string, year: string) {
  const d = Number(day);
  const m = Number(month);
  const y = Number(year);
  if (!d || !m || !y) return 26;
  return Math.max(18, Math.min(99, ageFromDate(y, m, d)));
}

function joinMonth() {
  return new Date().toLocaleDateString("en-IN", {
    month: "long",
    year: "numeric",
  });
}

function fromBackendUser(user: BackendUser): MyProfile {
  const photos = (user.photos ?? [])
    .map((photo) => photo?.url)
    .filter((url): url is string => Boolean(url))
    .map((url) => ({ uri: url } as MyProfile["photo"]));
  return {
    ...defaultMyProfile,
    id: "me",
    name: user.name ?? defaultMyProfile.name,
    email: user.email ?? "",
    phone: user.email ?? "New member",
    age: user.age ?? defaultMyProfile.age,
    city: user.city ?? defaultMyProfile.city,
    state: user.state ?? defaultMyProfile.state,
    gender: (user.gender as MyProfile["gender"]) ?? defaultMyProfile.gender,
    interestedIn:
      (user.interestedIn as MyProfile["interestedIn"]) ?? defaultMyProfile.interestedIn,
    about: user.bio ?? "",
    zodiac: (user.zodiac as MyProfile["zodiac"]) ?? defaultMyProfile.zodiac,
    languages: user.languages ?? [],
    interests: user.interests ?? [],
    relationshipStatus: user.relationshipStatus ?? "",
    lookingFor: user.lookingFor ?? "",
    profession: user.profession ?? "",
    education: user.education ?? "",
    drinking: user.drinking ?? "",
    smoking: user.smoking ?? "",
    eating: user.eating ?? "",
    hidden: { ...defaultMyProfile.hidden, ...(user.hidden ?? user.hiddenFields ?? {}) },
    verified: Boolean(user.verified || user.emailVerified),
    facebookVerified: Boolean(user.facebookVerified),
    isPlus: Boolean(user.isPlus),
    photo: user.avatarUrl || user.avatar?.url
      ? { uri: user.avatar?.url ?? user.avatarUrl ?? "" }
      : photos[0] ?? defaultMyProfile.photo,
    photos: photos.length ? photos : [],
    joined: (user.joinedAt ?? user.createdAt)
      ? new Date(user.joinedAt ?? user.createdAt ?? "").toLocaleDateString("en-IN", {
          month: "long",
          year: "numeric",
        })
      : joinMonth(),
  };
}

function fromDraft(draft: RegisterInput): MyProfile {
  const signupPhoto = avatarPlaceholder;
  return {
    ...defaultMyProfile,
    id: "me",
    name: draft.name.trim() || "Aarav",
    age: toAge(draft.day, draft.month, draft.year),
    city: draft.city || defaultMyProfile.city,
    state: draft.cityState || defaultMyProfile.state,
    gender: draft.gender,
    interestedIn: draft.interestedIn,
    email: draft.email,
    phone: draft.email,
    verified: false,
    joined: joinMonth(),
    photo: signupPhoto,
    photos: [signupPhoto],
  };
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false);
  const [signedIn, setSignedIn] = useState(false);
  const [accountCreated, setAccountCreated] = useState(false);
  const [user, setUser] = useState<MyProfile | null>(null);
  const [profilePhotos, setProfilePhotos] = useState<UserPhoto[]>([]);

  const persistProfile = useCallback((next: MyProfile) => {
    setUser(next);
    void AsyncStorage.setItem(PROFILE_KEY, JSON.stringify(next)).catch(() => {});
  }, []);

  const finishSession = useCallback(
    async (tokens: SessionTokens, backendUser?: BackendUser) => {
      await saveTokens(tokens);
      let profile: MyProfile;
      if (backendUser) {
        profile = fromBackendUser(backendUser);
      } else if (pendingDraft) {
        profile = fromDraft(pendingDraft);
      } else {
        profile = user ?? defaultMyProfile;
      }
      persistProfile(profile);
      setSignedIn(true);
      await AsyncStorage.setItem(SESSION_KEY, "signed-in").catch(() => {});
    },
    [persistProfile, user]
  );

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const [session, storedProfile, token, created] = await Promise.all([
          AsyncStorage.getItem(SESSION_KEY),
          AsyncStorage.getItem(PROFILE_KEY),
          getAccessToken(),
          AsyncStorage.getItem(ACCOUNT_KEY),
        ]);
        if (!mounted) return;
        if (created) setAccountCreated(created === "true");
        if (storedProfile) setUser(JSON.parse(storedProfile) as MyProfile);
        if (apiConfigured && token) {
          try {
            const result = await apiFetch<{ user: BackendUser }>("/api/auth/session", {
              token,
            });
            if (mounted) {
              setProfilePhotos(result.user.photos ?? []);
              setUser(fromBackendUser(result.user));
              setSignedIn(true);
            }
          } catch {
            await clearTokens().catch(() => {});
          }
        } else if (session === "signed-in") {
          setSignedIn(true);
          if (!storedProfile) setUser(defaultMyProfile);
        }
      } catch {
        // A broken local cache should never block the app.
      } finally {
        if (mounted) setReady(true);
      }
    })();
    return () => {
      mounted = false;
    };
  }, []);

  /** Legacy preview helpers. */
  const signIn = useCallback(
    async (contact: string) => {
      const next: MyProfile = {
        ...(user ?? defaultMyProfile),
        email: contact.includes("@") ? contact : (user?.email ?? ""),
        phone: contact,
      };
      persistProfile(next);
      setSignedIn(true);
      await AsyncStorage.setItem(SESSION_KEY, "signed-in").catch(() => {});
    },
    [persistProfile, user]
  );

  const signUp = useCallback(
    async (draft: SignUpDraft) => {
      const next = fromDraft({ ...draft, email: "", password: "" });
      persistProfile(next);
      setSignedIn(true);
      await AsyncStorage.setItem(SESSION_KEY, "signed-in").catch(() => {});
    },
    [persistProfile]
  );

  const requestLoginOtp = useCallback(async (email: string, password: string) => {
    if (!apiConfigured) return { otpRequired: true, devCode: "123456", email };
    return apiFetch<OtpResponse>("/api/auth/login", {
      method: "POST",
      body: { email, password },
    });
  }, []);

  const signInWithPassword = useCallback(
    async (email: string, password: string) => {
      if (!apiConfigured) {
        await signIn(email);
        return;
      }
      const result = await apiFetch<SessionResponse>("/api/auth/login", {
        method: "POST",
        body: { email, password },
      });
      setAccountCreated(true);
      await AsyncStorage.setItem(ACCOUNT_KEY, "true").catch(() => {});
      await finishSession(result.tokens, result.user);
    },
    [finishSession, signIn]
  );

  const verifyLoginOtp = useCallback(
    async (email: string, code: string) => {
      if (!apiConfigured) {
        await signIn(email);
        return;
      }
      const result = await apiFetch<SessionResponse>("/api/auth/verify-login-otp", {
        method: "POST",
        body: { email, code },
      });
      await finishSession(result.tokens, result.user);
    },
    [finishSession, signIn]
  );

  const registerWithOtp = useCallback(async (input: RegisterInput) => {
    pendingDraft = input;
    if (!apiConfigured) return { verificationRequired: true, devCode: "123456", email: input.email };
    return apiFetch<OtpResponse>("/api/auth/register", {
      method: "POST",
      body: {
        email: input.email,
        password: input.password,
        name: input.name,
        age: toAge(input.day, input.month, input.year),
        gender: input.gender,
        city: input.city,
        state: input.cityState,
        interestedIn: input.interestedIn,
      },
    });
  }, []);

  const verifySignupOtp = useCallback(
    async (email: string, code: string) => {
      if (apiConfigured) {
        const result = await apiFetch<SessionResponse>("/api/auth/verify-email", {
          method: "POST",
          body: { email, code },
        });
        // Keep the tokens but do not enter the app yet: the remaining signup
        // steps fill in the profile first.
        pendingTokens = result.tokens;
        pendingUser = result.user;
      }
      setAccountCreated(true);
      await AsyncStorage.setItem(ACCOUNT_KEY, "true").catch(() => {});
    },
    []
  );

  const completeSignupProfile = useCallback(
    async (input: RegisterInput) => {
      const patch = {
        name: input.name.trim(),
        age: toAge(input.day, input.month, input.year),
        gender: input.gender,
        interestedIn: input.interestedIn,
        city: input.city,
        state: input.cityState,
      };
      let backendUser: BackendUser | undefined = pendingUser ?? undefined;
      if (apiConfigured && pendingTokens) {
        const result = await apiFetch<{ user: BackendUser }>("/api/users/me", {
          method: "PATCH",
          body: patch,
          token: pendingTokens.accessToken,
        });
        backendUser = result.user;
      }
      const tokens = pendingTokens;
      const draft = { ...(pendingDraft ?? input), ...patch };
      pendingDraft = null;
      pendingTokens = null;
      pendingUser = null;
      if (tokens) {
        await finishSession(tokens, backendUser);
      } else {
        await signIn(draft.email);
      }
    },
    [finishSession, signIn]
  );

  const signInWithGoogle = useCallback(
    async (idToken: string) => {
      if (!apiConfigured) throw new Error("Backend URL is not configured.");
      const result = await apiFetch<SessionResponse>("/api/auth/google", {
        method: "POST",
        body: { idToken },
      });
      setAccountCreated(true);
      await AsyncStorage.setItem(ACCOUNT_KEY, "true").catch(() => {});
      await finishSession(result.tokens, result.user);
    },
    [finishSession]
  );

  const resendOtp = useCallback(async (email: string, purpose: OtpPurpose) => {
    if (!apiConfigured) return { ok: true, devCode: "123456" };
    return apiFetch<SimpleResponse>("/api/auth/resend-otp", {
      method: "POST",
      body: { email, purpose },
    });
  }, []);

  const forgotPassword = useCallback(async (email: string) => {
    if (!apiConfigured) return { ok: true };
    return apiFetch<SimpleResponse>("/api/auth/forgot-password", {
      method: "POST",
      body: { email },
    });
  }, []);

  const updateUser = useCallback(
    async (patch: Partial<MyProfile>) => {
      const next = { ...(user ?? defaultMyProfile), ...patch };
      persistProfile(next);
      if (!apiConfigured) return;
      const token = await getAccessToken();
      if (!token) return;
      const body: Record<string, unknown> = {};
      if (patch.name !== undefined) body.name = patch.name;
      if (patch.age !== undefined) body.age = patch.age;
      if (patch.gender !== undefined) body.gender = patch.gender;
      if (patch.city !== undefined) body.city = patch.city;
      if (patch.state !== undefined) body.state = patch.state;
      if (patch.about !== undefined) body.bio = patch.about;
      if (patch.relationshipStatus !== undefined) body.relationshipStatus = patch.relationshipStatus;
      if (patch.lookingFor !== undefined) body.lookingFor = patch.lookingFor;
      if (patch.profession !== undefined) body.profession = patch.profession;
      if (patch.education !== undefined) body.education = patch.education;
      if (patch.drinking !== undefined) body.drinking = patch.drinking;
      if (patch.smoking !== undefined) body.smoking = patch.smoking;
      if (patch.eating !== undefined) body.eating = patch.eating;
      if (patch.zodiac !== undefined) body.zodiac = patch.zodiac;
      if (patch.languages !== undefined) body.languages = patch.languages;
      if (patch.interests !== undefined) body.interests = patch.interests;
      if (patch.interestedIn !== undefined) body.interestedIn = patch.interestedIn;
      if (patch.hidden !== undefined) body.hiddenFields = patch.hidden;
      if (Object.keys(body).length === 0) return;
      try {
        const result = await apiFetch<{ user: BackendUser }>("/api/users/me", {
          method: "PATCH",
          body,
          token,
        });
        persistProfile(fromBackendUser(result.user));
      } catch {
        // Keep the optimistic local update if the API is temporarily unavailable.
      }
    },
    [persistProfile, user]
  );

  const reloadProfile = useCallback(async () => {
    if (!apiConfigured) return;
    const token = await getAccessToken();
    if (!token) return;
    try {
      const result = await apiFetch<{ user: BackendUser }>("/api/users/me", { token });
      setProfilePhotos(result.user.photos ?? []);
      persistProfile(fromBackendUser(result.user));
    } catch {
      // Keep the cached profile when the API is temporarily unavailable.
    }
  }, [persistProfile]);

  const addProfilePhotos = useCallback(
    async (mediaIds: string[]) => {
      if (!apiConfigured || mediaIds.length === 0) return;
      await apiFetch("/api/users/me/photos", {
        method: "POST",
        body: { mediaIds },
      });
      await reloadProfile();
    },
    [reloadProfile]
  );

  const removeProfilePhoto = useCallback(
    async (photoId: string) => {
      if (!apiConfigured) return;
      await apiFetch(`/api/users/me/photos/${encodeURIComponent(photoId)}`, { method: "DELETE" });
      await reloadProfile();
    },
    [reloadProfile]
  );

  const reorderProfilePhotos = useCallback(
    async (mediaIds: string[]) => {
      if (!apiConfigured) return;
      await apiFetch("/api/users/me/photos/order", {
        method: "PATCH",
        body: { mediaIds },
      });
      await reloadProfile();
    },
    [reloadProfile]
  );

  const setProfileAvatar = useCallback(
    async (mediaId: string) => {
      if (!apiConfigured) return;
      await apiFetch("/api/users/me/avatar", {
        method: "PUT",
        body: { mediaId },
      });
      await reloadProfile();
    },
    [reloadProfile]
  );

  const signOut = useCallback(async () => {
    try {
      const refreshToken = await AsyncStorage.getItem("@pagalpagal/refresh-token");
      const accessToken = await getAccessToken();
      if (apiConfigured && refreshToken && accessToken) {
        await apiFetch("/api/auth/logout", {
          method: "POST",
          body: { refreshToken },
          token: accessToken,
        }).catch(() => {});
      }
    } finally {
      await clearTokens().catch(() => {});
      setSignedIn(false);
      setProfilePhotos([]);
      await AsyncStorage.removeItem(SESSION_KEY).catch(() => {});
    }
  }, []);

  const value = useMemo(
    () => ({
      ready,
      user,
      signedIn,
      apiEnabled: apiConfigured,
      accountCreated,
      signIn,
      signUp,
      signInWithPassword,
      requestLoginOtp,
      verifyLoginOtp,
      registerWithOtp,
      signInWithGoogle,
      verifySignupOtp,
      completeSignupProfile,
      resendOtp,
      forgotPassword,
      updateUser,
      profilePhotos,
      reloadProfile,
      addProfilePhotos,
      removeProfilePhoto,
      reorderProfilePhotos,
      setProfileAvatar,
      signOut,
    }),
    [
      ready,
      user,
      signedIn,
      accountCreated,
      signIn,
      signUp,
      signInWithPassword,
      requestLoginOtp,
      verifyLoginOtp,
      registerWithOtp,
      signInWithGoogle,
      verifySignupOtp,
      completeSignupProfile,
      resendOtp,
      forgotPassword,
      updateUser,
      profilePhotos,
      reloadProfile,
      addProfilePhotos,
      removeProfilePhoto,
      reorderProfilePhotos,
      setProfileAvatar,
      signOut,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used inside AuthProvider");
  return context;
}
