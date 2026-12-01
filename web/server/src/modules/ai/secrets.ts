import fs from 'node:fs';
import path from 'node:path';
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';

const PREFIX = 'v1.';
const KEY_FILE = '.mdhub-secret';

/**
 * Encrypts provider API keys at rest (AES-256-GCM).
 * The 256-bit master key comes from MDHUB_SECRET_KEY, or from a random key file created once in DATA_DIR (mode 0600).
 */
export class SecretBox {
  private readonly key: Buffer;

  constructor(dataDir: string, secret: string | null) {
    if (secret) {
      this.key = scryptSync(secret, 'mdhub-ai-secrets-v1', 32);
      return;
    }
    const file = path.join(dataDir, KEY_FILE);
    if (fs.existsSync(file)) {
      const raw = Buffer.from(fs.readFileSync(file, 'utf8').trim(), 'base64');
      if (raw.length !== 32) throw new Error(`${file} is corrupt (expected a 32 byte key)`);
      this.key = raw;
      return;
    }
    fs.mkdirSync(dataDir, { recursive: true });
    const fresh = randomBytes(32);
    fs.writeFileSync(file, fresh.toString('base64'), { mode: 0o600, flag: 'wx' });
    this.key = fresh;
  }

  encrypt(plain: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    const ct = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    return PREFIX + Buffer.concat([iv, cipher.getAuthTag(), ct]).toString('base64url');
  }

  /** Returns null when the value cannot be decrypted (wrong/missing master key, tampering). */
  decrypt(blob: string): string | null {
    if (!blob.startsWith(PREFIX)) return null;
    try {
      const raw = Buffer.from(blob.slice(PREFIX.length), 'base64url');
      if (raw.length < 12 + 16 + 1) return null;
      const decipher = createDecipheriv('aes-256-gcm', this.key, raw.subarray(0, 12));
      decipher.setAuthTag(raw.subarray(12, 28));
      return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
    } catch {
      return null;
    }
  }
}

export function keyHint(apiKey: string): string {
  return apiKey.length >= 12 ? `...${apiKey.slice(-4)}` : '';
}
