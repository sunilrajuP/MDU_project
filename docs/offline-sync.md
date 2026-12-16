# Surveyor offline-first sync

Scope: the **Surveyor** role (`src/features/survey/**`, plus `src/data`, `src/api`, the PWA config and a few small shared
hooks). Manager, Team Lead, Review and Create-Job behaviour is unchanged. Target backend: the real API
(`VITE_USE_MOCK_SURVEYOR_API=false`); the mock is only used inside tests.

## 1. Principles

1. **Dexie is the source of truth.** Every surveyor write is saved to IndexedDB first, then queued. The UI never waits
   for the network and never fails because of it.
2. **One outbox.** Everything that must reach the server is a record in the Dexie `outbox` table. One engine drains it.
3. **Nothing is silently dropped.** A failed record keeps its data and its place in the queue until it succeeds, is
   retried or is discarded by the surveyor.
4. **Idempotent sends.** The record id *is* the idempotency key. It is always sent as the `Idempotency-Key` header, and
   additionally as `clientRequestId` wherever the request body is an object (site information, media form field —
   suffixed `:photo` / `:markup` per part). Array bodies (answers) and body-less POSTs (submit) carry the header only.

## 2. Layers

| Layer | Files | Role |
|---|---|---|
| Service worker | `src/sw.ts`, `src/pwa/*`, `vite.config.ts`, `src/config/pwa.ts` | App shell + tile + GET caching, update prompt, Background Sync wake-up |
| Storage | `src/data/db/schema.ts` (v6), `src/data/repos/{outboxRepo,metaRepo,backendSurveyRepo,mediaRepo}.ts` | Dexie tables `outbox`, `idMap`, `meta` |
| Engine | `src/features/survey/sync/{engine,outboxRules,syncRunner,syncLock,handlers}.ts` | Ordering, retry, backoff, cross-tab lock, per-type senders |
| Client | `sync/outboxClient.ts` | `queueAnswers`, `queueFloorConfiguration`, `queueSurveyStart`, `queueSiteInfo`, `queueLocation`, `queueProgress`, `queueSubmit`, `queueMediaUpload`, `queueMarkup`, `kickSync` |
| Offline data | `sync/{offlineData,siteInfoStore,storage}.ts` | Pre-download after sign-in, site-info cache with base fingerprint, persistent-storage request |
| UX | `sync/{SyncStatusPill,SyncSheet,ConflictBanner,useSurveyorSignOut}`, `pwa/UpdatePrompt` | Status, queue sheet, conflict notice, sign-out guard, update prompt |

## 3. Outbox

`OutboxRecord`: `seq` (auto-increment, queue order), `id` (UUID = idempotency key), `userId`, `entityType`, `entityId`,
`operation`, `jobRef`, `jobId`, `payload`, `createdAt`, `updatedAt`, `attempts`, `lastError`, `lastErrorStatus`,
`status` (`pending | syncing | failed | done`), `nextAttemptAt`.

Entity types: `survey`, `answers`, `floorConfig`, `siteInfo`, `location`, `progress`, `media`, `markup`, `submit`.

**Coalescing.** Enqueueing for an entity that already has an *unsent* (`pending`) record merges into it and keeps its
`id` and `seq`. A record that is `syncing` is never merged into: the new change is queued behind it, so an in-flight
request and a newer edit are never mixed.

**Snapshot records.** `answers` and `floorConfig` carry no data of their own: the handler sends whatever is pending in
Dexie. Their payload only carries hints (`prioritySectionId` — the section whose Save button was pressed is sent
first, and sent even if nothing in it changed).

### Ordering rules (`outboxRules.ts`)

* Per-entity FIFO (an earlier record for the same entity goes first). A snapshot record that is only *backing off*
  does not hold up a newer record of the same entity: the newer one sends the full state.
* An offline `survey` start blocks every other record of that job (the real session id does not exist yet).
* `answers` wait for a queued `floorConfig` of the same job.
* `submit` waits for every earlier record of its job that is untried, in flight or **permanently failed**. A record
  that is only backing off after a transient error does not block it (the answers stay queued and sync later).
* Jobs and buildings are created by managers, so the surveyor outbox has no "job before survey" step.

### Outcomes (`engine.ts`)

| Result | Action |
|---|---|
| 2xx | `done`, purged after the pass |
| Network failure, browser offline | release without counting an attempt; stop the pass |
| Network failure, browser online | count the attempt, back off, stop the pass |
| 401 (after a *definitive* refresh failure) | release, keep data, **pause** the engine (`uploadPause`), ask the surveyor to sign in |
| 408 / 425 / 429 / 5xx | retry with backoff; `failed` after `MAX_ATTEMPTS` (8) |
| Other 4xx, incl. 409 / 412 | `failed` with the server's reason; shown in the queue sheet with Retry / Discard |

Backoff: exponential with jitter, base 2 s, cap 5 min (`backoffDelay`).

### Triggers

* After every local write (`kickSync`, immediately — coalescing keeps the queue small).
* App start, `online` event, tab becomes visible, sign-in (`MediaSyncLifecycle`).
* Service-worker Background Sync `sync` event → posts `OUTBOX_SYNC` to open windows. **Wake-up signal only; the worker
  does not drain the queue itself.** Safari / iOS has no Background Sync, so there the queue drains when the app is
  open and online.
* Manual "Sync now" in the sync sheet.

### Cross-tab safety

