import { initializeApp, cert, getApps, type App } from "firebase-admin/app";
import { getAuth, type Auth, type DecodedIdToken } from "firebase-admin/auth";
import { getFirestore, type Firestore } from "firebase-admin/firestore";

let cachedApp: App | null = null;

type ServiceAccount = {
  project_id?: string;
  client_email?: string;
  private_key?: string;
};

function parseServiceAccount(raw: string): ServiceAccount {
  const tryParse = (value: string): ServiceAccount | null => {
    try {
      return JSON.parse(value) as ServiceAccount;
    } catch {
      return null;
    }
  };

  // The secret may be stored as raw JSON or base64-encoded JSON.
  const parsed = tryParse(raw) ?? tryParse(Buffer.from(raw, "base64").toString("utf8"));

  if (!parsed || !parsed.project_id || !parsed.client_email || !parsed.private_key) {
    throw new Error(
      "FIREBASE_SERVICE_ACCOUNT is not a valid service account JSON.",
    );
  }

  return parsed;
}

export function isFirebaseAdminConfigured(): boolean {
  return Boolean(process.env.FIREBASE_SERVICE_ACCOUNT);
}

export function getFirebaseApp(): App {
  if (cachedApp) {
    return cachedApp;
  }

  const existing = getApps();
  if (existing.length > 0) {
    cachedApp = existing[0]!;
    return cachedApp;
  }

  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!raw) {
    throw new Error(
      "FIREBASE_SERVICE_ACCOUNT secret is not set; Firebase Admin is unavailable.",
    );
  }

  const serviceAccount = parseServiceAccount(raw);
  cachedApp = initializeApp({
    credential: cert({
      projectId: serviceAccount.project_id,
      clientEmail: serviceAccount.client_email,
      privateKey: serviceAccount.private_key,
    }),
    projectId: serviceAccount.project_id,
  });

  return cachedApp;
}

export function getAdminAuth(): Auth {
  return getAuth(getFirebaseApp());
}

export function getAdminFirestore(): Firestore {
  return getFirestore(getFirebaseApp());
}

export async function verifyIdToken(idToken: string): Promise<DecodedIdToken> {
  return getAdminAuth().verifyIdToken(idToken);
}
