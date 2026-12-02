# Module — Files

**Status:** implemented and tested (20 tests) · **PRD:** §58, §72, §103; D28
**Code:** `src/files/` · **Tests:** `tests/files.test.ts`

Medical certificates are the most sensitive data in the system, so this module
is mostly about who may read a file and when it stops existing.

---

## Endpoints

| Method | Path | Notes |
|---|---|---|
| POST | `/files` | multipart, `purpose=MEDICAL_CERTIFICATE\|PROFILE_IMAGE` |
| GET | `/files/:id/download-url` | short-lived signed URL, authorized and audited |

---

## Storage

MinIO locally, S3 later — the same S3 API, so moving to AWS is an endpoint and
credential change rather than a code change (TECH_STACK §54). `forcePathStyle`
is what lets one client address both.

**The bucket is never public.** Downloads go through an authorized endpoint that
mints a 5-minute signed URL. A leaked link is therefore not a lasting exposure.

Object keys are opaque UUIDs, not filenames: `mri-report-2026.pdf` uploads as
`medical_certificate/{uuid}.pdf`. The filename itself can disclose a medical
condition, and keys surface in logs and proxies.

Uploads are held in memory, not written to a temp file — a temp file containing
a medical document is one more place it can leak.

---

## Who may read a file (PRD §72)

| Caller | Medical certificate | Profile image |
|---|---|---|
| Owning employee | ✅ | ✅ |
| Another employee | ❌ | ❌ |
| **Department Admin** | ❌ `CONFIDENTIAL_DOCUMENT` | ✅ |
| HR Admin / Super Admin | ✅ | ✅ |

Department Admin is refused deliberately: they cannot approve leave (D30), so
they have no reason to read a subordinate's medical documents.

Every read of a private document is audited (PRD §72).

---

## The gap this module closed

Leave previously accepted `medicalCertificateFileId` as **any well-formed
UUID** — the database enforced that sick leave beyond one day *had* an id, but
nothing checked it pointed at a real, readable document.

`assertUsableCertificate()` now verifies the file exists, was uploaded as a
certificate **by that employee**, and is not already attached to another
request. An employee could otherwise have referenced a colleague's certificate.

---

## Retention purge (D28)

Certificates are kept **1 year**, then purged. This is the only scheduled job in
the system that destroys data, so it is deliberately conservative:

- Deletes the **bytes** and stamps `purgedAt`; the row survives, so an approved
  leave still shows a certificate was supplied and has since expired (PRD §98).
  Downloads then return `410 FILE_PURGED`.
- **Never touches a certificate on a request still `PENDING`.**
- `dryRun` reports what would go without deleting anything.
- Every deletion is audited as a `SYSTEM` action (PRD §97).

`LeaveRequest.medicalCertificateFileId` is `onDelete: Restrict` precisely so the
job cannot orphan or silently rewrite an approved leave record.

Retention days, allowed types, and max size are `SystemSetting` values, not
constants — retention policy is exactly the kind of thing that changes.

---

## Not built here

- The purge has no **schedule** yet; it runs on demand until the scheduler
  module exists.
- Profile images are uploadable but `PATCH /me/profile` does not yet accept
  `profileImageId`.
