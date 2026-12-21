# MediConnect Patient Records and Missed Appointment Recovery

## Summary

This change remediates the Patient Records module with Mongoose models,
repository/service/controller boundaries, strict Zod DTOs, clinic-scoped access,
audited PHI-safe operations, and patient soft deletion. It adds the missed
appointment recovery workflow, including cursor-based no-show scanning,
restart checkpoints, chronic no-show care-gap alerts, seven-day recovery
tracking, and clinic-scoped analytics. Express routes expose scan, recovery,
and analytics endpoints with JWT authentication and role/BOLA checks. Jest and
Supertest coverage includes patient, scan, recovery, JWT, and authorization
scenarios.

## AI Tool Disclosure

### Copilot features used

- **Ask:** Used to choose a follow-up action after the security review.
- **Edit:** Used for iterative file edits and implementation updates.
- **Agent:** Used for repository implementation and a delegated security review.
- **`#file`:** Used to anchor prompts to `SPEC.md`, `auth.js`, and patient files
  when requesting focused implementations or reviews.
- **`@workspace`:** Used for repository-wide analysis, instruction creation,
  route wiring, and test requests.
- **`/tests`:** Test work was requested and performed, but tests were run with
  `npm test -- --runInBand`; no literal `/tests` command was invoked in this
  session.
- **`copilot-instructions.md`:** Created and used as the repository guidance for
  layering, PHI handling, DTO validation, authorization, pagination, and testing.

### Accepted and revised output

- **Accepted after review:** The initial repository instruction file, patient
  model/service structure, appointment model, recovery service/API structure,
  and Jest/Supertest test scaffolding.
- **Revised during implementation:** Client-provided patient ownership was
  replaced with authenticated ownership; BOLA checks and `FORBIDDEN_RESOURCE`
  responses were tightened; patient IDs in audit references were changed to
  HMAC-based opaque references; scan state, lease handling, retries, encrypted
  cursors, and API error handling were added or refined. Tests were rerun after
  the changes.
- **Estimated authorship:** Approximately **90% AI-generated and 10%
  human-authored prompts/review**. This is an estimate based on this session;
  adjust it if there were manual edits outside the session.

### Instruction impact and prompt context

The repository instructions improved the output by keeping Mongoose queries in
repositories and keeping services free of Mongoose/Express imports. They also
led to strict Zod write schemas and PHI-free structured audit payloads rather
than forwarding request bodies or patient data into logs.

I used `#file` references to focus reviews and implementations on the
appointment specification and specific middleware/service files. I used
`@workspace` when a task depended on repository-wide patterns, security
instructions, and route/test wiring.

### Security note

JWT verification pins the algorithm to the configured allowlisted `HS256` or
`RS256` value, rejects `none` and unexpected algorithms, and validates
`exp`, `iat`, and `nbf`. Patient writes use strict Zod DTO whitelists; raw
`req.body` is not passed to Mongoose. Patient and appointment access checks
enforce ownership/authorized role and clinic scope, with tests for BOLA `403`.
**Known gap:** `authenticate` does not yet validate issuer and audience claims,
although the repository instructions and specification require them.

## Testing

**Command:** `npm test -- --runInBand`

**Latest verified result:** 32 tests passed across 6 Jest suites.

Coverage includes:

- Patient create/update/get/soft-delete behavior and BOLA denial.
- JWT valid token, expired token, disallowed algorithm, and `alg: none`.
- No-show eligibility after scheduled end and cancelled-appointment exclusion.
- Rolling 90-day chronic no-show threshold and care-gap notification.
- Recovery rebooking, attendance, and expiry after seven days.
- Cursor/analytics response shape and rejection of page-based pagination.
- Mock notification/coordinator integrations.
- Cross-patient recovery request returns `403 FORBIDDEN_RESOURCE`.
- Patient-role scan request returns `403` with `{ "code": "ADMIN_REQUIRED" }`.

### Known test gaps

- Most service and API paths use mock repositories; no MongoDB integration suite
  or `mongodb-memory-server` validation is included.
- The production SMS/push and coordinator integrations are not implemented or
  tested; the current tests use mocks.
- Issuer/audience JWT validation is not implemented or covered.
- No multi-process test exercises scan lease contention, a worker crash, or
  recovery from a persisted checkpoint against a live MongoDB instance.

## Risks & Trade-offs

- **Analytics privacy vs. detail:** Analytics group by UTC day and recovery
  status and suppress groups smaller than five. This reduces small-cell
  disclosure risk but prevents detailed low-volume clinic reporting.