`withSyncLock` uses Web Locks (`mdu-outbox-sync`, `ifAvailable`); without it a 20 s localStorage lease is used. A tab
that loses the race posts a `kick` on a `BroadcastChannel` so the holder runs one more pass. On acquiring the lock the
engine calls `outboxRepo.recoverInterrupted()` (records left `syncing` by a closed tab go back to `pending`).

## 4. Offline survey start and temporary ids

A job that was never started online cannot get a server session. Opening it offline creates a local survey with a
temporary session id (`tmp:<uuid>`) and queues a `survey` record. When it succeeds the real id is stored in `idMap`
and `backendSurveyRepo.remapSession` rewrites the local record, drafts and queued media; later records resolve ids
through `outboxRepo.resolveId`.

## 5. Site information, conflicts

Site information is cached in `meta` (`siteinfo:<jobId>`) with a `baseHash` fingerprint of the server copy that was
downloaded. Surveyor edits are applied to the cache immediately and queued. The server record is replaced as a whole,
so every PUT reads the current record first and merges the change (never a stale snapshot).

**Policy: last write wins** for surveyor-owned fields. If the server fingerprint differs from the downloaded baseline
when the change is sent, the change is still sent and a banner (`ConflictBanner`, stored as `conflict:<jobRef>`) tells
the surveyor the job changed on the server. Nothing is silent.

## 6. Service worker and caching (`src/sw.ts`)

* `injectManifest`; precache of the build + `NavigationRoute` to the shell (denylist: `/api`, file-like paths).
* Map tiles: `CacheFirst`, 600 entries, 30 days, cacheable `0`/`200` only (tile `<img>` uses `crossOrigin`).
* Surveyor GETs (`swRoutes.ts`): `NetworkFirst`. **Shared** endpoints (`/api/jobs`, `/api/user/*`, `/api/auth`) are
  never cached. The API cache is keyed per URL, not per user, so `CLEAR_API_CACHES` runs on sign-out and when a
  different user signs in.
* Update flow: `registerType: 'prompt'`; `UpdatePrompt` is a non-blocking banner ("Later" / "Update now"). Nothing reloads
  until the user taps Update, and everything saved on the device (Dexie) survives the reload.
* **Kill switch:** build with `VITE_DISABLE_SW=true` — ships a self-destructing `sw.js` that unregisters itself and
  deletes its caches on clients that already have a worker.

## 7. Auth

`apiRequest(..., { preserveSession: true })` is used **only** by the outbox path. A transient failure while refreshing
the token (offline, 5xx) no longer ends the session, so a surveyor who loses signal is not logged out. A definitive 401
pauses the engine and keeps all data. Sign-out (`useSurveyorSignOut`) first tries to sync; if work is still unsynced it
asks for confirmation ("Sign out anyway"). Manager / Team Lead sign-out is unchanged.

## 8. Storage health

`storage.ts` calls `navigator.storage.persist()` once and surfaces "not persistent" / "storage almost full" (≥ 85 %).
`mediaRepo` maps quota errors to a clear message; the capture stays in memory so the surveyor can retry.

## 9. Configuration

| Variable | Effect |
|---|---|
| `VITE_DISABLE_SW=true` | Kill switch (see §6) |
| `VITE_USE_MOCK_SURVEYOR_API` | Must be `false` for real use; `true` only in tests/dev |

## 10. Running and testing

```
npm test            # scripts/test.mjs — canonicalises the Windows drive-letter cwd, then runs vitest
npm run lint
npm run build       # tsc + vite build + injectManifest
```

`scripts/test.mjs` exists because vitest fails with "failed to find the current suite" when the working directory has a
lower-case drive letter (`c:\…`); the wrapper passes the canonical path.

New suites: `outbox-engine`, `outbox-handlers`, `offline-migration`, `sync-status-pill`, `pwa-sw-routes`,
`pwa-update-prompt`. `tests/setup.ts` resets the sync runner / pause switch between tests, lets in-flight writes
settle, and keeps `Blob` references intact through fake-indexeddb's structured clone (jsdom Blobs otherwise come back
empty).

## 11. Known limits

* iOS / Safari: no Background Sync; sync happens only while the app is open.
* Background Sync only wakes a window; if no window can be opened nothing drains until the app is next used.
* `submit` is not held back by answers that are merely backing off (see §3). A flaky network can therefore submit
  before a retrying answers record lands; the answers remain queued and are sent afterwards (the server may reject
  them once the survey is submitted — they stay visible as failed in the queue sheet).
* Two devices editing the same job: last write wins, with a banner (no field-level merge).
* A hung request has no client-side timeout; a stuck run is only abandoned on reload.

## 12. Backend asks

1. Confirm the real endpoints honour **`Idempotency-Key`** and/or body **`clientRequestId`** (we send both). Without
   it, a retry after a lost response can create a duplicate (answers are idempotent by content; survey-start,
   submit and media are not).
2. Support **`updatedAt` / `If-Unmodified-Since`** (or an ETag) on `GET/PUT /api/jobs/{id}/site-information` so conflicts
   can be detected authoritatively instead of by client-side fingerprint.
3. Site information `PUT` replaces the whole record: a **PATCH** (or field-level update) would remove the read-modify-
   write race.
4. A **media endpoint for markup** (currently the marked-up copy is uploaded as a second photo with `kind=MARKUP`).
5. **Survey-start idempotency**: starting an already started job should return the existing session (200), not 409.
6. Return a stable **409/422 body** (`message`, optional `code`) so the queue sheet can show actionable reasons.
7. Token refresh: distinguish "refresh token invalid" (401/400) from transient failures with a documented status so the
   client can tell a real sign-out from an outage.
