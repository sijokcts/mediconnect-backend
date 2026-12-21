# MediConnect Missed Appointment Recovery System

## 1. Feature overview and clinical objective

The Missed Appointment Recovery System detects appointments that were not
attended, then supports safe, timely follow-up and rebooking. Its clinical
objective is to reduce care delays caused by missed visits and help patients
resume needed care.

The system:

- Detects an appointment as a no-show only after its scheduled end time has
  passed and it remains in `scheduled` status.
- Offers an outreach and recovery window of seven calendar days after the
  no-show is recorded.
- Tracks outreach, rebooking, attendance, and expiry.
- Surfaces configurable care-gap alerts and repeat no-show signals for
  authorized staff.
- Records an auditable event for every access and state transition.
- Avoids contacting patients unless the clinic has an appropriate consent and
  permitted contact channel.

This feature does not determine clinical urgency, diagnose a condition, or
replace clinic staff judgment. A care-gap alert is a prompt for clinical review,
not a clinical decision.

## 2. Data model

### Appointment entity

Implement an `Appointment` Mongoose model. Store timestamps as BSON dates in
UTC; serialize API timestamps as ISO 8601 UTC strings ending in `Z`.

| Field | Type | Required | Rules |
|---|---|---:|---|
| `patientId` | ObjectId | Yes | Reference to the patient record. Sensitive identifier; never log raw. |
| `providerId` | ObjectId | Yes | Reference to the assigned clinician/provider. |
| `clinicId` | ObjectId | Yes | Tenant boundary derived from verified JWT context where applicable. |
| `scheduledStart` | Date | Yes | UTC start; must be before `scheduledEnd`. |
| `scheduledEnd` | Date | Yes | UTC end; must be after `scheduledStart`. |
| `appointmentType` | Enum | Yes | `in-person` or `telehealth`. |
| `status` | Enum | Yes | `scheduled`, `attended`, `no-show`, `cancelled`, or `recovered`. |
| `noShowAt` | Date or null | No | UTC time the no-show transition was committed. |
| `recoveryOutreachAt` | Date or null | No | UTC time first permitted recovery outreach was recorded. |
| `rebookedAppointmentId` | ObjectId or null | No | Appointment created for this recovery; must belong to the same patient and clinic. |
| `recoveryStatus` | Enum | Yes | `pending`, `outreached`, `rebooked`, `attended`, or `expired`. |
| `version` | Number | Yes | Optimistic concurrency version; increment on each successful state mutation. |
| `cancelledAt` | Date or null | No | UTC cancellation time. |
| `cancellationReasonCode` | Enum/string or null | No | Allowlisted non-free-text reason code; never store outreach or audit PHI here. |
| `createdAt`, `updatedAt` | Date | Yes | Mongoose timestamps, in UTC. |

Use schema-level validation for enumerated values and time ordering. Patient
names, contact details, appointment times, appointment type, provider/patient
associations, and any free-text reason are PHI or sensitive healthcare
information. Do not copy these values into logs, metrics, tracing attributes, or
audit payloads.

### Cancellation and state rules

- A valid cancellation updates the appointment to `cancelled` and sets
  `cancelledAt`. It must never be treated as a no-show by the scan.
- Cancellation is allowed before `scheduledStart`, subject to a configurable
  clinic cancellation cutoff (`cancellationCutoffMinutes`). After the cutoff,
  require an authorized staff override and record the override in audit.
- A cancellation received after no-show detection does not erase the no-show
  history. It must not move `no-show` back to `scheduled`; an authorized
  correction uses a dedicated audited correction workflow.
- Only `scheduled` appointments are eligible for detection. `attended`,
  `cancelled`, `no-show`, and `recovered` are not detection candidates.
- A recovery appointment is a new appointment linked by
  `rebookedAppointmentId`; do not overwrite the original schedule.
- State changes use optimistic locking: update only when the stored `version`
  matches the version read, then increment it. A conflict is retried only when
  the operation is safe and idempotent; otherwise return a conflict response.
- Update status and recovery status consistently in one repository-level atomic
  operation. Where multiple documents must change, use a MongoDB transaction
  when supported; never mark a recovery complete before its dependent write
  commits.

## 3. Database indexes

Declare at least two Mongoose database indexes for every queried model. The
following indexes are required for `Appointment`; document each index's fields,
type, and supported query:

