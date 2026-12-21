# Impact Analysis: Recovery Outreach Expansion

## Proposed scope change

1. If a patient has not responded to the initial recovery outreach, send a
   second outreach at 48 hours and contact an emergency contact and/or care
   coordinator.
2. Provide no-show data to a predictive risk model to support proactive
   outreach.

This is a material change to communications involving sensitive health
information and to how patient-level data is processed. It should not be
treated as a notification-only enhancement.

## 1. Data model impact

### Outreach tracking

The current appointment recovery fields (`recoveryOutreachAt` and
`recoveryStatus`) are insufficient to represent multiple attempts, delivery,
response, recipient type, and consent evaluation. Add an append-only
`OutreachAttempt`/outbox record with:

- `clinicId`, `appointmentId`, and a protected patient reference.
- Attempt sequence, channel, event type, scheduled/attempted timestamps, and
  delivery/response outcome.
- Recipient category (`patient`, `emergency-contact`, or
  `care-coordinator`) and an opaque recipient reference; never duplicate
  plaintext contact details into the attempt record.
- Idempotency key, template/policy version, consent decision reference, and
  sanitized provider status.
- Retry state and next eligible attempt time, with bounded retry metadata.

Represent communication preferences and permissions in an access-controlled
contact/consent source of truth. It must distinguish consent for contacting the
patient from permission to contact an emergency contact, identify permitted
channels and purposes, and record grant, expiry, revocation, source, and
effective time. A phone number on file is not consent.

### Predictive risk data

Do not add an opaque `riskScore` directly to the core appointment record as the
only model record. Use a separate, access-controlled risk assessment record if
the feature is approved, including:

- Patient/clinic reference, assessment timestamp, model name/version, intended
  prediction horizon, and approved target definition.
- Minimal feature-set version and data provenance; avoid storing raw feature
  values when a governed feature reference will suffice.
- Score/band, expiry, validation cohort, and whether a clinician reviewed or
  acted on the result.
- Consent/legal-basis and data-sharing decision references where applicable.

Define retention, correction, deletion, and model-output visibility rules
before persisting assessments. Treat scores and derived features as sensitive
health information unless privacy review determines otherwise.

## 2. Service and architecture impact

### 48-hour follow-up

- Extend recovery orchestration with a durable delayed-job/event workflow:
  initial attempt -> wait 48 hours -> check response, consent, opt-out, current
  appointment/recovery state -> authorize recipient/channel -> enqueue attempt.
- Define “no response” precisely. Delivery failure, unread message, no reply,
  and a patient declining outreach are different outcomes and must not trigger
  the same escalation.
- Use an outbox/queue with idempotency and persisted scheduling. Do not rely on
  an in-process timer or `setImmediate` for a 48-hour delay.
- Make the coordinator path distinct from emergency-contact outreach.
  Coordinators require role/clinic authorization; emergency contacts require a
  valid permission for this purpose.
- Do not put appointment type, reason, diagnosis, or other PHI in SMS/push
  content. Use approved minimum-necessary templates and record only sanitized
  delivery outcomes.
- Cancel or suppress pending attempts when the patient responds, opts out,
  consent is revoked, the recovery state changes, or the appointment is
  rebooked/attended/expired.

### Predictive outreach

- Add a separate risk-assessment/feature-generation service with a documented
  input allowlist, purpose limitation, model versioning, and strict access
  controls.
- Start with a shadow evaluation that produces no automatic contact or clinical
  prioritization. Compare model predictions to a pre-defined outcome using
  representative and clinically reviewed data.
- If approved, use the result only to queue a human-reviewed outreach task.
  Define thresholds and escalation ownership with clinical leadership; never
  use the score as a diagnosis or to deny, delay, or reduce care.
- Isolate any external model provider behind an interface. Perform security,
  privacy, data-residency, retention, contractual, and business-associate
  review before sharing identifiable data.
- Audit model invocation and authorized access using model version and opaque
  references. Do not include features, patient identifiers, or score-linked
  identity in ordinary logs.

## 3. API impact

Existing API behavior should remain compatible. Candidate additions:

- Internal scheduler/worker event for the 48-hour follow-up. Prefer an
  authenticated internal job/event over a public endpoint that accepts a
  patient or emergency-contact destination.
- An authorized patient/contact-preference endpoint to manage permitted
  channels and emergency-contact permissions, with strict Zod DTOs and audit.
- Extend `GET /appointments/:id/recovery` with a minimum-necessary outreach
  timeline (attempt time, channel category, outcome, and recipient category),
  never contact details or message content. Preserve its BOLA and clinic
  checks.
- Optional clinician task/queue endpoint for human review of a care-gap or
  risk flag, scoped by `clinicId` and authorized role.
- Any list endpoint must use bounded cursor pagination with opaque cursors and
  `{ items, nextCursor, hasMore }`; do not add `page`, `skip`, or `offset`.
