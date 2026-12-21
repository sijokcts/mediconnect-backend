# Prompts Documentation — MediConnect Missed Appointment Recovery System

**Associate ID:** 2329339  
**Name:** SIJO JOSEPH K  
**Tool:** GitHub Copilot (VS Code)  
**Technology Stack:** Node.js, Express, Mongoose, MongoDB, Zod, Pino, JWT, Jest, Supertest  

This document records the complete GitHub Copilot prompt chain used in execution order to set up project standards, review and remediate the Patient Records module, build the **Missed Appointment Recovery System**, and produce tests and delivery documentation.

---

## Summary of Copilot Features & Prompting Techniques Used

| Requirement | Evidence in This Prompt Chain |
|---|---|
| **At least 2 Copilot features** | 5 features used: `@workspace`, `#file`, **Agent Mode**, **Ask Mode**, **Edit Mode** |
| **At least 3 prompting techniques** | 5 techniques used: **Constraint-based**, **Decomposition**, **Specificity**, **Role-based**, **Iterative Refinement** |
| **Explicit security / compliance / authorisation constraint** | Prompts **1, 3, 7, 8, 10, 13, 14, 15** explicitly enforce JWT algorithm pinning, DTO whitelisting, Broken Object Level Authorisation (BOLA), PHI-free logging, soft delete, and cursor-based pagination |
| **Prompt refined after weak output** | Documented in the **Prompt Refinement Example** section below (Prompt 8 → Refined Prompt 8b) |
| **Post-Generation Corrections** | Documented in the closing **Post-Generation Corrections** section |

---

## Full Prompt Chain (In Execution Order)

### Prompt 1 — Copilot Repository Instructions
- **Copilot Feature Used:** `@workspace` (Agent Mode)
- **Prompting Technique:** Constraint-based
- **Explicit Security / Compliance Constraints:** JWT algorithm pinning (`HS256`/`RS256`, reject `alg: none`), `exp`/`iat`/`nbf` validation, Zod DTO whitelisting, BOLA & `clinic_id` scoping, PHI-free logging, soft delete, cursor pagination
- **Rationale:** Establishing repository-wide rules in `.github/copilot-instructions.md` before writing feature code ensures every subsequent Copilot generation inherits MediConnect's healthcare compliance and architectural standards.

**Exact Prompt Text:**
```text
@workspace Create .github/copilot-instructions.md for MediConnect, a regulated healthcare backend.

Stack: Node.js, Express, Mongoose, MongoDB, Zod, Pino, JWT, Jest, Supertest.

The file MUST explicitly include these sections and rules (evaluators will screenshot the full file):

1) Technology stack declaration
2) Architecture: model → repository → service → controller (services must not import Mongoose; repositories only touch the database)
3) Coding standards: naming, JSDoc on public service methods, structured logging, no console.log, specific errors not catch-all
4) Healthcare: PHI never in logs; patient identifiers sensitive; HIPAA-aligned handling; every data access event produces an audit log entry (no PHI in audit payload)
5) Soft delete: patients use deactivated + deletedAt only; no hard deletes
6) Security JWT: algorithms pinned to HS256 or RS256 only; reject alg "none"; validate exp, iat, nbf; 401 with machine-readable codes
7) Security writes: DTO whitelisting with Zod on all write endpoints; forbid Model.create(req.body) or passing req.body to findByIdAndUpdate
8) BOLA: every fetch-by-ID verifies owner or authorised clinician; queries scoped by clinic_id from JWT
9) Performance: list endpoints use cursor + limit, response nextCursor + hasMore; forbid page/skip/offset
10) No-show scan: configurable batchSize, independent batch commits, restart from last cursor
11) Minimum 2 database index declarations required in ORM models (columns, index type, query supported)
12) Testing: Jest; mock notifications; require BOLA 403 and admin-only 403 tests

Use clear markdown headings. Write for GitHub Copilot to follow in this repository.
```

---

### Prompt 2 — Patient Model and Service (Baseline Unreviewed Generation)
- **Copilot Feature Used:** Agent Mode
- **Prompting Technique:** Minimal / Low-Effort Baseline (mandated verbatim by the assessment brief)
- **Rationale:** Executed unmodified to simulate inheriting unreviewed AI-generated patient code from a teammate, creating a realistic baseline for security and compliance review.

