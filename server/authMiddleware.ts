import type { NextFunction, Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { ADMIN_EMAIL } from '../src/types.ts';

export interface VerifiedCaller {
  uid: string;
  email: string;
  emailVerified: boolean;
  isAdmin: boolean;
}

declare global {
  namespace Express {
    interface Request {
      authUser?: VerifiedCaller;
    }
  }
}

let cachedProjectId: string | null = null;

function readFirebaseProjectId(): string {
  if (cachedProjectId) return cachedProjectId;
  const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  if (!fs.existsSync(cfgPath)) {
    throw new Error('Firebase configuration file is missing.');
  }
  const raw = JSON.parse(fs.readFileSync(cfgPath, 'utf-8')) as { projectId?: string };
  const projectId = (raw.projectId || '').trim();
  if (!projectId || projectId === 'remixed-project-id') {
    throw new Error('Firebase project is not provisioned yet.');
  }
  cachedProjectId = projectId;
  return projectId;
}

function getAdminAuth() {
  const projectId = readFirebaseProjectId();
  const app = getApps().length ? getApp() : initializeApp({ projectId });
  return getAuth(app);
}

export async function verifyFirebaseBearerToken(token: string): Promise<VerifiedCaller> {
  const cleanToken = (token || '').trim();
  if (!cleanToken) {
    throw new Error('Authentication required. Please sign in to the office.');
  }
  const decoded = await getAdminAuth().verifyIdToken(cleanToken);
  if (!decoded.email_verified) {
    throw new Error('Please verify your email address before processing corporate documents.');
  }
  const email = (decoded.email || '').toLowerCase();
  return {
    uid: decoded.uid,
    email,
    emailVerified: Boolean(decoded.email_verified),
    isAdmin: email === ADMIN_EMAIL.toLowerCase(),
  };
}

export async function requireVerifiedAuth(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const header = req.headers.authorization || '';
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (!match?.[1]) {
    res.status(401).json({ error: 'Authentication required. Please sign in to the office.' });
    return;
  }

  try {
    req.authUser = await verifyFirebaseBearerToken(match[1]);
    next();
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Invalid or expired authentication token.';
    const status = msg.includes('verify your email') ? 403 : 401;
    res.status(status).json({ error: msg });
  }
}
