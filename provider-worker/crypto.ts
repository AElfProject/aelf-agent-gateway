import {
  createCipheriv,
  createDecipheriv,
  timingSafeEqual,
  randomBytes
} from "node:crypto";

export interface EncryptedSignedTransaction {
  version: 1;
  nonce: string;
  ciphertext: string;
  authTag: string;
}

export class WorkerCryptoError extends Error {
  constructor(message = "Worker encrypted record is invalid") {
    super(message);
    this.name = "WorkerCryptoError";
  }
}

const aesKeyBytes = 32;
const gcmNonceBytes = 12;
const gcmAuthTagBytes = 16;
const environmentSourcePattern = /^env:(?<name>[A-Z_][A-Z0-9_]*)$/u;

export function resolveJournalKey(
  source: string,
  environment: Readonly<Record<string, string | undefined>> = process.env
): Buffer {
  const sourceMatch = environmentSourcePattern.exec(source);
  if (sourceMatch?.groups?.name === undefined) {
    throw new WorkerCryptoError("Worker journal key source is invalid");
  }

  const encoded = environment[sourceMatch.groups.name];
  if (encoded === undefined || encoded.trim().length === 0) {
    throw new WorkerCryptoError("Worker journal key is unavailable");
  }

  const key = decodeKey(encoded.trim());
  if (key.length !== aesKeyBytes) {
    key.fill(0);
    throw new WorkerCryptoError("Worker journal key must contain exactly 32 bytes");
  }
  return key;
}

export function encryptSignedBytes(
  plaintext: Uint8Array,
  key: Uint8Array,
  additionalAuthenticatedData: Uint8Array
): EncryptedSignedTransaction {
  assertKey(key);
  if (plaintext.byteLength === 0) {
    throw new WorkerCryptoError();
  }

  const nonce = randomBytes(gcmNonceBytes);
  const cipher = createCipheriv("aes-256-gcm", key, nonce, {
    authTagLength: gcmAuthTagBytes
  });
  cipher.setAAD(additionalAuthenticatedData);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return {
    version: 1,
    nonce: nonce.toString("base64"),
    ciphertext: ciphertext.toString("base64"),
    authTag: authTag.toString("base64")
  };
}

export function decryptSignedBytes(
  encrypted: EncryptedSignedTransaction,
  key: Uint8Array,
  additionalAuthenticatedData: Uint8Array
): Buffer {
  assertKey(key);
  try {
    const nonce = decodeCanonicalBase64(encrypted.nonce);
    const ciphertext = decodeCanonicalBase64(encrypted.ciphertext);
    const authTag = decodeCanonicalBase64(encrypted.authTag);
    if (encrypted.version !== 1 || nonce.length !== gcmNonceBytes || authTag.length !== gcmAuthTagBytes) {
      throw new WorkerCryptoError();
    }

    const decipher = createDecipheriv("aes-256-gcm", key, nonce, {
      authTagLength: gcmAuthTagBytes
    });
    decipher.setAAD(additionalAuthenticatedData);
    decipher.setAuthTag(authTag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch {
    throw new WorkerCryptoError();
  }
}

export function buffersEqual(left: Uint8Array, right: Uint8Array): boolean {
  return left.byteLength === right.byteLength && timingSafeEqual(left, right);
}

function decodeKey(encoded: string): Buffer {
  if (/^[a-f0-9]{64}$/iu.test(encoded)) {
    return Buffer.from(encoded, "hex");
  }
  return decodeCanonicalBase64(encoded);
}

function decodeCanonicalBase64(value: string): Buffer {
  if (value.length === 0 || !/^[A-Za-z0-9+/]+={0,2}$/u.test(value)) {
    throw new WorkerCryptoError();
  }
  const decoded = Buffer.from(value, "base64");
  const canonical = decoded.toString("base64");
  if (!buffersEqual(Buffer.from(canonical), Buffer.from(value))) {
    throw new WorkerCryptoError();
  }
  return decoded;
}

function assertKey(key: Uint8Array): void {
  if (key.byteLength !== aesKeyBytes) {
    throw new WorkerCryptoError("Worker journal key must contain exactly 32 bytes");
  }
}
