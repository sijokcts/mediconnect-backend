# MediConnect SBA — Copilot Tool Strategy

## 1. Feature Usage Log

This log reflects the repository work recorded in `PROMPTS.md` and the
subsequent MediConnect session. `/tests` is listed as a test-task workflow, not
as a literal slash command; tests were run through the npm script.

| Where in the case study | Copilot feature | Why not another feature | What happened |
|---|---|---|---|
| Section 1 — creating `.github/copilot-instructions.md` | `@workspace` | The rules needed to describe the repository and its healthcare stack, not just one selected file. | Produced a repository-level instruction file covering architecture, PHI, audit, JWT, DTOs, BOLA, pagination, and tests. |
| Section 2 — initial Patient model/service prompt in `PROMPTS.md` | Agent | The task requested implementation across a model and service with database behavior. | Generated a first Patient implementation; subsequent review led to repository, DTO, controller, audit, and soft-delete refinements. |
| Patient security review of `patient.model.js` and `patient.service.js` | `#file` + security-review Agent | A bounded review of named files was more useful than a broad workspace audit. | The review identified caller-controlled owner assignment and clarified which JWT and pagination concerns were outside those files. |
| Writing the missed-appointment recovery specification | `#file` (`SPEC.md`) | The work had to follow a specific feature contract and preserve its field names, transitions, and API requirements. | Produced a specification with appointment states, indexes, cursor batch processing, BOLA, consent, audit, and open clinical questions. |
| Implementing the no-show and recovery services | Agent + `@workspace` | Several modules and repository conventions had to remain consistent across the workspace. | Added scan/recovery services, repositories, persisted scan state, PHI-safe audit helpers, and mockable integrations. |
| Adding route handlers and application wiring | `#file` (`SPEC.md`, `auth.js`) | The selected API/auth files constrained JWT claims, route behavior, and error shapes. | Added Express routes/controllers and an app factory with JSON parsing, strict DTOs, role checks, and sanitized errors. |
| Missed-appointment tests and verification | `@workspace` + test-task workflow | The tests needed to cover cross-module flows rather than only one helper. | Added Jest/Supertest tests using mocked repositories/providers and signed JWTs; ran `npm test -- --runInBand`. |

## 2. Scenario Responses

### Legacy 600-line scheduler

Use **Agent** with the scheduler file attached via **`#file`**. Ask it first to map state transitions, database access, and side effects, then refactor in bounded slices with existing tests; avoid a one-shot rewrite that obscures behavior changes.

### PHI-safe audit across 10 methods

Use **Agent** with **`@workspace`** to trace every read/write path and route all audit events through one tested helper. Specify a no-PHI allowlist, opaque keyed resource references, explicit outcomes, and tests that assert patient fields never appear in captured logs.

### Timezone-aware datetime verification

Use **Ask** to clarify whether “seven days” means 168 hours or seven clinic-local calendar days before editing date logic. Then use **Agent** to add frozen-clock boundary tests for UTC instants, daylight-saving changes, and the agreed clinic timezone behavior.

### Team-wide compliance suggestions via `copilot-instructions.md`

Use **`@workspace`** to draft repository-wide rules from the actual stack and security requirements, then review and commit them in `copilot-instructions.md`. This is preferable to repeating inconsistent compliance prompts separately for each file.

### Review JWT middleware for pinning and expiry

Use **`#file`** on the middleware and request a focused security review or **Agent** review. Verify the configured algorithm allowlist, rejection of `none`, required `exp`/`iat`/`nbf`, issuer/audience checks, and machine-readable 401 responses with tests.

### Boilerplate repositories for four models with DTO and soft delete

Use **Agent** with **`@workspace`** and the repository instructions attached so it can follow the existing model/repository/service/controller pattern. Have it generate one model at a time with strict Zod DTOs, explicit update mappings, soft-delete predicates, documented query indexes, and focused tests before repeating the pattern.

## 3. Security & Compliance: AI Risks

| AI risk (full phrase) | Healthcare impact | Mitigation applied / status |
|---|---|---|
| **JWT algorithm confusion or acceptance of an unsigned `alg: none` token.** A generated verifier may trust the token header or allow an algorithm/key-type mismatch instead of pinning verification. | An attacker could impersonate a patient or clinician, access PHI, or perform unauthorized clinical workflow actions. | `authenticate` uses an explicit configured `HS256`/`RS256` algorithm allowlist and rejects unsupported algorithms; it verifies `exp`, `iat`, and `nbf`. Tests cover `none`, unsupported algorithms, and expiry. **Issuer and audience verification are still missing and must be added.** |
| **Mass assignment from unvalidated request bodies.** Generated code may pass `req.body` to `Model.create` or an update query, allowing callers to set owner, clinic, role, status, or deletion fields. | Patient records, clinic ownership, and clinical states could be altered without authorization, affecting confidentiality and record integrity. | Strict Zod DTOs whitelist create/update and route inputs; the service builds explicit authorized data and derives patient owner/clinic from authenticated context. Tests cover validation and ownership derivation. |
| **Broken Object Level Authorization (BOLA) on an identifier-based lookup.** Generated code may fetch by ID without verifying the caller’s patient link, authorized role, and clinic. | A patient or clinician could view or modify another patient’s PHI across users or clinics. | Patient and recovery services check ownership/authorized role and matching clinic; repository lookups are clinic-scoped. Tests assert `403` for cross-patient access and for patient-role scan attempts. |

## 4. Limitations Encountered

| What prompted it | What AI produced | How it was detected | Fix or current status | What to do differently next time |
|---|---|---|---|---|
| Initial Patient create/update implementation | The first create DTO accepted `clinicId` and `ownerUserId`; service checked clinic equality but did not prove the caller could assign that owner. | A focused security review of the Patient model/service identified ownership assignment as an authorization gap. | Removed those fields from the DTO and derived clinic and owner from authenticated actor context; added a regression test. | Ask for trust-boundary and mass-assignment review immediately after generating write DTOs, before building dependent access checks. |
| Recovery specification used “seven-day” language while business meaning could be calendar days or 168 hours | Date logic used a fixed seven-times-24-hour duration. | Comparing implementation assumptions to the SPEC revealed the calendar-vs-duration ambiguity and timezone implications. | The SPEC records the UTC assumption and raises the interpretation as a product/clinical open question; confirm before production policy is finalized. | Clarify date semantics with product/clinical stakeholders before implementing time-window comparisons. |
| JWT middleware implementation was reviewed for pinning and time claims | The verifier pinned algorithms and checked `exp`, `iat`, and `nbf`, but omitted issuer and audience constraints present in the repository requirements. | PR self-review compared middleware behavior with `.github/copilot-instructions.md` and `SPEC.md`. | **Outstanding:** add configured issuer/audience verification and tests for wrong values before production release. | Turn each security requirement into a middleware test matrix and compare every requirement against the actual verification options. |

