# Emomo Privacy Policy

## Current CLI & Hosted Cloud Service

Last updated: 2026-12-21

This section applies to the current Emomo CLI and hosted cloud search/image services (`api.timmyagentic.si` and `images.timmyagentic.si`). The live website and email-login account service (`emomo.timmyagentic.si`) are maintained separately; see [website maintenance](../website/README.md).

### Hosted Cloud Usage Aggregation

- **De-identified per-account aggregation**: To understand active cloud usage (DAU/WAU/MAU and search/download volume), the hosted search and original-image Workers report only minimal de-identified event metadata (`v: 1`, `kind: "search" | "download"`, UTC millisecond timestamp) over internal Durable Object RPC. Self-service accounts with multiple keys are aggregated under their account object; operator keys are aggregated separately under a fixed operator counter without operator IDs.
- **Counted requests**: Only genuine HTTP 200 responses to `POST /agent/v1/search` (including cache hits and empty results, once per request) and formal original-image `GET` HTTP 200 responses (indicating the Worker served the original-image request, not that the client saved bytes to disk) are counted. `HEAD`, other routes/methods, `doctor`, `/agent/v1/stats`, `/agent/v1/categories`, meme detail requests, authentication failures, rate limits, and errors are excluded.
- **Install self-checks included**: Successful `search` and original-image `GET` requests made during installation verification or self-checks are included in cloud request totals. These counts measure served cloud requests and are distinct from business usage intent.
- **Separate from quota counters**: Product usage aggregation is independent of per-account/per-key rate-limit and quota counters documented in [ACCESS_CONTROL](ACCESS_CONTROL.md).

### What We Do Not Collect

- **No CLI telemetry & no offline collection**: The CLI does not include telemetry. Offline-only local catalog usage is never reported or collected.
- **No content or identifying request fields in usage events**: Product usage events do not record search queries, URLs, IP addresses, access keys, original image IDs, or operator IDs, and do not trigger outbound network calls.

---

## Retired Native App (Historical)

> Historical policy for the native app retired on 2026-10-25. Retained for existing installations; this is not the policy for the current CLI, website or account service. See [retirement record](MOBILE_RETIREMENT.md) and [current product documentation](PUBLIC_RELEASE.md).

Last updated: 2026-06-03

emomo is a no-login meme search app. This policy describes the data handled by the mobile app and backend service.

## Data We Process

- Search queries: When you search, the query text is sent to the emomo backend so the service can return matching meme images.
- Technical request data: The backend may process basic request metadata such as IP address, timestamp, route, response status, and user agent for security, abuse prevention, debugging, and service reliability.
- Local search history: Recent searches are stored only on your device through local storage. You can clear this history in the app.
- Photo library access: emomo requests photo-library permission only when you choose to save a meme image.

## Data We Do Not Collect

- emomo v1 does not include user accounts.
- emomo does not sync search history across devices.
- emomo does not access contacts, location, camera, microphone, or push notifications.
- emomo does not sell personal data.
- emomo does not use third-party advertising tracking SDKs.

## Image Sharing And Saving

Sharing uses the system share sheet. Saving writes the selected meme image to your photo library after permission is granted. Copying a link writes the image URL to your clipboard.

## Retention

Search history stored in the app remains on your device until you clear it or uninstall the app. Backend operational logs, if retained, are used for service reliability and abuse prevention.

## Contact

For support or privacy questions, open an issue at:

https://github.com/timmyagentic/emomo/issues
