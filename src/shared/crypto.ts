import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const ALGORITHM = 'aes-256-gcm';

function getSealKey(hexKey: string): Buffer {
  const key = Buffer.from(hexKey, 'hex');
  if (key.length !== 32) {
    throw new Error('TOKEN_SEAL_KEY must be a 64-character hex string (32 bytes)');
  }
  return key;
}

export function sealToken(plaintext: string, hexKey: string): string {
  const key = getSealKey(hexKey);
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}.${tag.toString('hex')}.${encrypted.toString('hex')}`;
}

export function unsealToken(sealed: string, hexKey: string): string {
  const [ivHex, tagHex, dataHex] = sealed.split('.');
  if (!ivHex || !tagHex || !dataHex) {
    throw new Error('Malformed sealed token');
  }
  const key = getSealKey(hexKey);
  const decipher = createDecipheriv(ALGORITHM, key, Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataHex, 'hex')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

export function signHmacSha256(payload: string, secret: string): string {
  return createHmac('sha256', secret).update(payload, 'utf8').digest('hex');
}

export function verifyHmacSha256(payload: string, signatureHex: string, secret: string): boolean {
  const expected = Buffer.from(signHmacSha256(payload, secret), 'hex');
  const provided = Buffer.from(signatureHex.replace(/^sha256=/i, ''), 'hex');
  if (expected.length !== provided.length) return false;
  return timingSafeEqual(expected, provided);
}
