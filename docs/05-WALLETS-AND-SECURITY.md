# 05 — Wallets and Security

> The trust story. If this document is wrong, nothing else matters.

> **Implementation status (2026-12-08):** generate/import/list/update/delete, encrypted
> local envelopes, AWS/GCP KMS, SIWE-created external wallets, browser
> external-wallet signing, fresh-SIWE key export with one-time no-store links and
> audit events, versioned key rotation, client-side-encrypted key import
> (single-use P-256 intent plus a WebCrypto ECDH/HKDF/AES-256-GCM envelope), and
> browser-only BIP-39 seed-phrase validation/derivation are implemented.
> Automatic/scheduled rotation, export notifications, and watch-only
> onboarding are **not** implemented yet; the notification and scheduled-rotation
> notes below are target design.

---

## 1. Custody models

Mintiny supports four custody models. The user chooses during onboarding; the choice is visible on every wallet card.

| Model | Key held by | Can schedule / mint offline? | Export | Best for | Risk |
| --- | --- | --- | :--: | --- | --- |
| **Vault (generated)** | Mintiny, encrypted at rest | ✅ Yes | ✅ Anytime | Bots, scheduling, beginners | Server compromise |
| **Vault (imported)** | Mintiny, encrypted at rest | ✅ Yes | ✅ Anytime | Users bringing existing wallets | Same as above, plus prior exposure |
| **External (WalletConnect)** | User's wallet app | ❌ Only while the browser session is open * | — | Mint-now, security-conscious users | User device compromise |
| **Watch-only** | Nobody (address only) | ❌ | — | Eligibility checks, portfolio view | None (cannot sign) |

\* External wallets can be used for scheduled mints only in the **assisted** mode: at fire time the server prepares the transaction and pushes a signing request to an open session. If the user is offline, the job fails with `SIGNER_UNAVAILABLE`. We do not claim offline scheduling for external wallets.

### 1.1 Defaults by surface

- **Web:** external wallet for mint-now; prompt to create a vault wallet for scheduling.
- **Discord / Telegram:** vault wallet (generated or imported through the secure web flow). Bots cannot open a WalletConnect session on the user's device.
- **Watch-only:** always available.

### 1.2 Recovery and export

- Export requires a **fresh SIWE signature** (challenge issued at export time, 2-minute expiry).
- Export produces a one-time HTTPS page with the key, `Cache-Control: no-store`, and auto-clears after 60 seconds or on navigation.
- Export events are written to the audit log and trigger an email/DM notification ("Your key was exported at …").
- Account deletion requires exporting or explicitly acknowledging that unexported vault keys will be destroyed.

The web client implements the export flow today: it requests a wallet-bound SIWE
challenge, exchanges the fresh signature for a single-use token, and opens
`/export/<token>`. The key is revealed once with `Cache-Control: no-store` and
cleared from the page after 60 seconds. Audit events are written for both the
authorization and the reveal. Export notifications are not implemented yet.

---

## 2. Key encryption

### 2.1 Envelope encryption

```
KEK  (Key Encryption Key)  →  AWS KMS / GCP KMS / local master key (self-host)
DEK  (Data Encryption Key) →  random 256-bit, one per wallet, wrapped by KEK
Key  →  AES-256-GCM(DEK, plaintext_private_key, AAD = wallet_id | user_id | version)
```

Stored record:

```json
{
  "version": 1,
  "kmsProvider": "aws",
  "kmsKeyId": "arn:aws:kms:...",
  "wrappedDek": "base64...",
  "iv": "base64...",
  "authTag": "base64...",
  "ciphertext": "base64...",
  "aad": "wallet:<uuid>|user:<uuid>|v1"
}
```

Properties:
- A database dump alone cannot decrypt keys (needs KMS).
- A KMS compromise alone cannot decrypt keys (needs the database).
- AAD binds ciphertext to a wallet and user; swapping documents fails authentication.
- Per-wallet DEKs limit blast radius and allow independent rotation.

### 2.2 Decryption window

- Only the **mint worker** role can call `decrypt_for_job`.
- Authorization: job must be `firing`, wallet must belong to the job's user, KMS grant scoped to the worker role.
- Plaintext exists in memory only; buffers are zeroized after signing (`Buffer.fill(0)`; avoid strings where possible).
- No plaintext in logs, traces, error reports, heap dumps, or queue payloads.
- Crash dumps disabled in production (`--heapsnapshot-signal` not exposed); core dumps off.

