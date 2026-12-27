# Firestore Security Specification (`security_spec.md`)

## 1. Data Invariants
1. **Owner & Verified Identity**: Every user-owned record (`/documents`, `/drafts`, `/codeReviews`, `/systemLogs`, `/users`) requires `request.auth != null && request.auth.token.email_verified == true`, and incoming `userId`/`uid` must match `request.auth.uid`.
2. **Immutable Original Document**: Once an `OfficeDocument` is created, `id`, `userId`, `originalContent`, and `createdAt` are immutable.
3. **Subcollection Master Gate**: `mistakes` and `improvements` under `/documents/{docId}` verify parent document existence (`exists(...)`) and ownership (`get(...).data.userId == request.auth.uid`).
4. **PII Isolation**: `/users/{userId}` restricts `get` to owner or verified Admin (`vedantrayarikar@gmail.com` or `/admins/{uid}`), and restricts `list` strictly to verified Admins.
5. **No Self-Escalation**: Standard users cannot write `role: 'admin'` or mutate their `role`/`status` fields, and cannot list or read `/systemLogs`.
6. **Temporal Integrity & Bounded Arrays/Strings**: All `createdAt`, `updatedAt`, `lastActiveAt`, and `grantedAt` timestamps equal `request.time`; every string and list has explicit upper bounds.

## 2. Adversarial "Dirty Dozen" Attack Payloads
1. Unauthenticated read/write to `/documents/doc1` -> `PERMISSION_DENIED`.
2. Unverified email spoof (`email: 'vedantrayarikar@gmail.com', email_verified: false`) -> `PERMISSION_DENIED`.
3. Self-escalation on `/users/{uid}` creation (`role: 'admin'`) by non-admin -> `PERMISSION_DENIED`.
4. Shadow update on `/documents/{docId}` injecting unexpected field (`isAdminApproved: true`) -> `PERMISSION_DENIED`.
5. Overwriting `originalContent` on `/documents/{docId}` update -> `PERMISSION_DENIED`.
6. Forging `userId` to another user's UID when creating `/documents/{docId}` -> `PERMISSION_DENIED`.
7. Cross-user `list` query on `/documents` without owner scope -> `PERMISSION_DENIED`.
8. Non-admin `list` on `/users` or `/systemLogs` -> `PERMISSION_DENIED`.
9. Malicious 1.5KB document ID string poisoning -> `PERMISSION_DENIED` (`isValidId`).
10. Orphaned mistake creation under non-existent or unowned `/documents/fakeDoc/mistakes/m1` -> `PERMISSION_DENIED`.
11. Client-forged past/future `createdAt` timestamp instead of `request.time` -> `PERMISSION_DENIED`.
12. Unbounded string (>350KB) or oversized array injection -> `PERMISSION_DENIED`.
