import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'crypto';
import jwt from 'jsonwebtoken';
import prisma from '../config/database';

/** Time-based codes as authenticator apps make them (RFC 6238: SHA-1, 6 digits, 30 seconds). */
const STEP_SECONDS = 30;
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export const newSecret = () => {
    const bits = [...randomBytes(20)].map((byte) => byte.toString(2).padStart(8, '0')).join('');
    return bits.match(/.{5}/g)!.map((five) => ALPHABET[parseInt(five, 2)]).join('');
};

const decodeBase32 = (secret: string) => {
    const bits = [...secret].map((char) => ALPHABET.indexOf(char).toString(2).padStart(5, '0')).join('');
    return Buffer.from(bits.match(/.{8}/g)!.map((byte) => parseInt(byte, 2)));
};

export const stepNow = (now = Date.now()) => Math.floor(now / 1000 / STEP_SECONDS);

export const codeAt = (secret: string, step: number) => {
    const counter = Buffer.alloc(8);
    counter.writeBigUInt64BE(BigInt(step));
    const digest = createHmac('sha1', decodeBase32(secret)).update(counter).digest();
    const offset = digest[digest.length - 1] & 15;
    return String((digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
};

const baseSecret = () => {
    const value = process.env.JWT_SECRET;
    if (!value || value.trim().length < 16) throw new Error('JWT_SECRET is not set (or is too short)');
    return value;
};
const key = () => Buffer.from(hkdfSync('sha256', baseSecret(), '', 'two-factor-secret', 32));

/** The secret is stored encrypted, so a copy of the database alone cannot make codes. Changing JWT_SECRET means setting it up again. */
export const encryptSecret = (secret: string) => {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key(), iv);
    const body = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
};
const decryptSecret = (stored: string) => {
    const data = Buffer.from(stored, 'base64');
    const decipher = createDecipheriv('aes-256-gcm', key(), data.subarray(0, 12));
    decipher.setAuthTag(data.subarray(12, 28));
    return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString('utf8');
};

const hashRecovery = (code: string) => createHash('sha256').update(code.toLowerCase().replace(/[^a-z0-9]/g, '')).digest('hex');
/** Ten codes for when the phone is lost. 50 random bits each, so a plain hash is enough. */
export const newRecoveryCodes = () => {
    const codes = Array.from({ length: 10 }, () => {
        const text = [...randomBytes(10)].map((byte) => ALPHABET[byte & 31].toLowerCase()).join('');
        return `${text.slice(0, 5)}-${text.slice(5)}`;
    });
    return { codes, hashes: codes.map(hashRecovery) };
};

// Six digits can be guessed with enough tries, whichever address they come from, so each account has its own limit.
const MAX_WRONG = 5;
const LOCK_MS = 15 * 60_000;
const wrong = new Map<string, { count: number; until: number }>();
export class TooManyCodes extends Error {
    constructor() {
        super('Too many wrong codes. Wait 15 minutes and try again.');
    }
}

/** Checks a code from the app, or a recovery code if `recovery` allows it. Either works only once. */
export const useCode = async (userId: string, raw: unknown, { recovery = true, pending = false } = {}): Promise<boolean> => {
    const code = typeof raw === 'string' ? raw.trim().slice(0, 40) : '';
    const seen = wrong.get(userId);
    const recent = seen && seen.until > Date.now() ? seen : { count: 0, until: 0 };
    if (recent.count >= MAX_WRONG) throw new TooManyCodes();
    // Counted before checking, so many guesses at once do not slip through.
    wrong.set(userId, { count: recent.count + 1, until: Date.now() + LOCK_MS });

    const user = await prisma.user.findUnique({ where: { id: userId }, select: { twoFactorSecret: true, twoFactorAt: true, twoFactorStep: true } });
    if (!user?.twoFactorSecret || (!user.twoFactorAt && !pending)) return false;
    const digits = code.replace(/\s/g, '');
    let used = 0;
    if (/^\d{6}$/.test(digits)) {
        const secret = decryptSecret(user.twoFactorSecret);
        // One step either way, for a phone whose clock is slightly off.
        const step = [0, -1, 1].map((shift) => stepNow() + shift).find((at) => timingSafeEqual(Buffer.from(codeAt(secret, at)), Buffer.from(digits)));
        if (step !== undefined) {
            used = (await prisma.user.updateMany({ where: { id: userId, OR: [{ twoFactorStep: null }, { twoFactorStep: { lt: step } }] }, data: { twoFactorStep: step } })).count;
        }
    } else if (recovery && code) {
        const hash = hashRecovery(code);
        used = await prisma.$executeRaw`UPDATE "User" SET "recoveryCodes" = array_remove("recoveryCodes", ${hash}) WHERE "id" = ${userId} AND ${hash} = ANY("recoveryCodes")`;
    }
    if (!used) return false;
    wrong.delete(userId);
    return true;
};

// Signed with its own key, so it can never pass as a sign-in token.
const challengeKey = () => `${baseSecret()}:two-factor-challenge`;
/** Proves the password was right, for the few minutes it takes to type the code. */
export const makeChallenge = (userId: string) => jwt.sign({ id: userId }, challengeKey(), { expiresIn: '5m' });
export const readChallenge = (challenge: unknown) => {
    try {
        return (jwt.verify(String(challenge), challengeKey()) as { id: string }).id;
    } catch {
        return null;
    }
};

export class TwoFactorNeeded extends Error {
    constructor(public challenge: string) {
        super('Enter the code from your authenticator app');
    }
}