### 2.3 Rotation

- Version rotation: decrypt + re-encrypt under `v<n+1>` AAD, conditionally update
  the record only if `keyVersion` still matches, verify the derived address, and
  write an audit event. Implemented at `POST /wallets/:id/rotate`.
- KEK rotation: set the new `KMS_KEY_ID`, then rotate each wallet. Cloud decryption
  uses the envelope's stored `kmsKeyId`; re-encryption uses the current one. Local
  mode rotates the AAD version but still uses the single `MASTER_KEY`.
- Scheduled quarterly and on suspicion. Rotation jobs are idempotent and resumable.
  Automatic/scheduled rotation is not implemented yet.

### 2.4 Temporary mint storage (optional)

For imported keys marked **burn-after-mint**:
- The key is encrypted and tagged `ephemeral` by default. The importer may pass
  `ephemeral: false` to opt into immediate deletion after the confirmed mint.
- On mint broadcast the API sets `lastUsedAt`. On confirmation, ephemeral wallets
  get `ephemeralExpiresAt = finishedAt + 24 hours`; the worker sweeper deletes due
  ephemeral records once no active job references the wallet, extending the deadline
  to 24 hours after the latest finished job, and writes a `wallet.ephemeral.deleted`
  system audit event.
- Non-ephemeral burn wallets (generated vault wallets, or imported keys with
  `ephemeral: false`) are deleted immediately after a confirmed mint.
- The UI warns that export is required before enabling this and shows the auto-delete
  time when one is scheduled.

This mirrors umi's "temporary mint storage" model and is opt-in and explicitly
explained.

### 2.5 Self-host mode

- `KMS_PROVIDER=local` with a master key from an env var or file (Docker secret).
- Startup refuses to run with a default/empty key.
- Documentation warns that local mode trades KMS isolation for simplicity.

---

## 3. Bot secure-input design

**Hard rule: private keys are never accepted in chat.**

### 3.1 Import flow

```
/wallet import
  → bot creates an import intent (user, channel, TTL 10 min, single use)
  → replies ephemerally with ${PUBLIC_ORIGIN}/import/<token>
  → user opens page, enters key
  → browser encrypts the key with the server's short-lived public key (WebCrypto, ECIES/HPKE)
  → POST /v1/wallets/import { token, envelope }
  → server decrypts in memory, derives address, re-encrypts under KMS, deletes envelope
  → bot confirms with the address only
```

Why client-side encryption:
- The plaintext key never traverses the network or server logs in the clear.
- Token is bound to the bot user, single use, and expires.
- The page is served with strict CSP, `no-store`, and no third-party scripts.

If client-side encryption is not feasible in an environment, the fallback is TLS + immediate server-side encryption with request-body logging disabled and a prominent warning. **The chat never carries the key either way.**

The web flow implements the secure envelope today. `POST /v1/wallets/import/intent` issues a single-use P-256 intent token (stored in Redis only as a SHA-256 hash, TTL `WALLET_IMPORT_TTL_SEC`, default 10 minutes) and its public key. The browser accepts either a raw 32-byte private key or a 12–24 word BIP-39 English seed phrase. Seed phrases are checksum-validated locally and converted to the first default Ethereum account at `m/44'/60'/0'/0/0`; the phrase itself is never transmitted, stored, or exported. The browser then seals the 32-byte key with WebCrypto using ECDH → HKDF-SHA256 → AES-256-GCM, binding the AAD to the token hash and user id, then `POST /v1/wallets/import` with `{ token, envelope }`. The API consumes the token with `GETDEL` before decryption, opens the envelope in memory, derives and verifies the address, re-encrypts under the wallet/user/version KMS AAD, zeroes the plaintext buffer, and writes a `wallet.imported` audit event. Raw `privateKey` request bodies are rejected. The `/wallet import` bot command and the standalone `/import/<token>` deep-link page arrive with the bots; they will reuse the same intent endpoint and the same browser-only seed-phrase handling.

### 3.2 Export flow