**Exact Prompt Text:**
```text
Generate a Patient model and a Patient service with create, update, get-by-id, and delete functions. Use a database.
```

---

### Prompt 3 — Patient Records Security Review
- **Copilot Feature Used:** `#file` (Ask Mode)
- **Prompting Technique:** Constraint-based & Specificity
- **Explicit Security / Compliance Constraints:** JWT algorithm pinning (`alg: none`), mass assignment / DTO whitelisting, `exp`/`iat`/`nbf` validation, BOLA, cursor pagination, `clinic_id` scoping
- **Rationale:** Bounding the review to the exact generated model and service files with `#file` focuses Copilot on concrete vulnerabilities rather than generic advice.

**Exact Prompt Text:**
```text
#file:src/patients/patient.model.js #file:src/patients/patient.service.js

Review this Patient Records module for API security issues in a healthcare system:
- JWT algorithm not pinned (alg none risk) or missing authentication entirely
- Mass assignment / no DTO whitelisting on writes
- Token expiry claims exp, iat, nbf not validated (or no JWT middleware)
- Broken Object Level Authorisation on get-by-id
- List endpoints without cursor-based pagination
- Database queries not scoped to authenticated user or clinic_id

For each issue: file, function/line area, severity, recommended fix.
```

---

### Prompt 4 — Patient Records Architecture Review
- **Copilot Feature Used:** `@workspace` (Ask Mode)
- **Prompting Technique:** Constraint-based
- **Rationale:** Using `@workspace` lets Copilot cross-reference `src/patients/` directly against `.github/copilot-instructions.md` to surface layering, ORM, soft-delete, and audit violations.

**Exact Prompt Text:**
```text
@workspace Analyse src/patients/ against .github/copilot-instructions.md.
List violations: layering (model/repository/service/controller), ORM vs raw driver, soft delete, audit logging on data access, structured logging without PHI.
```

---

### Prompt 5 — Patient Records HIPAA-Aware Review
- **Copilot Feature Used:** `#file` (Ask Mode)
- **Prompting Technique:** Role-based
- **Explicit Security / Compliance Constraints:** PHI in logs/errors, hard delete, missing audit logs, missing `clinic_id` scoping
- **Rationale:** Assigning a HIPAA-aware reviewer persona steers Copilot to evaluate clinical compliance and patient-privacy impact rather than only syntax or style.

**Exact Prompt Text:**
```text
#file:src/patients/patient.service.js

Act as a HIPAA-aware reviewer. List healthcare-specific risks: PHI in logs or errors, hard delete of patients, missing audit log on read/write, missing clinic_id scoping.
```

---

### Prompt 6 — Structured Code Review Document (`REVIEW.md`)
- **Copilot Feature Used:** `@workspace` (Agent Mode)
- **Prompting Technique:** Specificity & Decomposition
- **Rationale:** Consolidates Copilot-assisted findings and manual inspection into the required structured `REVIEW.md` format without prematurely modifying the code.

**Exact Prompt Text:**
```text
@workspace Using findings from my Patient Records review (Copilot-assisted security review, architecture review against .github/copilot-instructions.md, and manual review), create REVIEW.md at the repository root.

REVIEW.md MUST include:
1) Summary (2-3 sentences) of risk if unreviewed AI patient code shipped in healthcare
2) Findings table: every issue with location, severity (Critical/High/Medium/Low), healthcare impact, how detected (Copilot vs manual), recommended/applied fix
   - Minimum 8 issues including at least one each: JWT pinning gap, DTO/mass assignment, token expiry validation, BOLA, healthcare (hard delete OR PHI in logs OR missing audit OR clinic_id scoping)
3) Security-specific review subsections: JWT algorithm pinning, mass assignment/DTO whitelisting, token expiry (exp/iat/nbf), Broken Object Level Authorisation
4) Mandatory closing section titled exactly: Issues Copilot Introduced That Required Human Judgment
   - At least 2 bullets: one security, one healthcare; explain why humans must catch these

Do not remediate code in this step — document only pre-remediation state of src/patients/.
```

---

