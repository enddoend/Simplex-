# Signed browser-device requests

Version 0.11 adds a canonical P-256 request signer and a server-side verifier for enrolled browsers.

## Canonical request v1

The browser signs UTF-8 bytes of six newline-separated fields: `PFCC1`, uppercase HTTP method, exact WordPress REST route (from `WP_REST_Request::get_route()`, no query/fragment), Unix timestamp in seconds, cryptographically random 24-byte base64url nonce, and base64url SHA-256 of the exact HTTP body bytes (empty body hashes as SHA-256 of empty bytes).

ECDSA P-256 / SHA-256 signature is base64url-encoded 64-byte IEEE-P1363. Headers: `X-PFCC-Device`, `X-PFCC-Timestamp`, `X-PFCC-Nonce`, `X-PFCC-Body-SHA256`, `X-PFCC-Signature`.

The server verifier checks WordPress login, active device ownership, five-minute timestamp tolerance, exact raw body hash, and signature. It consumes the nonce using a unique (device_id, nonce_value) database key, so concurrent replays cannot both pass.

## Rollout boundary

The verifier is intentionally not globally attached and existing UI routes are not yet enforcing signatures. Route permission callbacks must call `PFCC_Device_Auth::verify( $request )` only after their browser clients are migrated. This avoids accidental lockout. The nonce table must be present before enabling it.

This is device request authentication, not SimpleX E2EE. It does not protect against a compromised WordPress origin serving malicious JavaScript and does not replace WP authentication or CSRF protection.
