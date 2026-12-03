# API reference

All endpoints are under `/api` and use JSON. They authenticate with the session cookie. Any request that changes data (anything other than GET) must also send the `x-csrf-token` header, using the value returned by `/auth/login` or `/auth/me`. Errors come back as `{ "error": "message for the user" }`.

## Auth
| Method | Path | Who | Notes |
|---|---|---|---|
| POST | `/auth/login` | anyone | `{email, password}` → `{csrf}` or `{mfaRequired: true}` |
| POST | `/auth/mfa/verify` | pending MFA | `{code}` |
| POST | `/auth/logout` | signed in | |
| GET | `/auth/me` | signed in | user, agency, csrf, idle timeout, dispatch radius |
| POST | `/auth/password` | signed in | `{current, next}`; signs out other devices |
| POST | `/auth/mfa/setup` · `/auth/mfa/enable` · `/auth/mfa/disable` | signed in | TOTP enrolment |
| GET | `/auth/demo` | anyone | demo accounts (empty in production) |

## People
| Method | Path | Who | Notes |
|---|---|---|---|
| GET | `/users?role=&q=` | all | Admins get the full agency. Others get staff plus their care team. |
| GET | `/users/:id` | all | Detail depends on the relationship (minimum necessary) |
| POST | `/users` | admin | Create a client, aide or staff member → `{id, tempPassword}` |
| PUT | `/users/:id` | admin or self | Self can edit contact fields and language only |
| POST | `/users/:id/status` | admin | `{action: disable|enable|unlock}` |
| POST | `/users/:id/reset-password` | admin | → `{tempPassword}` |
| DELETE | `/users/:id` | admin | Removes access and releases future shifts. Records are retained. |
| POST/GET | `/users/:id/photo` | admin or self / authorized viewers | multipart `photo` (JPG, PNG or WebP, ≤ 5 MB) |

## Shifts and dispatch
| Method | Path | Who | Notes |
|---|---|---|---|
| GET | `/shifts?from&to&aideId&clientId&hideCancelled` | all | Each role sees only its own shifts |
| GET | `/shifts/open` | all | Aides: shifts within the radius, with distance and a `conflict` flag |
| GET | `/shifts/requests` · `/shifts/campaigns/active` | admin | |
| GET | `/shifts/:id` | involved / admin | Admins also get history, the call-out and ranked candidates |
| POST | `/shifts` | admin, client | Admin: create, with an optional aide and `repeat_weeks`. Client: creates a request. |
| PUT | `/shifts/:id` | admin | Change time, care type or notes |
| POST | `/shifts/:id/approve` · `/decline` | admin | Client requests |
| POST | `/shifts/:id/assign` · `/unassign` | admin | Assign or reassign. Unassigning reopens the shift and notifies the radius. |
| POST | `/shifts/:id/cancel` | admin, client, aide | Aide = **call-off**, which reopens the shift, notifies the radius and starts the cascade |
| POST | `/shifts/:id/claim` | aide | Take an open shift |
| POST | `/shifts/:id/callout` · `/stop-calls` | admin | Start or stop the phone cascade by hand |
| POST | `/shifts/calls/:attemptId/respond` | aide | `{accept: boolean}` |

## Messages, notifications, misc
| Method | Path | Notes |
|---|---|---|
| GET | `/messages?box=inbox|sent` · `/messages/:id` · `/messages/unread-count` · `/messages/recipients` | Opening `/messages/:id` returns the whole thread and marks it read |
| POST | `/messages` | `{recipient_id, subject?, body, parent_id?}` |
| DELETE | `/messages/:id` | Removes the message from your own mailbox only |
| GET | `/notifications` · POST `/notifications/read` | |
| GET | `/events` | Server-Sent Events: `notification`, `incoming_call`, `call_ended`, `campaign`, `schedule_changed`, `open_shifts_changed`, `mail`, `session_expired` |
| GET | `/translate/languages` · POST `/translate` | `{text, target}` |
| GET | `/dashboard` · `/audit` | admin |
| GET | `/health` | Load balancer check (database and Redis) |
| POST | `/telephony/voice/:id` · `/gather/:id` · `/status/:id` | Twilio webhooks (signature verified) |
