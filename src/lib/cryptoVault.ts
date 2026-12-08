import crypto from 'crypto';

const ALGO = 'aes-256-gcm';

let volatileTestKey: Buffer | null = null;

function resolveKeyMaterial(): Buffer {
  const secret =
    process.env.VPS_VAULT_SECRET ||
    process.env.SESSION_SECRET ||
    process.env.SQL_ADMIN_PASSWORD ||
    process.env.SQL_PASSWORD;

  if (secret && secret.trim().length > 0) {
    return crypto.scryptSync(secret, 'tcc-vps-vault-v1', 32);
  }

  if (!volatileTestKey) {
    volatileTestKey = crypto.randomBytes(32);
  }
  return volatileTestKey;
}

export interface EncryptedEnvelope {
  v: 1;
  iv: string;
  tag: string;
  data: string;
}

export function encryptSecret(plaintext: string): string {
  if (!plaintext) return '';
  const key = resolveKeyMaterial();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGO, key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();

  const envelope: EncryptedEnvelope = {
    v: 1,
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    data: encrypted.toString('base64'),
  };
  return JSON.stringify(envelope);
}

export function decryptSecret(ciphertext: string): string {
  if (!ciphertext) return '';
  const parsed = JSON.parse(ciphertext) as EncryptedEnvelope;
  if (!parsed || parsed.v !== 1 || !parsed.iv || !parsed.tag || !parsed.data) {
    throw new Error('Formato de credencial cifrada inválido.');
  }
  const key = resolveKeyMaterial();
  const decipher = crypto.createDecipheriv(ALGO, key, Buffer.from(parsed.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(parsed.tag, 'base64'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(parsed.data, 'base64')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

export function hashVpsAgentToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export function generateVpsAgentToken(): {raw: string; hash: string; prefix: string} {
  const raw = `tcc_vps_${crypto.randomBytes(24).toString('hex')}`;
  return {
    raw,
    hash: hashVpsAgentToken(raw),
    prefix: raw.slice(0, 14),
  };
}
