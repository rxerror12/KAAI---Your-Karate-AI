# Security Specification — KAAI Firestore Rules

## 1. Data Invariants
1. **Default Deny**: Every unmatched path is denied (`allow read, write: if false;`).
2. **Owner-Only Isolation & PII Protection**: All user profile data (`/users/{userId}`) and tournament data (`/users/{userId}/tournaments/**`) are strictly accessible only when `request.auth != null && request.auth.uid == userId`.
3. **Verified Email for Writes**: All write operations (`create`, `update`, `delete`) require `request.auth.token.email_verified == true`.
4. **Master Gate Relational Sync**: Every subcollection document verifies its parent `/users/{userId}` / `/users/{userId}/tournaments/{tournamentId}` exists and belongs to `userId` (`ownerId == userId`).
5. **Immutable Identity & Timestamps**: `ownerId`, `uid`, `id`, and `createdAt` cannot be modified after creation. `createdAt` and `updatedAt` must equal `request.time`.
6. **Strict Keys & Size Bounds**: Every `create` verifies `hasAll` and `hasOnly` with exact allowed keys; every `update` uses `affectedKeys().hasOnly(...)` inside an action-based update gate wrapped by `isValid[Entity](incoming())`. Every string field has an explicit `.size()` bound.
7. **Path Variable Hardening**: Single-document operations validate `isValidId()` (`^[a-zA-Z0-9_\-]+$`, `size <= 128`).
8. **Secure List Queries**: Every `allow list` checks `resource.data.ownerId == request.auth.uid`.
9. **Terminal State Lock**: Frozen tournaments (`existing().frozen == true`) reject further updates except an explicit unfreeze action by the verified owner.
10. **Bounded Arrays**: `judgeScores` and `round2JudgeScores` are capped at `size() <= 7` with element type checks on index `0` when non-empty.

## 2. "Dirty Dozen" Adversarial Test Payloads
1. **Cross-User Profile Read**: User B attempts `get /users/{userA}`. Expected: `PERMISSION_DENIED`.
2. **Unverified Write**: User A with `email_verified: false` attempts `create /users/{userA}`. Expected: `PERMISSION_DENIED`.
3. **UID Spoofing on Profile Create**: User A attempts `create /users/{userA}` with `uid: "userB"`. Expected: `PERMISSION_DENIED`.
4. **Shadow Field Injection on Profile**: User A attempts `create /users/{userA}` with extra field `isAdmin: true`. Expected: `PERMISSION_DENIED`.
5. **Client-Forged Timestamp**: User A attempts `create /users/{userA}/tournaments/default` with `createdAt: "2020-01-01"`. Expected: `PERMISSION_DENIED`.
6. **ID Poisoning Attack**: User A attempts `create /users/{userA}/tournaments/bad$id!`. Expected: `PERMISSION_DENIED`.
7. **Oversized Tournament Name**: User A attempts `create /users/{userA}/tournaments/default` with 500-char `name`. Expected: `PERMISSION_DENIED`.
8. **Orphaned Athlete Write**: User A attempts `create /users/{userA}/tournaments/nonexistent/athletes/a1`. Expected: `PERMISSION_DENIED`.
9. **Owner Transfer Attack**: User A attempts `update /users/{userA}/tournaments/default` changing `ownerId` to `"userB"`. Expected: `PERMISSION_DENIED`.
10. **Value Poisoning on Update**: User A attempts `update /users/{userA}/tournaments/default` setting `athleteCount: "999"` (string). Expected: `PERMISSION_DENIED`.
11. **Unbounded Array Injection**: User A attempts `create /users/{userA}/tournaments/default/brackets/b1/poolScores/a1` with 50 items in `judgeScores`. Expected: `PERMISSION_DENIED`.
12. **Blanket List Scraping**: User B attempts `list /users/{userA}/tournaments`. Expected: `PERMISSION_DENIED`.
