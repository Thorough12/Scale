# Architecture

```mermaid
flowchart LR
  B[Browser<br/>React SPA] -- HTTPS --> N[nginx<br/>static + /api proxy]
  N --> A1[API instance]
  N --> A2[API instance]
  A1 & A2 --> PG[(PostgreSQL)]
  A1 & A2 <--> R[(Redis<br/>queues + pub/sub + rate limits)]
  W[Worker<br/>BullMQ] <--> R
  W --> PG
  W --> T[Twilio<br/>SMS + voice]
  T -- signed webhooks --> N
  A1 --> X[Translation API]
  A1 --> G[Geocoder]
```

- **Stateless API.** Sessions live in PostgreSQL, and rate limits and live-event fan-out live in Redis. Any number of API instances can run behind the load balancer.
- **Live updates.** Each browser holds one Server-Sent Events stream (`/api/events`). Any process, API or worker, publishes events to Redis channel `hearth:user:<id>`, and every API instance forwards them to its own connected browsers. The React app uses these events to refresh the affected TanStack Query caches.
- **Worker.** The worker runs ring timeouts as BullMQ delayed jobs, which survive restarts, and handles outbound SMS and voice calls with retries. A sweep every 30 seconds closes calls that are stuck ringing and restarts call-outs that have stalled, in case Redis loses data.

## Call-out cascade

```mermaid
sequenceDiagram
  participant Aide as Aide (calls off)
  participant API
  participant DB as PostgreSQL
  participant Q as BullMQ
  participant Next as Nearest free aide
  Aide->>API: POST /shifts/:id/cancel
  API->>DB: shift → open, record event
  API-->>Next: notifications + SMS to every free aide ≤ 10 mi
  API->>DB: create campaign + ranked attempts (nearest first)
  API->>DB: attempt #1 → ringing (advisory lock per campaign)
  API-->>Next: SSE incoming_call (+ Twilio voice)
  API->>Q: delayed job call-timeout (CALL_RING_SECONDS)
  alt accepts
    Next->>API: respond(accept) / press 1
    API->>DB: assign (row lock on shift + advisory lock on aide)
    API->>Q: remove timer; stop other attempts
  else declines / no answer
    Q->>API: timeout → attempt no_answer → ring #2
  end
```

## Concurrency guarantees
| Risk | Protection |
|---|---|
| Two aides accept or claim the same shift | `SELECT … FOR UPDATE` on the shift row inside the assignment transaction. The second request gets 409. |
| One aide double-booked by two simultaneous assignments | `pg_advisory_xact_lock(1, aideId)` around the overlap check and update |
| Timer and decline both advancing a call-out | `pg_advisory_xact_lock(2, campaignId)`, plus a conditional update (`WHERE status='ringing'`) so each call ends only once |
| Audit chain forks under concurrent writers | `pg_advisory_xact_lock` serialises writes to the audit log |
| State changes racing on stale data | Conditional updates (`WHERE status IN …`) on cancel, call-off, approve and decline |

## Data model
`agencies` · `users` (role: admin, aide or client; encrypted `phi_enc`) · `sessions` · `shifts` (+ `shift_events` history) · `call_campaigns` / `call_attempts` · `notifications` · `messages` (encrypted subject and body) · `audit_log` (append-only, hash-chained).

Every query is scoped by `agency_id`, so one deployment can host several agencies.

## Scaling notes
- Photos are stored on a local volume (`UPLOAD_DIR`). For multi-node deployments, mount shared storage or replace `routes/users.ts` photo I/O with S3 using SSE-KMS.
- Geocoding runs when an address is saved. Distances are calculated in the application, which is fine for agencies with thousands of aides. For much larger tenants, add PostGIS and an index on location.
