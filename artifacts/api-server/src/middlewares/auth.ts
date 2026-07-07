import type { Request, Response, NextFunction } from "express";
import type { DecodedIdToken } from "firebase-admin/auth";
import { verifyIdToken, getAdminFirestore } from "../lib/firebaseAdmin";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: DecodedIdToken;
    }
  }
}

function extractBearerToken(header: string | undefined): string | null {
  if (!header || !header.startsWith("Bearer ")) {
    return null;
  }
  const token = header.slice("Bearer ".length).trim();
  return token.length > 0 ? token : null;
}

/**
 * Express middleware that verifies a Firebase ID token from the
 * `Authorization: Bearer <token>` header and attaches the decoded token to
 * `req.user`. Responds 401 when the token is missing or invalid.
 */
export async function requireAuth(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const token = extractBearerToken(req.headers.authorization);
  if (!token) {
    res.status(401).json({ error: "Missing Authorization bearer token." });
    return;
  }

  try {
    req.user = await verifyIdToken(token);
    next();
  } catch (err) {
    req.log.warn({ err }, "Firebase ID token verification failed");
    res.status(401).json({ error: "Invalid or expired token." });
  }
}

/**
 * Express middleware that ensures the authenticated user has the `teacher` role.
 * Must run after {@link requireAuth}. Reads the role from the Firestore
 * `users/{uid}` document. Responds 403 when the caller is not a teacher.
 */
export async function requireTeacher(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const uid = req.user?.uid;
  if (!uid) {
    res.status(401).json({ error: "Authentication required." });
    return;
  }

  try {
    const snap = await getAdminFirestore().collection("users").doc(uid).get();
    const role = snap.exists
      ? (snap.data()?.role as string | undefined)
      : undefined;
    if (role !== "teacher") {
      res.status(403).json({ error: "Only teachers can manage payment accounts." });
      return;
    }
    next();
  } catch (err) {
    req.log.error({ err }, "Failed to verify teacher role");
    res.status(500).json({ error: "Failed to verify account role." });
  }
}

/**
 * Express middleware that ensures the authenticated user has the `parent` role.
 * Must run after {@link requireAuth}. Reads the role from the Firestore
 * `users/{uid}` document. Responds 403 when the caller is not a parent.
 */
export async function requireParent(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const uid = req.user?.uid;
  if (!uid) {
    res.status(401).json({ error: "Authentication required." });
    return;
  }

  try {
    const snap = await getAdminFirestore().collection("users").doc(uid).get();
    const role = snap.exists
      ? (snap.data()?.role as string | undefined)
      : undefined;
    if (role !== "parent") {
      res.status(403).json({ error: "Only parents can book lessons." });
      return;
    }
    next();
  } catch (err) {
    req.log.error({ err }, "Failed to verify parent role");
    res.status(500).json({ error: "Failed to verify account role." });
  }
}
