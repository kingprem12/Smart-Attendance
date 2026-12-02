# Module — Reimbursement

**Status:** implemented and tested (37 backend tests, 33 web tests) · **PRD:** §117b
**Code:** `src/reimbursement/`, `apps/admin/src/features/reimbursement/`,
`apps/admin/src/pages/{ReimbursementPage,ClaimsPage,ExpenseCategoriesPage}.tsx`,
`apps/admin/src/employee/pages/ReimbursementPage.tsx` · **Tests:**
`tests/reimbursement.test.ts`, `src/pages/__tests__/{ClaimsPage,ExpenseCategoriesPage}.test.tsx`,
`src/employee/__tests__/ReimbursementPage.test.tsx`

Built 2026-10-16. An employee claims back what they spent for DENDO; HR
approves it and records when it was paid.

---

## It is not salary

A claim never appears on a payslip and is paid separately (D86). The
reimbursement tables and the payroll tables do not reference each other, and no
code path crosses between them — which is why this is its own module rather
than a tab inside payroll.

---

## Endpoints

| Method | Path | Who |
|---|---|---|
| GET | `/reimbursement/categories` | any authenticated — the employee needs the picker (they see only the ones in use) |
| POST/PATCH/DELETE | `/reimbursement/categories`, `/:id` | Super, HR |
| POST | `/reimbursement/claims` | **employee only** |
| GET | `/reimbursement/claims` | Super, HR — **and an employee, narrowed to their own** |
| GET | `/reimbursement/claims/totals` | the same |
| GET | `/reimbursement/claims/:id` | the same |
| PATCH | `/reimbursement/claims/:id/decision` | Super, HR |
| POST | `/reimbursement/claims/:id/pay` | Super, HR |
| POST | `/reimbursement/claims/:id/cancel` | **employee only**, their own |

**A Department Admin reaches none of it**, including their own department's
claims. A claim says what somebody spent and what DENDO owes them, so it
follows payroll's line (D84) rather than leave's. The three employee-reachable
reads carry that check in the **service**, because a route guard cannot gate
what an employee must also reach — the lesson from the payroll leak, applied
here before it could happen again, and tested.

---

## Rules enforced

### A bill above 100, and no maximum

`reimbursementReceiptRequiredAbove` is a setting, default 100. Above it a claim
without a bill is `RECEIPT_REQUIRED`; at or below it the bill is optional.

There is deliberately **no maximum claim** (D88). A cap would not stop the
spending that already happened — it would stop the claim being recorded.

### A bill is checked, not just referenced

`assertUsableReceipt` refuses another employee's upload
(`RECEIPT_NOT_YOURS`), a file uploaded for something else (`NOT_A_RECEIPT`), a
bill already on another claim (`RECEIPT_ALREADY_USED`) and one whose bytes have
been purged. Without it a well-formed UUID would be enough to attach somebody
else's document.

### Wider formats than a medical certificate

PDF, JPEG, PNG, WebP, HEIC and HEIF. A certificate excludes JPEG because lossy
compression blurs small print on a scan (D28); a bill is normally a phone
photograph of a paper slip, and HEIC is what an iPhone produces by default
(D89).

### Approve, then pay

Two steps (D90). `APPROVED` says DENDO owes it; `PAID` says it has gone, with
the mode and an optional note. Paying something never approved is
`CLAIM_NOT_APPROVED`; paying twice is `ALREADY_PAID`. A rejection requires a
reason, and the reason reaches the employee.

The gap between the two is a real number — "approved, not yet paid" is its own
total on the queue, because nothing else would tell HR what is outstanding.

### Withdraw only before a decision

`CLAIM_ALREADY_DECIDED` after that — the same rule as a leave request (D70, PRD
§64). One employee withdrawing another's is a 404, not a 403.

### The date spent is in the past

`SPENT_ON_IN_FUTURE`. A future date is a typo, and it would sit in the queue
looking like a prediction.

### Categories keep their names

A claim stores the category name as it was when filed (D87), so renaming or
removing a category leaves filed claims alone. Removal is refused while a claim
under it still awaits a decision (`CATEGORY_HAS_OPEN_CLAIMS`) — retiring it is
what HR usually wants, and the UI says so.

---

## Configurable, not constant

| Thing | Where |
|---|---|
| Which categories exist, their order, whether each is in use | `ExpenseCategory`, from the panel |
| The amount above which a bill is required | Settings → **Reimbursement**, Super Admin only (`reimbursementReceiptRequiredAbove`) |
| How a payment was made | typed when marking paid |

---

## Open question

None open. All five questions this module started with are answered in
BACKLOG.md.

---

## Not built here

- **No limit of any kind**, per DENDO — not per claim, not per month.
- **No bank payment file.** Marking a claim paid records what happened; paying
  it happens in the bank, as with payroll.
- **No retention purge for bills.** Medical certificates are purged after a
  year (D28); nobody asked for the same on bills, and a paid claim's evidence
  is the kind of thing an audit wants. The `onDelete: Restrict` on the receipt
  means a future purge job cannot orphan one by accident.
- **No employee-side editing.** A claim is withdrawn and re-filed, like a leave
  request.
