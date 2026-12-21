# MediConnect — Architecture & Flow Diagrams

**Associate ID:** 2329339 · **Name:** SIJO JOSEPH K  
**Stack:** Node.js, Express, Mongoose, MongoDB, Zod, Pino, JWT (`HS256`/`RS256`), Jest, Supertest

---

## 1. System & Layered Architecture

```mermaid
flowchart TB
    Client["Web Portal / Mobile App / Admin Scheduler"]

    subgraph API["Express HTTP Layer"]
        Router["Express Routes\n(patient.routes.js, appointment.routes.js)"]
        Auth["JWT Auth Middleware (auth.js)\n- Pin HS256 / RS256 (reject alg:none)\n- Validate exp, iat, nbf\n- Extract sub, clinicId, role"]
        ErrHandler["Sanitized Error Handler\n(error-handler.js)"]
    end

    subgraph Controllers["Controller Layer (Thin HTTP + Zod DTO Whitelists)"]
        PatCtrl["patient.controller.js\n(patient.dto.js)"]
        ApptCtrl["appointment.controller.js"]
    end

    subgraph Services["Service Layer (Business Logic, BOLA, No Mongoose Imports)"]
        PatSvc["PatientService\n- Clinic scoping & BOLA\n- Soft delete (deactivated, deletedAt)"]
        ScanSvc["NoShowDetectionService\n- Batch scan (batchSize)\n- Independent batch commits\n- Chronic >2 in 90d check"]
        RecSvc["RecoveryTrackingService\n- 7-day recovery window\n- Service-layer BOLA\n- Rebook / Attend / Expire"]
        AnaSvc["NoShowAnalyticsService\n- Cursor pagination\n- Encrypted opaque cursors"]
    end

    subgraph SideEffects["Observability & External Mocks"]
        Audit["Pino Audit Loggers\n(PHI-free, HMAC opaque refs)"]
        Notify["Notification Provider Mock\n(SMS / Push Outreach & Care Gap Alerts)"]
    end

    subgraph Repositories["Repository Layer (Mongoose Queries Only)"]
        PatRepo["PatientRepository\n(clinicId scoped)"]
        ApptRepo["AppointmentRepository\n(version-conditional updates, cursor queries)"]
        StateRepo["ScanStateRepository\n(lastCursor checkpoints, scan leases)"]
    end

    subgraph DB["MongoDB Collections & Indexes"]
        PatCol[("patients\n- {clinicId, ownerUserId, deactivated}\n- {clinicId, deactivated, deletedAt, updatedAt}")]
        ApptCol[("appointments\n- version key (__v)\n- composite scan & analytics indexes")]
        StateCol[("scanstates\n- lastCursor, lease metadata")]
    end

    Client -->|"Bearer JWT"| Router
    Router --> Auth
    Auth --> PatCtrl
    Auth --> ApptCtrl
    PatCtrl --> PatSvc
    ApptCtrl --> ScanSvc
    ApptCtrl --> RecSvc
    ApptCtrl --> AnaSvc

    PatSvc --> PatRepo
    ScanSvc --> ApptRepo
    ScanSvc --> StateRepo
    RecSvc --> ApptRepo
    AnaSvc --> ApptRepo

    PatSvc -.-> Audit
    ScanSvc -.-> Audit
    ScanSvc -.-> Notify
    RecSvc -.-> Audit
    AnaSvc -.-> Audit

    PatRepo --> PatCol
    ApptRepo --> ApptCol
    StateRepo --> StateCol

    Controllers -.-> ErrHandler
```

---

## 2. Missed Appointment Detection & Recovery Flow

```mermaid
sequenceDiagram
    autonumber
    actor Admin as Admin / Scheduler
    actor Patient as Patient (JWT)
    participant API as Express API + JWT Auth
    participant Scan as NoShowDetectionService
    participant Rec as RecoveryTrackingService
    participant Repo as Appointment & ScanState Repos
    participant Notify as Notification Mock
    participant Audit as PHI-Free Audit Logger

    Admin->>API: POST /scan/no-shows { batchSize, cursor }
    API->>API: Verify JWT (HS256/RS256, exp/iat/nbf) & role=admin
    Note over API: Non-admin returns 403 ADMIN_REQUIRED
    API->>Scan: Trigger batch scan (async jobId)
    loop For each batch (size = batchSize)
        Scan->>Repo: Fetch scheduled appointments where scheduledEnd < now (composite index)
        Scan->>Repo: Conditional update -> status=no-show, noShowAt=now (excludes valid cancellations)
        Scan->>Audit: Log no-show transition (HMAC opaque ref, no PHI)
        Scan->>Notify: Send personalized SMS/Push recovery outreach
        Scan->>Repo: Count patient no-shows in rolling 90-day window
        alt > 2 no-shows in 90 days (Chronic)
            Scan->>Notify: Escalate care-gap alert to Care Coordinator
            Scan->>Audit: Log care-gap escalation
        end
        Scan->>Repo: Persist lastCursor in ScanState (independent batch commit)
    end

    Patient->>API: GET /appointments/:id/recovery
    API->>Rec: getRecoveryStatus(actor, appointmentId)
    Rec->>Repo: Fetch appointment scoped to clinicId
    Rec->>Rec: BOLA check (owner patient or authorised clinic staff)
    Note over Rec: Unauthorized returns 403 FORBIDDEN_RESOURCE
    Rec->>Audit: Log recovery read event
    Rec-->>Patient: 200 OK { recoveryStatus, ... }

    Note over Rec,Repo: When patient rebooks & attends within 7 days -> recoveryStatus = attended\nWhen 7-day window lapses without rebook -> recoveryStatus = expired
```

---

## 3. Patient Records Request Flow (Remediated)

```mermaid
flowchart LR
    Req["HTTP Request\n(POST / GET / PATCH / DELETE /patients)"]
    JWT["auth.js\nPin HS256/RS256\nValidate exp/iat/nbf"]
    DTO["patient.dto.js\nStrict Zod Whitelist\n(no clinicId/ownerUserId in body)"]
    Svc["PatientService\nDerive clinicId & ownerUserId from JWT\nEnforce BOLA (403 FORBIDDEN_RESOURCE)\nSoft Delete Only (deactivated, deletedAt)"]
    Repo["PatientRepository\nClinic-scoped Mongoose queries"]
    Aud["audit.logger.js\nPHI-free structured audit event"]

    Req --> JWT --> DTO --> Svc --> Repo
    Svc -.-> Aud
```