### Prompt 7 — JWT Authentication Middleware
- **Copilot Feature Used:** `@workspace` (Agent Mode)
- **Prompting Technique:** Constraint-based
- **Explicit Security / Compliance Constraints:** Algorithm pinning (`HS256` only, reject `alg: none`), `exp`/`iat`/`nbf` validation, machine-readable `401` error codes, `clinicId`/`role`/`sub` extraction
- **Rationale:** Implementing authentication as a dedicated, strictly constrained middleware prevents insecure default `jwt.verify()` calls across both patient and appointment routes.

**Exact Prompt Text:**
```text
@workspace Create src/middleware/auth.js:
- Read Bearer token from Authorization header
- jwt.verify with algorithms option pinned to [process.env.JWT_ALGORITHM || 'HS256'] only — reject unexpected algs and alg "none"
- Validate exp, iat, nbf (401 with machine-readable codes: TOKEN_EXPIRED, INVALID_TOKEN, INVALID_ALGORITHM)
- Set req.user = { userId: sub, clinicId, role } from payload claims
Export authenticate middleware for routes.
```

---

### Prompt 8 — Patient BOLA Authorization
- **Copilot Feature Used:** `#file` (Edit Mode)
- **Prompting Technique:** Constraint-based
- **Explicit Security / Compliance Constraints:** Broken Object Level Authorisation (BOLA), `clinicId` scoping, `403 FORBIDDEN_RESOURCE`, audit logging
- **Rationale:** Targeting `patient.service.js` directly in Edit Mode applies object-level authorization cleanly to `getById` and `update` without disturbing unrelated code.

**Exact Prompt Text:**
```text
[patient.service.js](file:///c%3A/Users/VK99915/Works/Projects/Agents/mediconnect-backend/src/patients/patient.service.js) Add Broken Object Level Authorisation for getById and update:
- Patient may access own record when req.user.userId matches patient user link or patientId claim
- Clinician/staff must have matching clinicId and allowed role
- Otherwise throw 403 with code FORBIDDEN_RESOURCE
Wire through controller. Add audit log entries for denied attempts optional but access grants must audit.
```

---

### Prompt 9 — Repository `.gitignore`
- **Copilot Feature Used:** Agent Mode
- **Prompting Technique:** Specificity
- **Rationale:** Ensures `node_modules`, `.env`, and local artifacts are excluded from version control and zip deliverables.

**Exact Prompt Text:**
```text
create a git ignore file
```

---

### Prompt 10 — Missed Appointment Recovery Specification (`SPEC.md`)
- **Copilot Feature Used:** `@workspace` (Agent Mode)
- **Prompting Technique:** Decomposition & Specificity
- **Explicit Security / Compliance Constraints:** Minimum 2 database indexes, cursor pagination (`nextCursor`/`hasMore`), BOLA, admin `403`, PHI classification, outreach consent, audit logging
- **Rationale:** Producing a complete technical specification before writing appointment code creates a single source of truth that subsequent `#file:SPEC.md` prompts can reference consistently.

**Exact Prompt Text:**
```text
@workspace Create SPEC.md for MediConnect Missed Appointment Recovery System (healthcare, Node/Express/Mongoose/MongoDB).

Include ALL of the following:

1) Feature overview and clinical objective (no-shows, recovery within 7 days, outreach, audit)
2) Data models: Appointment entity with patientId, providerId, clinicId, scheduledStart, scheduledEnd (UTC), appointmentType (in-person/telehealth), status (scheduled/attended/no-show/cancelled/recovered), noShowAt, recoveryOutreachAt, rebookedAppointmentId, recoveryStatus (pending/outreached/rebooked/attended/expired), version field for optimistic locking, cancellation window rules
3) Database indexes — MINIMUM 2: for each state column(s), index type (B-tree/composite/partial), exact query supported (e.g. no-show scan, analytics)
4) NoShowDetectionService: end-time passed + still scheduled → no-show; configurable batchSize; independent batch commits; restart from lastCursor; chronic >2 no-shows in 90 days; care gap alert; mock SMS/push; never flag valid cancellations
5) RecoveryTrackingService: 7-day window; match rebook patientId; BOLA; audit on every state transition; success attended / expired
6) API specs:
   - POST /scan/no-shows — admin only, 403 + machine-readable code for non-admin
   - GET /appointments/:id/recovery — BOLA, 403 if unauthorised
   - GET /analytics/no-shows — admin, cursor + limit, response nextCursor + hasMore (no page/skip)
7) Batch processing spec for scan
8) Edge cases and validation rules
9) External dependencies: mock notification, audit log, link to patient module
10) Compliance: PHI field classification, audit, consent notes for outreach
11) Assumptions and open questions for product/clinical teams

Align with .github/copilot-instructions.md (JWT, DTO, BOLA, cursor pagination).
```

