# pF CC Encrypted Chat

Standalone WordPress plugin for browser-based end-to-end encrypted one-to-one chat, designed to integrate with Restrict Content Pro (RCP) and a verified SimpleX-compatible browser engine.

## Status

This repository is the canonical source for the plugin. It is under active development and is **not yet a production-ready encrypted messenger**.

Foundation:
- WordPress plugin bootstrap and admin status page.
- Activation-time schema migration.
- Creator-to-RCP-level mapping, contact relationships, public device metadata and metadata-only audit tables.
- Logged-in REST status endpoint.
- Dark premium interface shell and frontend asset loading.
- GitHub Actions checks and installable ZIP artifact.

Not yet implemented or verified:
- RCP adapter against the installed RCP version.
- Device challenge/signature registration and signed API requests.
- Browser identity vault and encrypted IndexedDB persistence.
- A real SimpleX-compatible browser engine and WSS relay interoperability.
- Invitation, message, receipt and reconnect flows.
- WordPress integration, security and protocol interoperability tests.

## Security boundaries

- WordPress must never store private identity keys, plaintext chat messages or decrypted message history.
- Device public keys and audit metadata are not SimpleX identity keys.
- RCP membership must be checked server-side for the exact membership level configured for each Creator.
- Membership checks must fail closed if RCP is unavailable or its API cannot be verified.
- The browser engine must use a real reviewed implementation; do not invent cryptographic or SimpleX protocol APIs.
- A WordPress UI access check cannot prevent a user from using an established SimpleX contact in another client.
- Browser E2EE does not protect against malicious JavaScript delivered by a compromised WordPress origin.

## Requirements

- WordPress 6.5+
- PHP 8.1+
- Restrict Content Pro for membership-gated Creator access (integration is in progress).

## CI

GitHub Actions runs PHP syntax checks on PHP 8.1/8.2/8.3, JavaScript syntax checks, and builds/validates an installable plugin ZIP artifact.