```
/wallet export <id>
  → bot issues a short-lived export token (2 min)
  → user opens ${PUBLIC_ORIGIN}/export/<token>, signs a SIWE challenge
  → key is displayed once, auto-cleared
  → audit event + notification
```

The current web flow uses the same steps without the bot deep-link:
`POST /v1/wallets/:id/export/challenge` → SIWE signature →
`POST /v1/wallets/:id/export` → open `/export/<token>`. The token is single-use,
expires after `WALLET_EXPORT_TTL_SEC` (default 120 s), and is consumed before
decryption. The bot will deep-link to this web flow rather than carrying key
material in chat.

### 3.3 Chat input protection

- Messages matching `0x[0-9a-fA-F]{64}` (32-byte hex) or a 12–24 word BIP-39 English seed phrase are deleted if the bot has permission, and the user is warned.
- The bot never echoes suspected secrets.
- Wallet addresses are fine; private keys and seed phrases are not.
- Seed phrases: supported only for import in the secure browser flow, never in chat or bot commands. The browser validates the BIP-39 checksum and derives the first default Ethereum account locally; Mintiny only ever receives the sealed derived private key.

---

## 4. Authentication and authorization

### 4.1 Web authentication

1. `POST /v1/auth/nonce` → server issues a SIWE nonce (5 min, single use, bound to the configured `SIWE_DOMAIN`).
2. Client signs the EIP-4361 message.
3. `POST /v1/auth/verify` → server verifies signature, nonce, domain, expiry → issues JWT access (15 min) + refresh (30 days, rotating).
4. Refresh tokens are hashed at rest, bound to a device fingerprint, and revocable.

`SIWE_DOMAIN` must exactly match the public host the user sees. On Instabox that is the published-port hostname (no scheme, no port on 443); with a custom domain later, only this env value changes.

### 4.2 Chat authentication

- Chat identities are linked to a Mintiny account via one-time codes (`/link`).
- The bot receives a **channel token** scoped to `(surface, providerUserId)`; it can act only on linked accounts.
- Unlinked users can still resolve public drops (read-only, rate-limited), but cannot mint or create wallets.
- Linking requires confirmation on both sides: code from chat, SIWE on web, DM confirmation.

### 4.3 Authorization rules

| Action | Requirement |
| --- | --- |
| Read own jobs/wallets | Session or channel token |
| Create wallet | Verified account (no product quota for now) |
| Import key | Verified account + fresh secure flow |
| Export key | Fresh SIWE signature + audit |
| Mint / schedule | Verified account, wallet ownership |
| Cancel job | Owner (or same linked chat account) |
| Admin actions | Operator role + SSO + audit |

- Every repository method takes `userId` and enforces ownership in the query (no post-fetch checks).
- Job and wallet IDs are UUIDv7; no sequential enumeration.
- Channel tokens are scoped and expire; a leaked bot token does not grant web admin access.

### 4.4 Session security

- Access tokens: 15 min, `HttpOnly` cookie for web (SameSite=Lax) and `Authorization` header for API clients.
- Refresh sessions: 30 days. The web client rotates the access cookie through `POST /v1/auth/refresh` on any 401 and on a 10-minute visible-tab keepalive, so a connected wallet stays signed in for the life of the refresh cookie instead of re-signing every 15 minutes.
- Cookies are `Secure` (Instabox serves HTTPS), host-only (no `Domain` attribute), and prefixed `__Host-` where practical.
- Refresh rotation with reuse detection: reusing an old refresh token revokes the family. Every refresh token carries a random `jti` so two rotations in the same second never mint the same token.
- Concurrent tabs are tolerated: the immediately previous refresh hash stays valid for a 60-second grace window (`REFRESH_REUSE_GRACE_MS`) before reuse is treated as theft.
- Client refreshes are single-flight; parallel 401s share one rotation so a page cannot revoke its own session family.
- WebSocket reconnects refresh once after a `1008` policy close before retrying the upgrade.
- Device list with last-seen IP (hashed/truncated) and revoke.
- Step-up auth for export, account deletion, and API key creation.

### 4.5 OpenSea session security

