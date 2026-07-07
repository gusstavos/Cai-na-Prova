import { initializeApp, getApps } from "firebase/app";
import { getFirestore } from "firebase/firestore";
import { getStorage } from "firebase/storage";
import { Platform } from "react-native";

const firebaseConfig = {
  apiKey: process.env.EXPO_PUBLIC_FIREBASE_API_KEY ?? "",
  authDomain: process.env.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN ?? "",
  projectId: process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID ?? "",
  storageBucket: process.env.EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET ?? "",
  messagingSenderId: process.env.EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID ?? "",
  appId: process.env.EXPO_PUBLIC_FIREBASE_APP_ID ?? "",
};

const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApps()[0];

export const db = getFirestore(app);

export const storage = getStorage(app);

export function getFirebaseAuth() {
  if (Platform.OS === "web") {
    const { getAuth } = require("firebase/auth");
    return getAuth(app);
  } else {
    const { initializeAuth, getReactNativePersistence, getAuth } = require("firebase/auth");
    const AsyncStorage = require("@react-native-async-storage/async-storage").default;
    try {
      return initializeAuth(app, {
        persistence: getReactNativePersistence(AsyncStorage),
      });
    } catch {
      return getAuth(app);
    }
  }
}

let _auth: ReturnType<typeof getFirebaseAuth> | null = null;

export function getAuth() {
  if (!_auth) {
    _auth = getFirebaseAuth();
  }
  return _auth;
}

export const isFirebaseConfigured =
  !!process.env.EXPO_PUBLIC_FIREBASE_API_KEY &&
  process.env.EXPO_PUBLIC_FIREBASE_API_KEY !== "";
