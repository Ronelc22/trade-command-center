import crypto from 'crypto';
import {eq} from 'drizzle-orm';
import type {NextFunction, Request, Response} from 'express';
import type {DecodedIdToken} from 'firebase-admin/auth';
import {db} from '../db/index.ts';
import {mt5Accounts, vpsNodes} from '../db/schema.ts';
import {getOrCreateUser} from '../db/users.ts';
import {hashVpsAgentToken} from '../lib/cryptoVault.ts';
import {adminAuth} from '../lib/firebase-admin.ts';

export interface AuthRequest extends Request {
  user?: DecodedIdToken;
  dbUser?: {
    id: number;
    uid: string;
    email: string;
    twoFactorEnabled: boolean;
  };
}

export interface AgentRequest extends Request {
  agentAccount?: typeof mt5Accounts.$inferSelect;
}

export interface VpsAgentRequest extends Request {
  vpsNode?: typeof vpsNodes.$inferSelect;
}

export function hashAgentToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export function generateAgentToken(): {raw: string; hash: string; prefix: string} {
  const raw = `tcc_mt5_${crypto.randomBytes(24).toString('hex')}`;
  return {
    raw,
    hash: hashAgentToken(raw),
    prefix: raw.slice(0, 14),
  };
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({error: 'No autorizado: token faltante.'});
  }

  const token = authHeader.split('Bearer ')[1];
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    req.user = decoded;
    req.dbUser = await getOrCreateUser(
      decoded.uid,
      decoded.email || `${decoded.uid}@user.local`,
    );
    next();
  } catch (error) {
    console.error('Error verifying Firebase ID token:', error);
    return res.status(401).json({error: 'No autorizado: sesión inválida o expirada.'});
  }
};

export const requireAgentAuth = async (
  req: AgentRequest,
  res: Response,
  next: NextFunction,
) => {
  const rawToken = req.headers['x-agent-token'];
  if (typeof rawToken !== 'string' || !rawToken.startsWith('tcc_mt5_')) {
    return res.status(401).json({error: 'Token de agente MT5 inválido o ausente.'});
  }

  try {
    const tokenHash = hashAgentToken(rawToken);
    const matches = await db
      .select()
      .from(mt5Accounts)
      .where(eq(mt5Accounts.agentTokenHash, tokenHash));

    if (matches.length === 0) {
      return res.status(401).json({error: 'Agente MT5 no reconocido.'});
    }

    const account = matches[0];
    const a = Buffer.from(account.agentTokenHash, 'hex');
    const b = Buffer.from(tokenHash, 'hex');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return res.status(401).json({error: 'Credencial de agente inválida.'});
    }

    req.agentAccount = account;
    next();
  } catch (error) {
    console.error('Agent auth lookup failed:', error);
    return res.status(500).json({error: 'Error al autenticar agente MT5.'});
  }
};

export const requireVpsAgentAuth = async (
  req: VpsAgentRequest,
  res: Response,
  next: NextFunction,
) => {
  const rawToken = req.headers['x-vps-token'];
  if (typeof rawToken !== 'string' || !rawToken.startsWith('tcc_vps_')) {
    return res.status(401).json({error: 'Token de Remote VPS Agent inválido o ausente.'});
  }

  try {
    const tokenHash = hashVpsAgentToken(rawToken);
    const matches = await db
      .select()
      .from(vpsNodes)
      .where(eq(vpsNodes.agentTokenHash, tokenHash));

    if (matches.length === 0) {
      return res.status(401).json({error: 'Nodo VPS no reconocido.'});
    }

    const node = matches[0];
    const a = Buffer.from(node.agentTokenHash, 'hex');
    const b = Buffer.from(tokenHash, 'hex');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return res.status(401).json({error: 'Credencial de nodo VPS inválida.'});
    }

    req.vpsNode = node;
    next();
  } catch (error) {
    console.error('VPS Agent auth lookup failed:', error);
    return res.status(500).json({error: 'Error al autenticar Remote VPS Agent.'});
  }
};