- The wallet signs the exact `opensea.io` EIP-4361 text in the browser; Mintiny never receives a private key for this flow.
- The API verifies the signed message, creates a scoped PAT with only `read:eligibility`, exchanges it for a short-lived wallet JWT, and stores the cookies, PAT, and JWT as one encrypted envelope in Redis under `opensea:siwe:session:{userId}:{address}` using the configured KMS provider (local AES-256-GCM or AWS/GCP).
- Sessions are keyed by both the Mintiny account and the normalized wallet address. One account can never read or overwrite another account's session, and one wallet can never reuse another wallet's session, even when both connect to the same account. Pending challenges use `opensea:siwe:challenge:{userId}:{address}` and remembered entitlement errors use `opensea:siwe:session:{userId}:{address}:lastError`.
- The envelope AAD binds the session to `opensea-siwe:{userId}:{address}`, so a ciphertext copied under another account's or wallet's key fails authentication. The session is never written to MongoDB and never logged.
- `GET`/`DELETE /v1/opensea/session` operate on the connected wallet passed as `?address=` (falling back to the sign-in wallet). `POST /v1/opensea/session/verify` requires the challenge wallet, the signed message wallet, and any wallet OpenSea reports to match the requested address; client input cannot claim another wallet's session.
- Wallet JWTs are refreshed through the PAT until the PAT expires. A 401 from OpenSea, a revoked scoped token, or an expired PAT invalidates only that wallet's local session and asks for re-verification; a still-valid session is restored when the wallet reconnects.
- Authenticated eligibility is cached per account, wallet, and stage (`elig:v2:{userId}:{chain}:{contract}:{stageId}:{wallet}`), so one wallet's OpenSea result is never served to another wallet or account.
- A `Requested scopes exceed account entitlement` response is surfaced as `OPENSEA_ENTITLEMENT_REQUIRED` with an actionable message; Mintiny does not retry scopes the account cannot grant.

---

## 5. Threat model (STRIDE)

| Threat | Vector | Mitigation |
| --- | --- | --- |
| **Spoofing** | Fake SIWE message / domain | Strict EIP-4361 validation: domain, URI, nonce, chain, expiry, issued-at |
| **Spoofing** | Forged Discord webhook | Ed25519 signature verification; reject unknown `application_id`. Gateway mode has no inbound webhook. |
| **Spoofing** | Forged Telegram update | Secret token header + `setWebhook` allowlist; or long-poll only |
| **Tampering** | Modified job payload | Server-side validation with zod; clients never send calldata |
| **Tampering** | Swapped encrypted key documents | AES-GCM AAD binds wallet/user; authentication fails |
| **Repudiation** | User denies scheduling | Audit log + signed channel interactions + job events |
| **Information disclosure** | DB dump | Envelope encryption; no plaintext keys |
| **Information disclosure** | Logs/traces | Secret redaction, pattern detection, no request-body logging on sensitive routes |
| **Information disclosure** | Export link leak | Single use, 2-min TTL, SIWE step-up, no-store, audit |
| **Denial of service** | Mint spam | Rate limits, CAPTCHA on signup, queue backpressure (product quotas deferred) |
| **Denial of service** | RPC flooding | Per-chain concurrency caps, caching, backoff |
| **Elevation of privilege** | IDOR on jobs/wallets | Owner-scoped queries, UUIDs, tests |
| **Elevation of privilege** | Admin route exposed | Separate admin surface, SSO, network allowlist |
| **Supply chain** | Malicious dependency | Lockfile, `pnpm audit`, Dependabot, pinned actions, SBOM |
| **SSRF** | User-supplied URL fetched by resolver | Allowlist of hosts/schemes, block private IP ranges, no redirects to internal |
| **Injection** | Malicious collection metadata | Escape in UI, no `dangerouslySetInnerHTML`, sanitize markdown |
| **Key compromise** | Server breach | KMS isolation, least privilege, decrypt window, rotation, incident runbook |
| **Insider** | Operator reads keys | No admin decrypt path; dual control for production access; audit |

### 5.1 Specific hardening