- Do not expose a raw model score to patient-facing APIs unless product,
  clinical, and privacy review explicitly approves its meaning and presentation.

Every write endpoint must validate an explicit DTO; clients must not supply
recipient authorization, clinic scope, consent status, model features, model
version, or score.

## 4. Compliance and privacy review

### Contact consent

- Obtain clinical, privacy, and legal review of the applicable consent and
  communication rules; this analysis is not legal advice.
- Confirm that emergency-contact permission explicitly covers missed-visit
  follow-up and the proposed channel. Verify consent status immediately before
  dispatch, including revocation and opt-out.
- Determine whether the emergency contact may be told that an appointment was
  missed. Prefer a neutral callback request that discloses no condition or
  appointment details unless specifically approved.
- Confirm age/guardian, sensitive-service, proxy-access, and contact-safety
  policies, including situations where contacting a listed person could put a
  patient at risk.
- Restrict coordinator access to assigned clinic/work queues and audit views
  and actions. Define the minimum information shown to coordinators.

### Model data sharing and governance

- Classify source fields and derived features as PHI/sensitive unless a
  documented assessment supports a different classification.
- Document purpose, legal basis/consent, minimum-necessary features, approved
  recipients, storage location, retention, deletion, and whether the model
  provider can retain or reuse prompts/data.
- Complete privacy/security risk assessment and vendor/contract review before
  external transmission. Use de-identification only after evaluating
  re-identification risk; pseudonymized data may still be PHI.
- Evaluate subgroup performance, calibration, false positives/negatives,
  accessibility, and disparate impact. Provide clinician oversight and a
  correction/appeal path; do not make automated clinical decisions.
- Audit model version and decision provenance without placing patient identity
  or raw features in logs.

## 5. Test updates

### Outreach tests

- Fake time at 47:59, exactly 48:00, and after 48 hours; verify timezone and
  retry boundaries.
- Verify no second attempt when a response was received, a patient opted out,
  consent was revoked, recovery changed state, or no eligible channel exists.
- Verify emergency-contact outreach requires its own permission, uses an
  approved minimum-necessary template, and never logs contact details or
  message content.
- Verify coordinator authorization is clinic-scoped, failed delivery is
  retryable/idempotent, duplicate worker delivery does not duplicate contact,
  and a process restart resumes persisted jobs.
- Add BOLA, admin/clinician role, strict DTO, error redaction, and audit outcome
  tests for any new routes.

### Predictive-model tests

- Mock the model interface; never call a real external model in unit tests.
- Validate the input feature allowlist, purpose/consent gate, clinic scope,
  model version, timeout/error path, and PHI redaction.
- Verify shadow mode cannot trigger contact or alter appointment/recovery
  states.
- Test human-review workflow, score expiry, data correction, audit events, and
  safe behavior when the model is unavailable.
- Add validated fairness/performance evaluation as a governed offline
  validation artifact, not as a substitute for clinical review.

## 6. Effort and risk estimate

Estimates are initial engineering ranges and exclude external approval,
procurement, clinical validation, and vendor onboarding.

| Workstream | Rough effort | Risk | Main dependencies |
|---|---:|---|---|
| Consent/contact schema and policy definition | 3-6 engineer-days | High | Product, clinical, privacy/legal review |
| Durable 48-hour scheduling, idempotency, and status suppression | 5-10 engineer-days | High | Queue/outbox, provider contracts, worker deployment |
| Emergency contact/coordinator escalation | 4-8 engineer-days | High | Consent rules, RBAC, templates, channel integration |
| Predictive model shadow pipeline and governance | 10-20+ engineer-days | Very high | Data science, representative data, validation, privacy/vendor review |
| Human-reviewed predictive outreach workflow | 5-10 engineer-days | High | Clinical operations, task ownership, UI/API decisions |

These workstreams share data and audit dependencies; parallel estimates should
not be treated as an additive committed schedule without implementation
discovery.

## 7. Recommendation

**Phase the scope; do not accept both changes as one release.**

1. First resolve the meaning of “no response,” consent/legal basis for each
   recipient, escalation content, quiet hours, opt-out behavior, and owner for
   clinical follow-up.
2. Implement the durable outreach-attempt/outbox and consent checks, then
   pilot the 48-hour patient follow-up. Add coordinator escalation only after
   role and content rules are approved; gate emergency-contact outreach behind
   explicit purpose-specific permission.
3. Treat predictive risk as a separate discovery and governance project.
   Begin in shadow mode with no patient contact or automated clinical
   prioritization; proceed only after validation, fairness review, privacy
   approval, and clinician sign-off.

If delivery must remain within the current release, negotiate to defer
predictive scoring and emergency-contact outreach, and limit scope to durable,
consent-checked patient follow-up plus a human-reviewed coordinator task.