- The scan endpoint currently starts work with in-process `setImmediate` after
  returning `202`. `ScanState` stores cursor checkpoints, but a durable queue
  and worker deployment are still needed to reliably execute accepted jobs
  across process restarts and multiple instances.
- Real notification/coordinator adapters must be injected before production
  deployment. Their consent checks, delivery idempotency, and retry behavior
  need integration verification.
- PHI-safe audit entries are emitted through Pino with HMAC references. A
  durable, access-controlled audit sink/outbox and retention policy still need
  deployment-level confirmation.

## Self-review checklist

The workspace contains `PROMPTS.md` and `.github/copilot-instructions.md`, but
no separate SBA guide/checklist file was found. This checklist carries forward
all 12 required areas from those repository instructions; compare against any
external SBA handout before submission.

- [x] **Technology stack:** Node.js, Express, Mongoose/MongoDB, Zod, Pino, JWT,
  Jest, and Supertest are declared/used.
- [x] **Architecture:** Model -> repository -> service -> controller separation
  is used; services do not import Mongoose; repositories own database access.
- [x] **Coding standards:** Naming conventions and JSDoc on public service
  methods are applied; structured Pino logging is used; no `console.log`;
  known errors use machine-readable codes instead of catch-all responses.
- [ ] **Healthcare/PHI:** Patient data is not intentionally written to logs;
  patient identifiers are treated as sensitive; audit entries use opaque
  references. Durable audit delivery/retention and production sink guarantees
  still require verification.
- [x] **Patient soft delete:** Patients use `deactivated` and `deletedAt`;
  patient hard-delete helpers are absent.
- [ ] **JWT security:** Algorithm pinning, `alg: none` rejection, and `exp`,
  `iat`, `nbf` validation are implemented. Issuer/audience validation required
  by the instructions remains outstanding.
- [x] **Secure writes:** Write DTOs use strict Zod allowlists; raw
  `req.body` is not passed to model update/create calls.
- [x] **BOLA:** Fetch-by-ID paths check ownership or authorized role and clinic
  scope; BOLA denial returns a machine-readable 403 and is tested.
- [x] **Cursor pagination:** Analytics use opaque encrypted cursors, bounded
  limits, and `nextCursor`/`hasMore`; `page`, `skip`, and `offset` are rejected.
  Patient list pagination is not applicable because no patient list endpoint
  currently exists.
- [ ] **No-show scan:** Configurable batches, per-record conditional commits,
  persisted checkpoints, and restart inputs are implemented. The API still
  dispatches with in-process `setImmediate`; replace with a durable queue/worker
  before production.
- [x] **Database indexes:** Mongoose models declare at least two documented
  indexes with their query purposes.
- [x] **Testing:** Jest/Supertest tests mock notifications and include BOLA
  `403` and admin-only `403` cases. Live MongoDB, real external integrations,
  and multi-process recovery remain untested.
- [ ] **Configuration/secrets:** Runtime secrets are represented by environment
  variables and `.env` files are ignored. Production values and key rotation
  for `JWT_*`, `AUDIT_REFERENCE_KEY`, and `APPOINTMENT_CURSOR_KEY` must be
  provisioned and reviewed outside source control.
- [ ] **Cancellation/outreach policy:** Cancellation window data and cancelled
  appointment exclusion exist, but a production cancellation workflow and
  validated consent-aware notification adapter remain to be integrated.

## Peer Review Simulation

1. **`src/middleware/auth.js` — `authenticate` (around lines 42-59):** Add
   configured issuer and audience validation to `jwt.verify`, and add tests for
   wrong issuer/audience. **Security AI blind spot:** algorithm pinning and
   time-claim checks do not establish that a token was issued for this service;
   accepting another issuer/audience could admit otherwise valid tokens.
2. **`src/appointments/appointment.controller.js` — `scanNoShows` (around line
   55):** Replace `setImmediate` dispatch with a durable queue/worker handoff,
   retaining the persisted cursor and idempotency key. A process exit after the
   `202 Accepted` response currently loses the in-memory work request.
3. **`src/appointments/recoveryTracking.service.js` — `onRebook` (around line
   52) and `src/appointments/appointment.repository.js` —
   `linkRebookedAppointment` (around line 205):** Confirm that creation of the
   new appointment and linking it to the original are performed in one
   transaction or provide an idempotent compensation path. Otherwise a failed
   link can leave an unassociated rebooked appointment.