| Fields | Index type | Exact supported query |
|---|---|---|
| `{ clinicId: 1, status: 1, scheduledEnd: 1, _id: 1 }` | Compound B-tree | No-show scan: find clinic-scoped appointments with `status: scheduled` and `scheduledEnd <= scanTime`, ordered by `scheduledEnd, _id` and continued using a cursor. |
| `{ clinicId: 1, patientId: 1, noShowAt: -1, _id: -1 }` | Compound B-tree | Repeat no-show count for one patient in a clinic during a 90-day range; stable ordering for patient history. |
| `{ clinicId: 1, recoveryStatus: 1, noShowAt: -1, _id: -1 }` | Compound B-tree | Recovery queue/analytics scoped by clinic and recovery status, ordered by no-show time and ID. |
| `{ clinicId: 1, patientId: 1, scheduledStart: -1, _id: -1 }` | Compound B-tree | Patient's recent and future appointments within a clinic, including rebooking validation. |

If a partial index is used for the scan (for example
`{ status: 'scheduled' }`), document its partial filter expression and prove the
repository scan always includes that predicate. Avoid redundant indexes unless
query measurements justify them. Indexes do not replace tenant authorization.

## 4. NoShowDetectionService

### Detection rule

An appointment becomes a no-show only when all of the following are true at
the time of an atomic conditional update:

1. `scheduledEnd <= scanTime` (UTC).
2. `status === 'scheduled'`.
3. It is not validly cancelled and is not otherwise excluded by an approved
   clinic rule.
4. The stored `version` still matches the version read for the candidate.

The repository update must re-check the eligibility predicates so a concurrent
attendance or cancellation cannot be overwritten by the scan. Use one
idempotent transition, setting `status: no-show`, `noShowAt`,
`recoveryStatus: pending`, and incrementing `version`. Never flag valid
cancellations.

### Batch scan behavior

- `batchSize` is configurable through validated service configuration, with a
  conservative default and a strict maximum.
- Use a stable cursor over `(scheduledEnd, _id)`. Do not use page, offset,
  `skip`, or `$skip`.
- Persist the last successfully completed cursor for each scan job/scope.
- Read one bounded batch, process and commit that batch independently, then
  persist its cursor checkpoint. A later batch failure must not roll back
  earlier committed batches.
- Cursor progress must not move past a failed/uncommitted batch.
- A restart resumes from the last committed cursor. Retrying a batch must be
  idempotent and must not emit duplicate outreach or duplicate state
  transitions.
- Use bounded retry with backoff for transient database failures. Surface
  permanent failures in job status and structured operational logs without
  patient identifiers or PHI.
- Concurrent scans must coordinate with a lease or equivalent job lock, or
  rely on conditional versioned updates and idempotency keys so they cannot
  duplicate effects.
- Run all scan queries with `clinicId` from a verified authorized context or
  an explicitly privileged all-clinic job identity. A public request must
  never select an arbitrary tenant.

### Repeat no-shows and care-gap alerts

- Identify chronic/repeat no-show candidates when the patient has **more than
  two** no-shows in the preceding rolling 90 days (at least three).
- Count only committed no-show events in the same clinic and time window.
- Create or refresh a care-gap alert for authorized clinical staff. Keep alert
  details minimum-necessary and link to the patient through an access-controlled
  reference.
- Alert creation must be idempotent and audited. Alerts prompt clinician
  review; they do not automatically change treatment or urgency.

## 5. RecoveryTrackingService

- The recovery window is seven calendar days from `noShowAt`, evaluated using
  UTC and a documented clinic timezone only when product rules explicitly
  require local-calendar interpretation.
- `pending` may transition to `outreached`, `rebooked`, `attended`, or
  `expired` according to permitted workflow transitions.
- `outreached` records that an allowed outreach attempt was initiated; record
  outcome separately if delivery status is needed. Do not infer patient
  consent from delivery.
- A rebooked appointment must match the original `patientId` and `clinicId`,
  be a valid future appointment, and be authorized for the patient/provider.
  Update the original's `rebookedAppointmentId` and recovery state atomically
  with creation/linking as supported by transaction policy.
- Mark recovery `attended` only after the rebooked appointment is confirmed
  attended. Otherwise, when the seven-day window passes without recovery,
  transition to `expired`.
- Audit every successful, denied, failed, and conflicting state transition.
  Audit payloads must not contain PHI or raw patient/appointment identifiers.
- Enforce BOLA for every appointment/recovery fetch and mutation. Patients may
  access only their own linked records; clinicians/staff must have an allowed
  role and matching `clinicId`. Admin access follows explicit policy. Return
  HTTP `403` with a machine-readable code for unauthorized object access,
  without revealing whether another tenant's object exists.