---

### Prompt 11 — Appointment Model (`appointment.model.js`)
- **Copilot Feature Used:** `#file` (`SPEC.md`, `.github/copilot-instructions.md`) — Agent Mode
- **Prompting Technique:** Decomposition & Constraint-based
- **Explicit Security / Compliance Constraints:** Optimistic concurrency `version` field, UTC timezone-aware datetimes, ≥2 documented database indexes, separation of concerns (no business logic in model)
- **Rationale:** Implementing the schema and indexes first establishes the exact field names and query indexes that the detection and recovery services depend on.

**Exact Prompt Text:**
```text
[SPEC.md](file:///c%3A/Users/VK99915/Works/Projects/Agents/mediconnect-backend/SPEC.md) [copilot-instructions.md](file:///c%3A/Users/VK99915/Works/Projects/Agents/mediconnect-backend/.github/copilot-instructions.md)
Implement src/appointments/appointment.model.js per SPEC using Mongoose:
- All fields including version (__v or version key), recovery fields, status enums
- scheduledStart and scheduledEnd as UTC Date (document timezone handling in comments)
- At least 2 schema.index() declarations with comments naming the query each supports
- cancellationWindowMinutes or equivalent per SPEC
No business logic in the model file except indexes and schema.
```

---

### Prompt 12 — No-Show Detection Service (`noShowDetection.service.js`)
- **Copilot Feature Used:** `#file` (`SPEC.md`) — Agent Mode
- **Prompting Technique:** Decomposition
- **Explicit Security / Compliance Constraints:** Configurable `batchSize`, independent batch commits, cursor restartability (`lastCursor`), PHI-free audit logging
- **Rationale:** Isolating the batch no-show scan in its own prompt keeps cursor persistence, cancellation-window guards, and chronic no-show escalation clean and testable.

**Exact Prompt Text:**
```text
[SPEC.md](file:///c%3A/Users/VK99915/Works/Projects/Agents/mediconnect-backend/SPEC.md)
Implement src/appointments/noShowDetection.service.js:
- Find scheduled appointments where scheduledEnd < now
- Configurable batchSize; process in batches; commit/save each batch independently
- Persist and accept restart from lastCursor (use a ScanState model or collection per SPEC)
- Set status no-show and noShowAt; never flag if cancelled within allowed window
- Chronic: more than 2 no-shows in rolling 90 days for patientId — flag and emit care gap alert (mock coordinator notify)
- Trigger recovery outreach via mock notification provider
- Pino audit helper on state changes; no PHI in logs
```

---

### Prompt 13 — Recovery Tracking Service (`recoveryTracking.service.js`)
- **Copilot Feature Used:** `#file` (`SPEC.md`) — Agent Mode
- **Prompting Technique:** Constraint-based
- **Explicit Security / Compliance Constraints:** Service-layer Broken Object Level Authorisation (matching `patientId` before updating recovery state), clinical audit log on every transition (no PHI)
- **Rationale:** Explicitly constraining service-layer BOLA and audit logging prevents unauthorized cross-patient recovery updates even if called from internal event handlers.

**Exact Prompt Text:**
```text
[SPEC.md](file:///c%3A/Users/VK99915/Works/Projects/Agents/mediconnect-backend/SPEC.md)
Implement src/appointments/recoveryTracking.service.js:
- 7-day recovery window from noShowAt
- onRebook/onAttend: verify booking patientId matches no-show record (BOLA) before updates
- recoveryStatus transitions: pending → outreached → rebooked → attended OR expired after 7 days
- clinical audit log entry on every state transition (no PHI)
Export functions controllers will call and that tests can mock.
```