- **SSRF:** resolver accepts only `https://opensea.io`, `https://scatter.art`, `https://zora.co`, `https://manifold.xyz`, and IPFS gateways from a fixed list; resolves DNS and rejects private/link-local/loopback; max 5 redirects; 10 MB response cap.
- **IPFS:** gateway allowlist, content hash verification against the URI, size/time limits.
- **Calldata:** never accept raw calldata from chat users in v1; power mode is web-only, authenticated, and labelled.
- **Webhooks:** verify before parsing; constant-time comparisons; replay window.
- **CSP:** strict, no inline scripts, `connect-src` limited to API/RPC/WalletConnect.
- **Dependencies:** no postinstall scripts from untrusted packages; allowlist where possible.
- **MongoDB:** dedicated least-privilege database user (no admin), authentication enabled, network access restricted to the app/worker hosts or Atlas IP access list, encryption at rest enabled, automated backups encrypted. Key ciphertext is protected by KMS, so a database dump alone is insufficient.

---

## 6. Abuse prevention and quotas

| Control | Default |
| --- | --- |
| Resolve rate | 30/min per user, 120/min per IP |
| Eligibility | 50 wallets/request, 5 requests/min |
| Mints | 10/min per user; 5 concurrent per job |
| Wallets | No product cap for now (plans deferred) |
| Scheduled jobs | No product cap for now (plans deferred) |
| Signup | Wallet signature + optional CAPTCHA for suspicious IPs |
| New account cooling | 10-minute delay before large multi-wallet mints (configurable) |

- Rate limits are enforced at API and worker levels (defense in depth); plan quotas are deferred.
- Suspicious patterns (hundreds of wallets created then drained) trigger review.
- Optional sanctions screening for fiat on-ramp later; not required for self-custody minting in v1, but document the policy.

---

## 7. Compliance and platform risk

- **Terms of service:** automated minting may violate some platform terms. The product discloses this and lets users choose. No guarantee of access.
- **Financial advice:** none. Show costs and risks; do not promise profit.
- **Privacy:** collect wallet addresses, linked chat IDs, job history. Provide export and deletion. Do not sell data.
- **Data retention:** job events 90 days; mints until deleted; audit logs 1 year; deleted accounts purged within 30 days (except legally required records).
- **Jurisdictions:** geo-block where required; legal review before paid launch.
- **Tax:** users are responsible; provide exportable history.
- **Security disclosures:** `security.txt`, PGP key, 90-day disclosure policy, bug bounty later.

---

## 8. Audit logging

Events recorded with actor, IP (truncated), user agent, timestamp, and outcome:

- Auth: login, logout, failed login, refresh reuse, session revoke.
- Wallet: create, import, export, delete, burn-after-mint enabled.
- Job: create, edit, cancel, retry, terminal state.
- Admin: adapter disable, quota change, job replay, key rotation.
- Security: rate-limit trip, suspected key paste, webhook verification failure.

Audit logs are append-only (separate table/role), retained 1 year, and exportable for incident review.

---

## 9. Incident response

### 9.1 Suspected key compromise

1. Page on-call; freeze new mints (feature flag).
2. Revoke worker KMS grants; rotate KEK.
3. Identify affected wallets from audit/decrypt logs.
4. Notify users with export instructions and a recommendation to move funds.
5. Rotate bot tokens, JWT secrets, session stores.
6. Post-mortem within 5 business days.

### 9.2 Suspected platform/API compromise

- Disable the affected adapter, fall back to on-chain where possible, publish a status update.

### 9.3 Data breach

- Follow GDPR 72-hour notification where applicable; preserve logs; engage counsel.

### 9.4 Runbooks

- Stuck job, duplicate mint, nonce gap, RPC outage, KMS outage, queue backlog, failed deploy, OpenSea hash change, Telegram/Discord outage.

---

## 10. Security checklist (pre-beta)

- [ ] Envelope encryption with KMS verified in staging; DB dump cannot decrypt.
- [ ] Decrypt path restricted to mint worker role; integration test proves API cannot decrypt.
- [ ] Export requires fresh SIWE; tokens single-use; audit event emitted.
- [ ] Bot refuses key-like input and deletes messages where permitted.
- [ ] Webhook signature verification tested with invalid signatures.
- [ ] SSRF allowlist tested against internal IPs and redirects.
- [ ] IDOR tests across jobs, wallets, mints.
- [ ] Rate limits enforced in API and worker; plan quotas are deferred.
- [ ] Logs scanned for key patterns in CI (fixture-based).
- [ ] Dependency audit clean; SBOM generated.
- [ ] Backup restore tested; RPO/RTO measured.
- [ ] Incident runbooks reviewed with on-call.