- Require optimistic concurrency (`version`) for state transitions to prevent
  races between scans, staff actions, cancellation, and recovery updates.

## 6. API specifications

All endpoints require a verified JWT unless explicitly documented otherwise.
Pin JWT verification to `HS256` or `RS256`, reject `alg: none`, and validate
signature, issuer, audience, `exp`, `iat`, and `nbf`. Claims must include subject,
role, and clinic context. Use Zod strict schemas for all route params, query
strings, and write bodies. Never forward raw `req.body` to a model or repository.

### `POST /scan/no-shows`

- Admin-only operation. Require an authenticated admin role and appropriate
  tenant/global scan scope.
- Request body is a strict DTO; permit only approved scan options such as
  `batchSize` and an opaque resume cursor. Enforce configured bounds. Do not
  accept caller-supplied arbitrary `clinicId` to widen scope.
- Respond `202 Accepted` with a job identifier, current state, and
  non-sensitive progress metadata. Do not block on an unbounded full scan.
- Non-admin requests return `403` with a stable machine-readable code, such as
  `ADMIN_REQUIRED`.
- Invalid/missing credentials return `401` with a machine-readable auth code.
- Repeated submissions use an idempotency key or active-job detection to avoid
  duplicate scan side effects.

### `GET /appointments/:id/recovery`

- Validate `id` as an ObjectId-shaped identifier before lookup.
- Repository lookup is scoped by `clinicId` from the verified JWT. Service must
  enforce patient ownership or authorized clinician/staff role and matching
  clinic before returning recovery data.
- Unauthorized access returns `403` with `FORBIDDEN_RESOURCE` (or the
  repository-standard BOLA code) and no existence-confirming details.
- Successful reads produce an audit entry. The response includes only
  minimum-necessary recovery state, timestamps, and allowed relationship
  references; do not expose internal audit data or unrelated PHI.

### `GET /analytics/no-shows`

- Admin-only; non-admin receives `403` with `ADMIN_REQUIRED`.
- Require a bounded `limit` and optional opaque `cursor`. Do not accept `page`,
  `skip`, or `offset`; never use MongoDB `.skip()` or `$skip`.
- Scope results to the authorized `clinicId`, unless a specifically authorized
  global administrator path is defined and audited.
- Use stable indexed ordering and cursor predicates. Response shape:

  ```json
  {
    "items": [],
    "nextCursor": null,
    "hasMore": false
  }
  ```

- Cursors must be opaque, integrity-protected, and contain no PHI or raw
  database identifiers exposed to the client.
- Analytics are aggregate/minimum-necessary data. Suppress small groups or
  sensitive breakdowns when disclosure risk requires it.
- Audit the analytics access without recording filters that contain PHI.

## 7. Batch processing contract

1. Validate job configuration and establish authorized clinic scope.
2. Acquire or renew a job lease/idempotency record.
3. Load the last committed cursor; use a fixed `scanTime` for the job so
   candidates do not shift between batches.
4. Fetch at most `batchSize` eligible records after the cursor, sorted by
   `(scheduledEnd, _id)`.
5. For each candidate, conditionally transition using current status and
   version. Treat an already transitioned record as an idempotent no-op.
6. Commit candidate state and its audit event consistently. If a durable audit
   sink cannot participate in the database transaction, use an outbox written
   in the same transaction and deliver it reliably.
7. After the batch is fully committed, persist its last cursor and progress.
8. Continue until no candidates remain; release the lease and mark the job
   complete.
9. On failure, retain the previous committed cursor, record sanitized failure
   state, release or expire the lease safely, and resume from that cursor on
   retry.

One patient's invalid state must not roll back unrelated appointments already
committed in a different batch. Within a batch, choose and document whether
updates are per-record atomic or transactional; in either case, cursor progress
must reflect only fully committed work.

## 8. Edge cases and validation

- `scheduledEnd` exactly equal to `scanTime` is eligible (`<=`).
- Future appointments and appointments whose end time has not passed are not
  candidates.
- A valid cancellation is excluded even if its scheduled end has passed.
- Concurrent cancellation, attendance, scan, or staff correction must resolve
  through conditional updates and version checks; never overwrite a newer state.
- Duplicate scan requests and retry delivery must not cause duplicate state
  transitions, alerts, or outreach.
- Daylight-saving changes do not alter stored UTC instants; apply clinic
  timezone only to user-facing presentation or an explicitly approved local-day
  rule.
- Reject invalid ObjectIds, unknown DTO fields, invalid enum values, malformed
  cursors, negative/zero/oversized limits, invalid times, and
  `scheduledStart >= scheduledEnd`.