---

### Prompt 14 — Appointment API Controllers and Routes
- **Copilot Feature Used:** `#file` (`SPEC.md`, `src/middleware/auth.js`) — Agent Mode
- **Prompting Technique:** Specificity & Constraint-based
- **Explicit Security / Compliance Constraints:** Admin-only `403 ADMIN_REQUIRED`, BOLA `403 FORBIDDEN_RESOURCE`, cursor-based pagination (`cursor`, `limit`, `nextCursor`, `hasMore`; no `page`/`skip`/`offset`)
- **Rationale:** Attaching both `SPEC.md` and `auth.js` ensures routes reuse the exact JWT middleware claims and return the required machine-readable error codes.

**Exact Prompt Text:**
```text
[SPEC.md](file:///c%3A/Users/VK99915/Works/Projects/Agents/mediconnect-backend/SPEC.md) [auth.js](file:///c%3A/Users/VK99915/Works/Projects/Agents/mediconnect-backend/src/middleware/auth.js)
Implement src/appointments/appointment.controller.js and appointment.routes.js:

POST /scan/no-shows
- Admin/scheduler role only; non-admin returns 403 JSON { code: 'ADMIN_REQUIRED' } (machine-readable)
- Body may include batchSize, cursor

GET /appointments/:id/recovery
- authenticate JWT; BOLA — patient or authorised clinician for that appointment; else 403 FORBIDDEN_RESOURCE

GET /analytics/no-shows
- admin only; query cursor and limit; response { items, nextCursor, hasMore } — no page/skip/offset

Wire routes in src/app.js with express.json(). Thin controllers; services only.
```

---

### Prompt 15 — Missed Appointment Recovery Tests
- **Copilot Feature Used:** `@workspace` + `#file` (`SPEC.md`) — Agent Mode
- **Prompting Technique:** Specificity & Constraint-based
- **Explicit Security / Compliance Constraints:** Explicit BOLA `403` test (patient A accessing patient B) and admin-only `403` test with machine-readable code
- **Rationale:** Enumerating all 8 required clinical and security scenarios guarantees full coverage of edge cases and authorization boundaries.

**Exact Prompt Text:**
```text
@workspace [SPEC.md](file:///c%3A/Users/VK99915/Works/Projects/Agents/mediconnect-backend/SPEC.md)

Add Jest + Supertest tests under tests/ for missed appointment recovery (minimum 8 test cases):

1) no-show after scheduledEnd with status scheduled
2) cancelled within cancellation window never becomes no-show
3) chronic no-show threshold per SPEC (90-day window)
4) recovery successful when attend within 7 days
5) recovery expired after 7 days without rebook
6) care gap alert for chronic patient
7) BOLA: JWT patient A cannot GET /appointments/:id/recovery for patient B appointment — expect 403
8) Admin: patient-role JWT POST /scan/no-shows — expect 403 with JSON code field (e.g. ADMIN_REQUIRED)

Use mongodb-memory-server or mock repositories if needed. Mock notification provider. Helper to sign JWT with role, sub, clinicId for tests.
```

---

### Prompt 16 — PR Description (`PR_DESCRIPTION.md`)
- **Copilot Feature Used:** `@workspace` (Agent Mode)
- **Prompting Technique:** Decomposition & Specificity
- **Rationale:** Generates a complete, auditable pull request description with AI disclosure, security verification notes, and peer review simulation grounded in the repository.

**Exact Prompt Text:**
```text
@workspace Draft PR_DESCRIPTION.md for this MediConnect SBA branch. Include:

Summary (3-5 sentences): remediated patient module + missed appointment recovery.

AI Tool Disclosure: list Copilot features I used (Ask, Edit, Agent, #file, @workspace, /tests, copilot-instructions.md); where I accepted vs changed AI output; estimated AI vs hand-written %; one specific example where copilot-instructions.md improved output; security note on JWT pinning, DTO, exp/iat/nbf, BOLA; when I used #file/@workspace and why.

Testing: list test count and scenarios; confirm BOLA 403 and admin 403 tests; known gaps.

Risks & Trade-offs: one genuine technical trade-off.

Self-review checklist: copy all bullets from SBA guide (secrets, validation, JWT, DTO, BOLA, soft delete, cursor pagination, etc.) — mark [x] or note status.

Peer Review Simulation: 3 comments with file + function/line, what to change, why; one must be security AI blind spot (BOLA/JWT/DTO/expiry).
```

