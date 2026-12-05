# HIPAA Security Rule mapping

Swift stores electronic protected health information (ePHI): demographics, diagnoses, care needs, visit notes and messages. The table below shows how the software meets the **technical safeguards** in 45 CFR §164.312, and where each one lives in the code.

| Safeguard | Implementation | Code |
|---|---|---|
| **Unique user identification** §164.312(a)(2)(i) | Individual accounts for every staff member, aide and client. No shared logins. | `db/schema.ts` users |
| **Emergency access** (a)(2)(ii) | Agency admins can reset passwords and unlock accounts. Every such action is audited. | `routes/users.ts` |
| **Automatic logoff** (a)(2)(iii) | 15-minute idle timeout enforced on the server, plus a warning and sign-out in the browser. 12-hour absolute session limit. Background traffic doesn't extend a session. The live stream closes when the session expires. | `middleware/session.ts`, `hooks/useIdle.ts`, `routes/misc.ts` |
| **Encryption and decryption** (a)(2)(iv) | AES-256-GCM field encryption for all demographic, clinical and contact data, shift notes, message subjects and bodies, and MFA secrets. A versioned keyring supports rotation. TLS to PostgreSQL in production. | `lib/crypto.ts` |
| **Audit controls** (b) | Every record view, list, change, sign-in, failed sign-in, lockout, denial, message read, call-out and translation is recorded with user, time, IP and outcome. The log is append-only (database triggers block UPDATE, DELETE and TRUNCATE) and hash-chained so tampering can be detected. It can be viewed in **Access log**. | `lib/audit.ts`, `drizzle/0001_*.sql` |
| **Integrity** (c)(1) | GCM authentication tags detect altered ciphertext. Zod validation on every input. Conditional updates and row locks prevent lost updates. | `lib/crypto.ts`, `packages/shared` |
| **Person or entity authentication** (d) | bcrypt (cost 12). Passwords need 12+ characters of mixed types, and reusing the current password is blocked. Accounts lock after 5 failures. Identical errors for unknown emails, with equalized timing. TOTP two-step verification, which can be required for staff (`REQUIRE_MFA_FOR_ADMINS`). Temporary passwords must be changed, and the server blocks all other access until they are. | `routes/auth.ts` |
| **Transmission security** (e) | HTTPS with HSTS preload. `Secure`, `HttpOnly`, `SameSite=Strict`, `__Host-` cookies. TLS to the database and Redis. | `deploy/nginx.conf`, `app.ts` |

## Minimum necessary (§164.502(b))
- **Aides** see only first name, last initial, city and distance for open shifts. They see address, phone, allergies, mobility, care needs and emergency contact only for clients with a current assignment (30-day window). They never see Medicaid ID, insurance or other billing fields.
- **Clients** see only their caregiver's name, photo, languages and certifications.
- **SMS and voice** messages never contain PHI. They only say that a shift is available.
- **Logs** never include request bodies, query strings or headers (`app.ts` serializers, `lib/logger.ts` redaction).
- **Photos** have EXIF and GPS data removed, are stored outside the web root, and are served only to authorized viewers.
- **Account deletion** removes sign-in access immediately and keeps care records for the retention period that state and federal rules require.

## Other hardening
- Strict Content-Security-Policy (no inline script, no third-party origins).
- Clickjacking protection.
- `Cache-Control: no-store` on all API responses.
- CSRF double-submit tokens.
- Rate limits stored in Redis.
- Twilio webhook signature verification.
- Request size limits.
- Errors never echo internal details.

## What the agency must do (not solvable in code)
1. **Business Associate Agreements** with the cloud host (AWS, Azure or GCP; the AWS BAA covers Amazon Translate and AWS End User Messaging SMS), Twilio if used (Security or Enterprise Edition), the translation provider if not Amazon Translate (Google Cloud and DeepL offer BAAs, or self-host LibreTranslate), and any email or backup vendor.
2. **Risk analysis and risk management plan** (§164.308(a)(1)), repeated at least once a year.
3. **Written policies and workforce training.** This covers access, sanctions, incident response, contingency planning and device use.
4. **Infrastructure:**
   - encrypted disks and backups;
   - tested restores;
   - `PHI_KEYS` held in a KMS or secrets manager;
   - network isolation for the database and Redis;
   - centralized log retention of 6 years.
5. **Breach notification procedures** (§164.400–414).
6. **A third-party penetration test** before go-live, and periodic **access log review**.

## Production checklist
- [ ] `NODE_ENV=production`, `DEMO_LOGINS=false` (forced off in production)
- [ ] `PHI_KEYS` from KMS; rotation runbook documented
- [ ] `DATABASE_URL` with `sslmode=require`; `REDIS_URL` with `rediss://` and a password
- [ ] TLS 1.2+ at the load balancer; HSTS preload submitted
- [ ] `REQUIRE_MFA_FOR_ADMINS=true`
- [ ] BAAs signed for every vendor that receives PHI
- [ ] Backups encrypted and restore-tested
- [ ] Access-log review procedure in place
