# Signed browser-device requests

Version 0.12.0 enforces signed browser-device requests on the following state-changing routes:

- `POST /wp-json/pfcc/v1/creator-applications`
- `POST /wp-json/pfcc/v1/contacts`
- `POST /wp-json/pfcc/v1/contacts/{id}/transition`

## Canonical request v1

The browser signs UTF-8 bytes of six newline-separated fields:

1. `PFCC1` domain separator
2. Uppercase HTTP method
3. Exact WordPress REST route returned by `WP_REST_Request::get_route()`, including namespace, without query string or fragment (for example `/pfcc/v1/contacts`)
4. Unix timestamp in seconds
5. Cryptographically random 24-byte base64url nonce (exactly 32 unpadded base64url characters; the server rejects other lengths)
6. Base64url SHA-256 digest of the exact HTTP request body bytes; an empty body uses the SHA-256 digest of zero bytes

ECDSA P-256 / SHA-256 signature is base64url-encoded 64-byte IEEE-P1363. Headers: `X-PFCC-Device`, `X-PFCC-Timestamp`, `X-PFCC-Nonce`, `X-PFCC-Body-SHA256`, `X-PFCC-Signature`.

The server verifies WordPress login, active device ownership by the current user, a five-minute timestamp window, exactly 24 decoded nonce bytes, exact raw-body digest and ECDSA signature. It inserts the nonce into a table with a unique (device_id, nonce_value) key after signature verification and before the REST handler runs. A duplicate insert is rejected, including concurrent replay attempts. A daily WP-Cron task removes expired nonce rows.

## Browser behavior

For each protected mutation, the UI asks for the local vault passphrase, verifies the local vault check record, chooses a private-key record whose device UUID is also active for the current WordPress account, signs the exact serialized JSON body and sends it with the normal WordPress REST nonce. The passphrase is not retained by the request helper.

## Remaining scope and threat model

Device inventory, enrollment, revocation and read-only endpoints still use WordPress cookie authentication and REST nonces; they are not yet signed. The signature is an additional layer, not a replacement for WordPress authentication or CSRF protection. It does not protect against a compromised WordPress origin serving malicious JavaScript, and it is not SimpleX end-to-end encryption. Full WordPress/RCP integration testing and independent security review remain outstanding.
