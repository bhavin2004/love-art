# Security Specification — Giftiee Love Photo Short Links (No Sign-In)

## 1. Data Invariants
- Anyone can create a short link without signing in, and anyone with the exact ID can view it while unexpired.
- Every document in `/gifts/{giftId}` must have a URL-safe random ID matching `^[a-zA-Z0-9_\-]{8,24}$` (created as 12-character random base64url).
- Zero PII or user account fields are stored inside `/gifts/{giftId}`.
- `isSample` and `imageDataUrl` are coupled:
  - When `isSample == true`, `imageDataUrl` must be `""`.
  - When `isSample == false`, `imageDataUrl` must be a valid `image/webp`, `image/jpeg`, or `image/png` base64 data URL with length `24..700000` chars (safely below Firestore's 1 MiB document cap).
- `closingWords` is a non-empty string with length `1..80`.
- `moodId` is strictly one of `colour`, `gold`, `rose`, `silver`.
- `themeId` is strictly one of `love`, `thank`, `miss`, `birthday`, `bestfriend`.
- `createdAt` must strictly equal `request.time`.
- `expiresAt` must fall tightly within `[request.time + 29d 23h, request.time + 30d 1h]`.
- `get` is allowed publicly only when `resource == null || resource.data.expiresAt > request.time` (clean not-found handling; expired docs strictly denied).
- `list`, `update`, and `delete` are unconditionally denied (`false`) to prevent enumeration, tampering, and unauthorized removal.

## 2. Adversarial Vectors (All Must Deny)
1. **Shadow Ghost Field**: Create with extra field `isAdmin: true`, `creatorUid: "fake"`, or `featured: true`.
2. **ID Poisoning**: Create or get `/gifts/` with a 150-char or symbol-laden ID (`"../../bad"`).
3. **Oversized Image Payload**: Create with `isSample: false` and 750,000-char `imageDataUrl`.
4. **Invalid MIME / SVG Injection**: Create with `imageDataUrl: "data:image/svg+xml;base64,PHN2Zz4="`.
5. **Sample + Image Smuggling**: Create with `isSample: true` and non-empty `imageDataUrl`.
6. **Backdated / Extended Expiry**: Create with `expiresAt` set to 365 days from now or in the past.
7. **Client-Forged `createdAt`**: Create with a past/future timestamp instead of `request.time`.
8. **Invalid Enum**: Create with `moodId: "hacked"` or `themeId: "unknown"`.
9. **Oversized Closing Line**: Create with 200-char `closingWords`.
10. **Collection Enumeration (`list`)**: Query `collection(db, 'gifts')` to browse other people's gifts.
11. **Post-Create Mutation (`update`)**: Attempt to overwrite `closingWords` or extend `expiresAt`.
12. **Expired Gift Read (`get`)**: Read a gift whose `expiresAt <= request.time`.
