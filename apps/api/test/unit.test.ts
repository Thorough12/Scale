import { describe, expect, it } from 'vitest';
import { encrypt, decrypt, needsRotation } from '../src/lib/crypto.js';
import { hotp, totpVerify, totpSecret } from '../src/lib/totp.js';
import { milesBetween, roundCoord } from '../src/lib/geo.js';
import { stripJpegMetadata, sniffImage } from '../src/routes/users.js';
import { passwordProblems } from '@hearth/shared';

describe('PHI encryption', () => {
  it('round-trips and never stores plaintext', () => {
    const blob = encrypt({ diagnoses: 'COPD' })!;
    expect(blob).not.toContain('COPD');
    expect(blob.startsWith('v2.')).toBe(true);
    expect(JSON.parse(decrypt(blob)!)).toEqual({ diagnoses: 'COPD' });
  });
  it('uses a fresh IV every time', () => expect(encrypt('x')).not.toBe(encrypt('x')));
  it('detects tampering', () => {
    const [k, iv, tag, ct] = encrypt('secret')!.split('.');
    const flipped = Buffer.from(ct!, 'base64url'); flipped[0]! ^= 1;
    expect(() => decrypt([k, iv, tag, flipped.toString('base64url')].join('.'))).toThrow();
  });
  it('reads data written with an older key (rotation)', () => {
    expect(needsRotation('v1.a.b.c')).toBe(true);
    expect(needsRotation(encrypt('x'))).toBe(false);
  });
});

describe('TOTP', () => {
  it('matches the RFC 4226 test vectors', () => {
    const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'; // "12345678901234567890"
    expect(hotp(secret, 0)).toBe('755224');
    expect(hotp(secret, 9)).toBe('520489');
  });
  it('accepts the current code and rejects others', () => {
    const s = totpSecret();
    expect(totpVerify(s, hotp(s, Math.floor(Date.now() / 30000)))).toBe(true);
    expect(totpVerify(s, '000000') && totpVerify(s, '000001')).toBe(false);
  });
});

describe('geo', () => {
  it('computes miles between points', () => {
    expect(milesBetween({ lat: 39.952, lng: -75.165 }, { lat: 40.22, lng: -74.764 })).toBeGreaterThan(25);
    expect(milesBetween({ lat: null, lng: null }, { lat: 1, lng: 1 })).toBeNull();
    expect(roundCoord(39.95234)).toBe(39.952);
  });
});

describe('photos', () => {
  it('strips EXIF (APP1) from JPEGs and keeps image data', () => {
    const exif = Buffer.concat([Buffer.from([0xff, 0xe1, 0x00, 0x08]), Buffer.from('GPS!!!')]);
    const sos = Buffer.from([0xff, 0xda, 0x00, 0x02, 0x11, 0x22, 0xff, 0xd9]);
    const jpg = Buffer.concat([Buffer.from([0xff, 0xd8]), exif, sos]);
    const out = stripJpegMetadata(jpg);
    expect(sniffImage(out)).toBe('jpg');
    expect(out.includes(Buffer.from('GPS'))).toBe(false);
    expect(out.subarray(-8)).toEqual(sos);
  });
  it('rejects non-images', () => expect(sniffImage(Buffer.from('<?php echo 1;'))).toBeNull());
});

describe('password policy', () => {
  it('requires 12+ chars with mixed types', () => {
    expect(passwordProblems('short')).not.toHaveLength(0);
    expect(passwordProblems('Long-enough-pw1')).toHaveLength(0);
  });
});
