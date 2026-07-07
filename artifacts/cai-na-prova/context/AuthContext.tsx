import {
  createUserWithEmailAndPassword,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithCredential,
  signInWithEmailAndPassword,
  signOut,
  User,
} from "firebase/auth";
import { doc, getDoc, setDoc } from "firebase/firestore";
import * as Google from "expo-auth-session/providers/google";
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from "react";
import { Platform } from "react-native";

import { getAuth, db, isFirebaseConfigured } from "@/lib/firebase";
import { AppUser, UserRole } from "@/types";

interface AuthContextValue {
  user: AppUser | null;
  firebaseUser: User | null;
  loading: boolean;
  isConfigured: boolean;
  googleClientId: string | undefined;
  googleIosClientId: string | undefined;
  googleAndroidClientId: string | undefined;
  login: (email: string, password: string) => Promise<void>;
  loginWithGoogle: (idToken: string) => Promise<void>;
  register: (
    name: string,
    email: string,
    password: string,
    role: UserRole
  ) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [user, setUser] = useState<AppUser | null>(null);
  const [loading, setLoading] = useState(true);

  const fetchUserData = useCallback(async (uid: string) => {
    try {
      const userDoc = await getDoc(doc(db, "users", uid));
      if (userDoc.exists()) {
        setUser({ uid, ...userDoc.data() } as AppUser);
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    if (!isFirebaseConfigured) {
      setLoading(false);
      return;
    }
    const auth = getAuth();
    const unsubscribe = onAuthStateChanged(auth, async (fbUser) => {
      setFirebaseUser(fbUser);
      if (fbUser) {
        await fetchUserData(fbUser.uid);
      } else {
        setUser(null);
      }
      setLoading(false);
    });
    return unsubscribe;
  }, [fetchUserData]);

  const login = async (email: string, password: string) => {
    const auth = getAuth();
    const credential = await signInWithEmailAndPassword(auth, email, password);
    await fetchUserData(credential.user.uid);
  };

  const loginWithGoogle = async (idToken: string) => {
    const auth = getAuth();
    const credential = GoogleAuthProvider.credential(idToken);
    const result = await signInWithCredential(auth, credential);
    const fbUser = result.user;
    const existing = await getDoc(doc(db, "users", fbUser.uid));
    if (!existing.exists()) {
      const appUser: AppUser = {
        uid: fbUser.uid,
        name: fbUser.displayName ?? "Usuário Google",
        email: fbUser.email ?? "",
        role: "parent",
        createdAt: Date.now(),
      };
      await setDoc(doc(db, "users", fbUser.uid), appUser);
      setUser(appUser);
    } else {
      setUser({ uid: fbUser.uid, ...existing.data() } as AppUser);
    }
  };

  const register = async (
    name: string,
    email: string,
    password: string,
    role: UserRole
  ) => {
    const auth = getAuth();
    const credential = await createUserWithEmailAndPassword(auth, email, password);
    const appUser: AppUser = {
      uid: credential.user.uid,
      name,
      email,
      role,
      createdAt: Date.now(),
    };
    await setDoc(doc(db, "users", credential.user.uid), appUser);
    setUser(appUser);
  };

  const logout = async () => {
    try {
      const auth = getAuth();
      await signOut(auth);
    } catch (err) {
      // Don't block logout if signOut fails; still clear local state below
      console.warn("signOut failed, clearing local session anyway:", err);
    } finally {
      setUser(null);
      setFirebaseUser(null);
      if (Platform.OS === "web" && typeof window !== "undefined") {
        try {
          window.localStorage?.clear();
          window.sessionStorage?.clear();
        } catch {
          // ignore storage access errors
        }
      }
    }
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        firebaseUser,
        loading,
        isConfigured: isFirebaseConfigured,
        googleClientId: process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID,
        googleIosClientId: process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID,
        googleAndroidClientId: process.env.EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID,
        login,
        loginWithGoogle,
        register,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