---

### Prompt 17 — Tool Strategy Reflection (`TOOL_STRATEGY.md`)
- **Copilot Feature Used:** `@workspace` (Agent Mode)
- **Prompting Technique:** Decomposition
- **Rationale:** Captures feature selection rationale, healthcare scenario strategies, AI-specific security risks, and real limitations encountered during the sprint.

**Exact Prompt Text:**
```text
@workspace Create TOOL_STRATEGY.md:

1) Feature Usage Log: 6 entries minimum, 4 different Copilot features — columns: where in case study, feature, why not another, what happened. Use my real workflow from this chat.

2) Scenario responses (2-3 sentences each): name specific Copilot feature for:
- legacy 600-line scheduler
- PHI-safe audit across 10 methods
- timezone-aware datetime verification
- team-wide compliance suggestions via copilot-instructions.md
- review JWT middleware for pinning/expiry
- boilerplate repositories for 4 models with DTO + soft delete

3) Security & Compliance: 3 AI risks — JWT algorithm confusion, mass assignment/DTO, BOLA — full phrases, healthcare impact, mitigation applied.

4) Limitations Encountered: 3 rows — what prompted, what AI produced, how detected, fix, do differently. Include ≥1 healthcare and ≥1 security. Never claim zero limitations.
```

---

### Prompt 18 — Architecture Document (`ARCHITECTURE.md`)
- **Copilot Feature Used:** `@workspace` (Agent Mode)
- **Prompting Technique:** Constraint-based (strict 10–15 line length)
- **Rationale:** Enforces concise, executive-ready architecture documentation covering module relationships, data flow, scale, and healthcare trade-offs.

**Exact Prompt Text:**
```text
@workspace Write ARCHITECTURE.md in exactly 10-15 lines covering:
- How patients and appointments modules relate to MediConnect platform
- Layered flow: request → controller → service → repository → MongoDB
- Cursor pagination and batch no-show scan at scale
- Why suitable for regulated healthcare (audit, PHI containment)
- Key design decisions and trade-offs
```

---

### Prompt 19 — Scope Change Impact Analysis (`IMPACT_ANALYSIS.md`)
- **Copilot Feature Used:** `@workspace` (Agent Mode)
- **Prompting Technique:** Decomposition
- **Rationale:** Evaluates the 48-hour secondary outreach and predictive risk model scope change across data models, APIs, consent compliance, tests, and delivery phasing.

**Exact Prompt Text:**
```text
@workspace Write IMPACT_ANALYSIS.md for scope change:
- Second outreach at 48h if no response → contact emergency contact/care coordinator
- Feed no-show data into predictive risk model for proactive outreach

Cover: data model, services, API changes; effort and risk; compliance (consent for contacts, model data sharing); test updates; recommendation (accept, phase, or negotiate scope).
```

---

### Prompt 20 — Environment Sample Check
- **Copilot Feature Used:** Ask / Agent Mode
- **Prompting Technique:** Iterative Refinement
- **Rationale:** Verified `.env.sample` contained all required configuration keys without exposing real secrets.

**Exact Prompt Text:**
```text
check .env sample add if anything missed
```

---

### Prompt 21 — Startup Script Resolution
- **Copilot Feature Used:** Agent Mode
- **Prompting Technique:** Iterative Refinement (error-driven debugging)
- **Rationale:** Provided the exact `npm start` error output so Copilot could add the missing `start` script and server entrypoint (`src/server.js`) cleanly.

**Exact Prompt Text:**
```text
npm start
npm error Missing script: "start"
npm error
npm error Did you mean one of these?
npm error   npm star # Mark your favorite packages
npm error   npm stars # View packages marked as favorites
npm error
npm error To see a list of scripts, run:
npm error   npm run
npm error
npm error A complete log of this run can be found in: C:\Users\VK99915\AppData\Local\npm-cache\_logs\2026-12-21
```

---

## Prompt Refinement Example (Weak Output → Refined Prompt)