- Reject a rebooked appointment for a different patient or clinic, a past
  appointment, or an appointment in a disallowed terminal state.
- A missing patient/contact channel, revoked consent, opt-out, or failed
  notification must not block no-show recording. Record a sanitized outcome and
  allow authorized staff follow-up.
- Database and notification failures must not produce success-shaped responses.
  Return stable machine-readable error codes and avoid exposing internal details.
- All list and scan access patterns must use stable indexed cursors with
  bounded limits; no `page`, `skip`, or `offset`.

## 9. External dependencies and module relationships

- **Notifications:** Depend on a notification interface for SMS/push. Unit and
  integration tests must mock it; production delivery is opt-in and governed by
  consent, configuration, and idempotency policy. Never send real messages in
  tests.
- **Audit:** Depend on the centralized audit service or durable audit outbox.
  Use structured Pino operational logs separately. Audit records include actor,
  role, clinic context, action, resource type, opaque resource reference,
  timestamp, outcome, and request/correlation ID, with no PHI/raw patient IDs.
- **Patient records:** Resolve patient authorization and patient relationships
  through the existing [Patient module](./src/patients/). Do not duplicate its
  model or bypass its service/repository authorization contract. Patient
  identifiers remain sensitive.
- **Database:** Use Mongoose models and repositories for all MongoDB access.
  Services must not import Mongoose; repositories own database queries.
- **Configuration:** Validate environment and job configuration at startup.
  Keep secrets outside source control and use approved secret management.

## 10. Compliance, PHI, audit, and outreach consent

- Treat `patientId`, appointment details, provider association, scheduled
  times, appointment type, no-show/recovery status, care-gap state, contact
  information, and outreach outcome as sensitive PHI or healthcare information.
- Do not put PHI, patient identifiers, appointment IDs, raw JWTs, contact
  details, notification body content, or free-text clinical data in application
  logs, metrics, traces, or audit payloads.
- Use least privilege, minimum necessary access, encryption in transit and at
  rest, access-controlled storage, retention controls, and auditable
  administrative operations.
- Audit every data access and every state transition, including reads,
  analytics, denied/failed access, scan outcomes, outreach initiation, rebooking,
  attendance, expiry, cancellation override, and correction.
- Audit records must use opaque, access-controlled resource references and
  correlation IDs. Do not use a raw or reversibly exposed patient identifier.
- Before outreach, check recorded consent, preferred/allowed channel,
  communication preferences, opt-out status, clinic policy, and applicable
  legal requirements. The system must not assume consent from an existing phone
  number or previous contact.
- Notifications must be minimum-necessary, avoid sensitive clinical details,
  and use approved message templates. Log delivery status without logging
  message content or contact destination.
- Retention and deletion of appointment, audit, and outreach data must follow
  the organization's approved retention schedule and applicable law; do not
  hard-delete patient data through this feature.

## 11. Assumptions and open questions for product/clinical teams

### Assumptions

- A no-show is determined from appointment end time and current persisted status;
  attendance/cancellation data is authoritative when present.
- The seven-day recovery period begins at `noShowAt`.
- “More than two no-shows in 90 days” means at least three committed no-show
  events in a rolling 90-day period.
- `admin` is the only role allowed to initiate scans and view analytics unless
  product defines narrower clinic-admin roles.
- A rebooked appointment is a new appointment in the same clinic for the same
  patient.
- Notifications are disabled by default in non-production and mocked in tests.
- Scan state, audit outbox, and job checkpoints are durable and restart-safe.

### Open questions

1. Is the seven-day period measured as exactly 168 hours or as seven clinic-local
   calendar days?
2. What is the default and maximum `batchSize`, and who may override it?
3. What clinic-specific cancellation cutoff applies, and can it vary by
   appointment type/provider?
4. Which roles count as authorized `staff`, and what access can they have
   outside their assigned clinic?
5. Should a clinic admin scan only their clinic, while a global admin may scan
   multiple clinics? What approvals and audit controls are required?
6. What constitutes a valid attendance signal, and may clinicians correct a
   no-show after detection?
7. Which care gaps merit alerts, how are alerts prioritized, and who owns
   follow-up?
8. Which notification channels/templates are approved, what consent evidence
   must be stored, and what are contact quiet hours and retry limits?
9. Should outreach be initiated automatically or require staff review for each
   patient?
10. What small-cell suppression threshold and analytics retention policy are
    required?
11. What audit retention, outbox delivery, and incident-recovery objectives
    apply?
12. Which MongoDB deployment topology is guaranteed for transactions and
    durable job leases?