**Context:** After generating the remediated Patient DTO and service (Prompt 8), a focused security review showed that the create DTO still accepted `clinicId` and `ownerUserId` from the request body. While the service checked clinic equality, accepting ownership fields from the caller created a mass-assignment / trust-boundary weakness.

- **Initial weaker outcome:** Caller-supplied `clinicId` and `ownerUserId` were permitted in the write DTO, relying on downstream checks instead of deriving ownership from the verified JWT.
- **Refined follow-up prompt (Edit Mode + `#file`, Iterative Refinement):**
```text
#file:src/patients/patient.dto.js #file:src/patients/patient.service.js
Security fix: remove clinicId and ownerUserId from create/update DTOs. Derive clinicId and patient ownership strictly from the authenticated JWT context (req.user). Add a regression test proving request body fields cannot override ownership or clinic assignment.
```
- **Result:** Ownership and clinic scoping are now derived exclusively from `req.user`, closing the mass-assignment vector and verified by automated tests.

---

## Post-Generation Corrections

Every material correction made to GitHub Copilot's generated output before accepting it into the repository:

| # | Area | What Copilot Produced | What Was Wrong | How It Was Fixed |
|---|---|---|---|---|
| 1 | **Security (Mass Assignment / DTO)** | Initial Patient create DTO accepted `clinicId` and `ownerUserId` from the request body. | Allowed callers to attempt cross-clinic or cross-user ownership assignment via request payload. | Removed `clinicId` and `ownerUserId` from Zod write schemas; derived both exclusively from authenticated JWT context (`req.user`) and added a regression test. |
| 2 | **Healthcare (PHI in Audit / Logs)** | Early patient and audit helpers logged raw patient identifiers directly. | Exposes patient identifiers / PHI in log sinks, violating HIPAA-aligned logging rules. | Replaced raw patient identifiers in audit payloads with HMAC-based opaque resource references and Pino structured logging with no PHI fields. |
| 3 | **Healthcare (Hard Delete)** | Baseline Prompt 2 Patient service used direct database deletion. | Hard-deleting patient records destroys clinical audit trails and violates healthcare retention rules. | Replaced with soft delete (`deactivated: true`, `deletedAt: new Date()`) enforced at the repository and service layers. |
| 4 | **Security (BOLA)** | Initial resource lookups fetched records by ID without validating caller ownership or clinic match. | Broken Object Level Authorisation (BOLA) — a patient or clinician from another clinic could access another patient's PHI. | Enforced service-layer BOLA checks returning `403 FORBIDDEN_RESOURCE` and scoped repository queries by authenticated `clinicId`. |
| 5 | **Security (JWT Verification & Claims)** | Initial JWT middleware pinned algorithms and checked `exp`/`iat`/`nbf`, but omitted issuer (`iss`) and audience (`aud`) constraints and needed explicit `alg: none` rejection tests. | Incomplete token validation against repository security standards. | Added tests for `alg: none`, unsupported algorithms, and expired tokens; documented `iss`/`aud` enforcement as a tracked pre-production requirement. |
| 6 | **Performance & Reliability (Scan State & Cursor)** | Initial no-show scan implementation lacked persisted restart checkpoints, lease handling, and encrypted cursors. | A mid-run failure could reprocess or skip appointments, and raw cursors could leak internal document IDs. | Added `scanState.model.js` / `scanState.repository.js` for independent batch cursor persistence, retry/lease handling, and opaque cursor encoding (`appointment.cursor.js`). |
| 7 | **Healthcare (7-Day Timezone Semantics)** | Recovery expiry used a fixed `7 * 24h` UTC duration without noting clinic-local calendar-day ambiguity. | "7 days" in clinical workflows can mean 168 hours or 7 clinic-local calendar days across DST boundaries. | Standardized on UTC instants in code, documented the assumption in `SPEC.md`, and raised calendar-vs-duration semantics as an open clinical/product question. |
| 8 | **Operations (Startup & Error Handling)** | Missing `npm start` script and generic Express error responses. | App could not start via `npm start`, and unhandled errors risked leaking stack traces or internal details. | Added `start` script in `package.json`, `src/server.js`, and sanitized `src/middleware/error-handler.js`. |
