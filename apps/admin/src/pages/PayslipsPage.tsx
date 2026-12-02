import { type FormEvent, useEffect, useMemo, useState } from 'react'
import { Download, FileText, Pencil, Plus, Trash2, Wand2 } from 'lucide-react'
import { useEmployeesQuery } from '@/features/employees/employeesApi'
import { EMPLOYEE_PAGE_SIZE, employeePickerNote } from '@/lib/employeePicker'
import {
  type Payslip, type PayslipStatus,
  useDeletePayslipMutation, useGeneratePayslipMutation, usePayComponentsQuery,
  usePayslipsQuery, usePublishPayslipMutation, useUpdatePayslipMutation,
  useLazyPayslipSuggestionQuery, useSalaryHistoryQuery,
  type PayslipSuggestion,
} from '@/features/payroll/payrollApi'
import { parseApiError } from '@/lib/apiError'
import { clearPayslipPrintRules, printPayslip } from '@/lib/printPayslip'
import { employmentTypeLabel, formatDate, formatMoney, formatMonth } from '@/lib/utils'
import { Badge, Button, Input, Label } from '@/components/ui'
import { Dialog, FormError, Select } from '@/components/ui/dialog'
import { Pagination, TablePanel, TBody, TD, TH, THead, TR, TableState } from '@/components/ui/table'
import { currentMonth } from './ReportsPage'
import { PayslipDocument } from '@/components/PayslipDocument'
import { useBrandLogo } from '@/components/BrandLogo'

interface LineDraft {
  name: string
  type: 'EARNING' | 'DEDUCTION'
  amount: string
}

/** The five figures a payslip states about the month, in the order they read. */
const ATTENDANCE_LABEL = {
  workingDays: 'Working',
  paymentDays: 'Payment',
  absentDays: 'Absent',
  lossOfPayDays: 'Loss of pay',
  unmarkedDays: 'Unmarked',
} as const

const toDrafts = (payslip: Payslip): LineDraft[] =>
  payslip.lines.map((line) => ({ name: line.name, type: line.type, amount: String(line.amount) }))

const sumOf = (lines: LineDraft[], type: 'EARNING' | 'DEDUCTION') =>
  lines
    .filter((line) => line.type === type)
    .reduce((total, line) => total + (Number(line.amount) || 0), 0)

/**
 * The payslip run (DENDO, 2026-10-15).
 *
 * HR generates a draft, which arrives prefilled from the component library,
 * corrects every figure by hand — pay cuts for unauthorised leave are HR's
 * judgement, not a formula — and then issues it. Issuing is the point of no
 * return: the employee can see it and nobody can change it.
 */
export const PayslipsPage = () => {
  const [page, setPage] = useState(1)
  const [month, setMonth] = useState(currentMonth())
  const [status, setStatus] = useState<PayslipStatus | ''>('')
  const [employeeId, setEmployeeId] = useState('')

  const { data, isLoading, isError, refetch } = usePayslipsQuery({
    page, pageSize: 20,
    ...(month ? { month } : {}),
    ...(status ? { status } : {}),
    ...(employeeId ? { employeeId } : {}),
  })
  const { data: employees } = useEmployeesQuery({
    pageSize: EMPLOYEE_PAGE_SIZE, status: 'ACTIVE',
  })

  const [generatePayslip, { isLoading: isGenerating }] = useGeneratePayslipMutation()
  const [updatePayslip, { isLoading: isSavingLines }] = useUpdatePayslipMutation()
  const [publishPayslip, { isLoading: isPublishing }] = usePublishPayslipMutation()
  const [deletePayslip] = useDeletePayslipMutation()

  const [generating, setGenerating] = useState(false)
  const [editing, setEditing] = useState<Payslip | null>(null)
  const [viewing, setViewing] = useState<Payslip | null>(null)
  const logoUrl = useBrandLogo()
  const [confirmPublish, setConfirmPublish] = useState<Payslip | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<Payslip | null>(null)
  const [rowError, setRowError] = useState<string | null>(null)

  // --- generate

  const [genEmployee, setGenEmployee] = useState('')
  const [genMonth, setGenMonth] = useState(currentMonth())
  const [genPayDate, setGenPayDate] = useState('')
  /**
   * The library, narrowed to the chosen person (Raj, 2026-10-21).
   *
   * A full-timer is never offered Basic Stipend and an intern never Basic
   * Salary. The server decides from the component's own `appliesTo`, not from
   * its name.
   */
  const chosenPerson = employees?.data.find((e) => e.id === genEmployee)
  const { data: components } = usePayComponentsQuery(
    chosenPerson ? { forEmployeeType: chosenPerson.type } : undefined,
  )
  const [genMode, setGenMode] = useState('Bank Transfer')
  /**
   * The breakdown being built, one row per component.
   *
   * Each carries its own calculation and value so HR can set what THIS
   * payslip starts at without editing a library default that applies to
   * everybody (Raj, 2026-10-20). Prefilled from the component, so leaving a
   * row alone behaves exactly as it did before.
   */
  const [genLines, setGenLines] = useState<
    Record<string, { on: boolean; calculation: 'FIXED' | 'PERCENT_OF_GROSS'; value: string }>
  >({})
  const [genError, setGenError] = useState<ReturnType<typeof parseApiError> | null>(null)

  /**
   * The month worked and the leave summary (DENDO, 2026-10-20).
   *
   * Both are typed by hand. "Fill from records" asks the HRMS what it knows
   * and drops the answer into these fields, where HR can still change it —
   * the system suggests, HR decides.
   */
  const [genAttendance, setGenAttendance] = useState<Record<string, string>>({})
  const [genLeave, setGenLeave] = useState<
    { label: string; allocated: string; used: string; balance: string }[]
  >([])
  const [genGrossYtd, setGenGrossYtd] = useState('')
  const [genLineYtd, setGenLineYtd] = useState<Record<string, string>>({})
  const [fetchSuggestion, { isFetching: isSuggesting }] = useLazyPayslipSuggestionQuery()
  const [suggestNote, setSuggestNote] = useState<string | null>(null)
  /**
   * The last reading from the HRMS, kept so filling one field does not go back
   * to the server for the other four (Raj, 2026-10-21).
   */
  const [reading, setReading] = useState<PayslipSuggestion | null>(null)
  /**
   * The three blocks arrive filled and locked (Raj, 2026-10-21).
   *
   * They are what the records say, which is right far more often than not;
   * unlocking is the exception, so the figures read as settled rather than as
   * something waiting to be typed.
   */
  const [editingBlock, setEditingBlock] = useState<Record<string, boolean>>({})
  const isEditing = (block: string) => editingBlock[block] === true
  const toggleEditing = (block: string) =>
    setEditingBlock((current) => ({ ...current, [block]: !current[block] }))

  const offered = useMemo(() => components?.filter((c) => c.isActive) ?? [], [components])
  const pickerNote = employeePickerNote(employees?.data.length, employees?.meta.total)

  /**
   * The monthly figure the loss-of-pay deduction is a fraction of.
   *
   * Fetched because the dialog has to be able to SHOW what a day costs while
   * HR types the days — until 22 October the month-worked block changed
   * nothing on the payslip, which read as the figure being wrong rather than
   * as the block being decorative (Raj).
   *
   * The one in force at the END of the month being paid, which is the rule
   * the server generates against.
   */
  const { data: genSalaryHistory } = useSalaryHistoryQuery(genEmployee, { skip: !genEmployee })
  const genMonthlyGross = (() => {
    if (!genMonth || !genSalaryHistory?.length) return 0
    const [year, month] = genMonth.split('-').map(Number)
    if (!year || !month) return 0
    const monthEnd = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10)
    const inForce = genSalaryHistory
      .filter((row) => row.effectiveFrom <= monthEnd)
      .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom))[0]
    return inForce ? inForce.monthlyGross : 0
  })()

  /**
   * What the payslip will come to, shown live.
   *
   * A preview: the server prices loss of pay itself and is the authority, so
   * a stray paisa here is possible and harmless. What matters is that raising
   * the days visibly moves the net, which is what was reported missing.
   */
  const genPreview = (() => {
    const workingDays = Number(genAttendance.workingDays ?? 0)
    const lopDays = Number(genAttendance.lossOfPayDays ?? 0)
    const round2 = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100

    let earnings = 0
    let deductions = 0
    for (const component of offered) {
      const line = genLines[component.id]
      if (!line?.on) continue
      const value = Number(line.value || 0)
      const amount = line.calculation === 'PERCENT_OF_GROSS'
        ? round2((genMonthlyGross * value) / 100)
        : round2(value)
      if (component.type === 'EARNING') earnings += amount
      else deductions += amount
    }

    const perDay = workingDays > 0 ? round2(genMonthlyGross / workingDays) : 0
    const lop = workingDays > 0 && lopDays > 0
      ? round2((genMonthlyGross / workingDays) * lopDays)
      : 0

    return {
      earnings: round2(earnings),
      deductions: round2(deductions),
      perDay,
      lop,
      lopDays,
      workingDays,
      net: round2(earnings - deductions - lop),
    }
  })()

  const openGenerate = () => {
    setGenError(null)
    setGenEmployee('')
    setGenMonth(month || currentMonth())
    // Left empty deliberately: the date the money actually lands is different
    // every month, so there is no sensible default to offer.
    setGenPayDate('')
    setGenAttendance({})
    setReading(null)
    setEditingBlock({})
    setGenLeave([])
    setGenGrossYtd('')
    setGenLineYtd({})
    setSuggestNote(null)
    setGenLines(
      Object.fromEntries(
        offered.map((component) => [
          component.id,
          {
            on: true,
            calculation: component.calculation,
            value: String(component.defaultValue),
          },
        ]),
      ),
    )
    setGenerating(true)
  }

  /** Reads the month once, and remembers it for the per-field buttons. */
  const readRecords = async () => {
    if (!genEmployee || !genMonth) {
      setSuggestNote('Choose the person and the month first.')
      return null
    }
    setSuggestNote(null)
    setGenError(null)
    try {
      const found = await fetchSuggestion({ employeeId: genEmployee, month: genMonth }).unwrap()
      setReading(found)
      return found
    } catch (caught) {
      setGenError(parseApiError(caught))
      return null
    }
  }

  /**
   * Fills one figure from the records, leaving the rest as HR left them.
   *
   * Raj asked for each of the five to be fillable on its own as well as
   * together: HR often trusts the register for working days while knowing
   * better than it does about an absence.
   */
  const fillOneFromRecords = async (key: keyof typeof ATTENDANCE_LABEL) => {
    const found = reading ?? (await readRecords())
    if (!found) return
    setGenAttendance((current) => ({ ...current, [key]: String(found.attendance[key]) }))
    setSuggestNote(`Filled ${ATTENDANCE_LABEL[key].toLowerCase()} from the records.`)
  }

  const applyReading = (found: PayslipSuggestion) => {
    {
      setGenAttendance(
        Object.fromEntries(Object.entries(found.attendance).map(([k, v]) => [k, String(v)])),
      )
      setGenLeave(
        found.leave.map((pool) => ({
          label: pool.label,
          allocated: String(pool.allocated),
          used: String(pool.used),
          balance: String(pool.balance),
        })),
      )
      setGenGrossYtd(String(found.yearToDate.grossYearToDate))
      setGenLineYtd(
        Object.fromEntries(found.yearToDate.lines.map((l) => [l.name, String(l.amount)])),
      )
      setSuggestNote(
        found.yearToDate.payslipsCounted === 0
          ? 'From attendance and leave. No payslips have been issued this year, so year to date is zero.'
          : `From the records, counting ${found.yearToDate.payslipsCounted} issued payslip(s) since ${formatDate(found.yearToDate.leaveYearStart)}.`,
      )
    }
  }

  const fillFromRecords = async () => {
    const found = await readRecords()
    if (found) applyReading(found)
  }

  /**
   * Fills the three blocks as soon as there is a person and a month.
   *
   * HR should not have to ask for figures the system already has — the button
   * is there to re-read them after a correction, not to get them in the first
   * place.
   */
  useEffect(() => {
    if (!generating || !genEmployee || !genMonth) return
    let cancelled = false
    void (async () => {
      const found = await readRecords()
      // The dialog may have moved on while the request was in flight; applying
      // a reading for a different person would be worse than none.
      if (!cancelled && found) applyReading(found)
    })()
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [generating, genEmployee, genMonth])

  const numbersOnly = (values: Record<string, string>) =>
    Object.fromEntries(
      Object.entries(values)
        .filter(([, v]) => v !== '' && !Number.isNaN(Number(v)))
        .map(([k, v]) => [k, Number(v)]),
    )

  const onGenerate = async (event: FormEvent) => {
    event.preventDefault()
    setGenError(null)
    try {
      const created = await generatePayslip({
        employeeId: genEmployee,
        month: genMonth,
        payDate: genPayDate,
        components: offered
          .filter((component) => genLines[component.id]?.on)
          .map((component) => {
            const line = genLines[component.id]!
            return {
              componentId: component.id,
              calculation: line.calculation,
              value: Number(line.value || 0),
            }
          }),
        ...(genMode.trim() ? { paymentMode: genMode.trim() } : {}),
        ...(Object.keys(numbersOnly(genAttendance)).length
          ? { attendance: numbersOnly(genAttendance) }
          : {}),
        ...(genLeave.length
          ? {
              leaveLines: genLeave.map((pool) => ({
                label: pool.label,
                allocated: Number(pool.allocated || 0),
                used: Number(pool.used || 0),
                balance: Number(pool.balance || 0),
              })),
            }
          : {}),
        ...(genGrossYtd ? { grossYearToDate: Number(genGrossYtd) } : {}),
        ...(Object.keys(genLineYtd).length
          ? {
              lineYearToDate: Object.entries(genLineYtd)
                .filter(([, v]) => v !== '')
                .map(([name, amount]) => ({ name, amount: Number(amount) })),
            }
          : {}),
      }).unwrap()
      setGenerating(false)
      // Straight into the figures — a prefilled draft is never the final one.
      setLines(toDrafts(created))
      setEditPayDate(created.payDate)
      setEditing(created)
    } catch (caught) {
      setGenError(parseApiError(caught))
    }
  }

  // --- edit

  const [lines, setLines] = useState<LineDraft[]>([])
  const [editPayDate, setEditPayDate] = useState('')
  const [editError, setEditError] = useState<ReturnType<typeof parseApiError> | null>(null)

  const openEdit = (payslip: Payslip) => {
    setEditError(null)
    setLines(toDrafts(payslip))
    setEditPayDate(payslip.payDate)
    setEditing(payslip)
  }

  const setLine = (index: number, patch: Partial<LineDraft>) =>
    setLines((current) => current.map((line, i) => (i === index ? { ...line, ...patch } : line)))

  const onSaveLines = async (event: FormEvent) => {
    event.preventDefault()
    if (!editing) return
    setEditError(null)
    try {
      const saved = await updatePayslip({
        id: editing.id,
        body: {
          payDate: editPayDate,
          lines: lines.map((line) => ({
            name: line.name.trim(),
            type: line.type,
            amount: Number(line.amount) || 0,
          })),
        },
      }).unwrap()
      setEditing(saved)
      setLines(toDrafts(saved))
    } catch (caught) {
      setEditError(parseApiError(caught))
    }
  }

  // --- issue and discard

  const publish = async (payslip: Payslip) => {
    setRowError(null)
    try {
      await publishPayslip(payslip.id).unwrap()
      setConfirmPublish(null)
      if (editing?.id === payslip.id) setEditing(null)
    } catch (caught) {
      setRowError(parseApiError(caught).message)
    }
  }

  const discard = async (payslip: Payslip) => {
    setRowError(null)
    try {
      await deletePayslip(payslip.id).unwrap()
      setConfirmDelete(null)
    } catch (caught) {
      setRowError(parseApiError(caught).message)
    }
  }

  const editTotals = {
    earnings: sumOf(lines, 'EARNING'),
    deductions: sumOf(lines, 'DEDUCTION'),
  }

  return (
    <div>

      {rowError ? <div className="mb-4"><FormError message={rowError} /></div> : null}

      <TablePanel
        title="Issued payslips"
        action={
          <Button onClick={openGenerate}>
            <Plus className="h-4 w-4" />
            Generate payslip
          </Button>
        }
        count={data?.meta.total}
        filters={<>
          <div className="space-y-1.5">
            <Label htmlFor="payslip-month">Month</Label>
            <Input
              id="payslip-month" type="month" className="w-[11rem]" value={month}
              onChange={(e) => { setMonth(e.target.value); setPage(1) }}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="payslip-status">Status</Label>
            <Select
              id="payslip-status" className="w-[10rem]" value={status}
              onChange={(e) => { setStatus(e.target.value as PayslipStatus | ''); setPage(1) }}
            >
              <option value="">All</option>
              <option value="DRAFT">Draft</option>
              <option value="PUBLISHED">Issued</option>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="payslip-employee">Person</Label>
            <Select
              id="payslip-employee" className="w-[16rem]" value={employeeId}
              onChange={(e) => { setEmployeeId(e.target.value); setPage(1) }}
            >
              <option value="">Everyone</option>
              {employees?.data.map((employee) => (
                <option key={employee.id} value={employee.id}>
                  {employee.employeeCode} — {employee.firstName} {employee.lastName}
                </option>
              ))}
            </Select>
          </div>
        </>}
        footer={data ? (
            <Pagination
              page={data.meta.page}
              pageSize={data.meta.pageSize}
              total={data.meta.total}
              totalPages={data.meta.totalPages}
              onPage={setPage}
            />
        ) : null}
      >
        <THead>
          <TR>
            <TH>Person</TH>
            <TH>Month</TH>
            <TH>Gross</TH>
            <TH>Earnings</TH>
            <TH>Deductions</TH>
            <TH>Net pay</TH>
            <TH>Pay date</TH>
            <TH>Status</TH>
            <TH className="text-right">Actions</TH>
          </TR>
        </THead>
        <TBody>
          <TableState
            isLoading={isLoading}
            isError={isError}
            isEmpty={!data?.data.length}
            colSpan={9}
            emptyTitle="No payslips for this month"
            emptyDescription="Generate one for each person being paid."
            onRetry={refetch}
          >
            {data?.data.map((payslip) => (
              <TR key={payslip.id}>
                <TD>
                  <p className="font-medium">{payslip.employeeName}</p>
                  <p className="text-xs text-muted-foreground">{payslip.employeeCode}</p>
                </TD>
                <TD>{formatMonth(payslip.month)}</TD>
                <TD>{formatMoney(payslip.monthlyGross)}</TD>
                <TD>{formatMoney(payslip.totalEarnings)}</TD>
                <TD>{formatMoney(payslip.totalDeductions)}</TD>
                <TD className="font-medium">{formatMoney(payslip.netPay)}</TD>
                <TD>{formatDate(payslip.payDate)}</TD>
                <TD>
                  <Badge variant={payslip.status === 'PUBLISHED' ? 'success' : 'warning'}>
                    {payslip.status === 'PUBLISHED' ? 'Issued' : 'Draft'}
                  </Badge>
                </TD>
                <TD className="text-right">
                  <div className="flex justify-end gap-2">
                    <Button variant="ghost" size="sm" onClick={() => setViewing(payslip)}>
                      <FileText className="h-4 w-4" />
                      View
                    </Button>
                    {payslip.status === 'DRAFT' ? (
                      <>
                        <Button variant="outline" size="sm" onClick={() => openEdit(payslip)}>
                          Edit
                        </Button>
                        <Button size="sm" onClick={() => setConfirmPublish(payslip)}>
                          Issue
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`Discard the draft for ${payslip.employeeName}`}
                          onClick={() => setConfirmDelete(payslip)}
                        >
                          <Trash2 className="h-4 w-4 text-destructive" />
                        </Button>
                      </>
                    ) : null}
                  </div>
                </TD>
              </TR>
            ))}
          </TableState>
        </TBody>
      </TablePanel>

      {/* ---------------------------------------------------------- generate */}

      <Dialog
        open={generating}
        onClose={() => setGenerating(false)}
        size="wide"
        title="Generate a payslip"
        description="This creates a draft from the monthly figure on record. You set the final amounts next."
      >
        <form onSubmit={onGenerate} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="gen-employee">Employee or intern</Label>
            <Select
              id="gen-employee" required value={genEmployee}
              onChange={(e) => setGenEmployee(e.target.value)}
            >
              <option value="">Select…</option>
              {employees?.data.map((employee) => (
                <option key={employee.id} value={employee.id}>
                  {employee.employeeCode} — {employee.firstName} {employee.lastName} (
                  {employmentTypeLabel(employee.type)})
                </option>
              ))}
            </Select>
            {pickerNote ? (
              <p className="text-xs text-muted-foreground">{pickerNote}</p>
            ) : null}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="gen-month">Month being paid for</Label>
              <Input
                id="gen-month" type="month" required value={genMonth}
                onChange={(e) => setGenMonth(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="gen-pay-date">Pay date</Label>
              <Input
                id="gen-pay-date" type="date" required value={genPayDate}
                onChange={(e) => setGenPayDate(e.target.value)}
              />
              <p className="text-xs text-muted-foreground">
                The day the money actually reaches their account.
              </p>
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="gen-mode">Paid by</Label>
            <Input
              id="gen-mode" maxLength={60} value={genMode}
              onChange={(e) => setGenMode(e.target.value)}
            />
          </div>

          <div className="space-y-2">
            <Label>Breakdown</Label>
            <p className="text-xs text-muted-foreground">
              Tick the lines this person's payslip should have, and set what each starts at.
              Pick Basic Salary for an employee, Basic Stipend for an intern. Changing a
              figure here affects this payslip only — the library keeps its own default.
            </p>
            <div className="max-h-56 space-y-1.5 overflow-y-auto rounded-lg border border-border p-3">
              {offered.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No components yet — add them on the Components tab.
                </p>
              ) : (
  
                offered.map((component) => {
                  const line = genLines[component.id]
                  return (
                    <div
                      key={component.id}
                      className="flex flex-wrap items-center gap-2 border-b border-border/60 py-1.5 last:border-0"
                    >
                      <label className="flex min-w-[11rem] flex-1 items-center gap-2 text-sm">
                        <input
                          type="checkbox"
                          checked={line?.on ?? false}
                          onChange={(e) =>
                            setGenLines((current) => ({
                              ...current,
                              [component.id]: {
                                calculation: current[component.id]?.calculation ?? component.calculation,
                                value: current[component.id]?.value ?? String(component.defaultValue),
                                on: e.target.checked,
                              },
                            }))
                          }
                        />
                        <span className="flex-1">{component.name}</span>
                        <span className="text-xs text-muted-foreground">
                          {component.type === 'EARNING' ? 'Earning' : 'Deduction'}
                        </span>
                      </label>

                      {/* Disabled rather than hidden while the line is off, so
                          the row does not change shape as boxes are ticked. */}
                      <Select
                        aria-label={`${component.name} calculation`}
                        className="w-[8.5rem]"
                        disabled={!line?.on}
                        value={line?.calculation ?? component.calculation}
                        onChange={(e) =>
                          setGenLines((current) => ({
                            ...current,
                            [component.id]: {
                              ...current[component.id]!,
                              calculation: e.target.value as 'FIXED' | 'PERCENT_OF_GROSS',
                            },
                          }))
                        }
                      >
                        <option value="FIXED">Fixed ₹</option>
                        <option value="PERCENT_OF_GROSS">% of gross</option>
                      </Select>

                      <Input
                        aria-label={`${component.name} amount`}
                        className="w-[7rem]"
                        type="number"
                        min="0"
                        step="0.01"
                        max={
                          (line?.calculation ?? component.calculation) === 'PERCENT_OF_GROSS'
                            ? 100
                            : undefined
                        }
                        disabled={!line?.on}
                        value={line?.value ?? String(component.defaultValue)}
                        onChange={(e) =>
                          setGenLines((current) => ({
                            ...current,
                            [component.id]: {
                              ...current[component.id]!,
                              value: e.target.value,
                            },
                          }))
                        }
                      />
                    </div>
                  )
                })

              )}
            </div>
          </div>

          {/* ------------------------------------------- the month worked */}
          <div className="space-y-2 rounded-lg border border-border p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Label>The month worked</Label>
              <div className="flex items-center gap-2">
                <Button
                  type="button" variant={isEditing('month') ? 'secondary' : 'outline'} size="sm"
                  aria-label={isEditing('month') ? 'Done editing the month worked' : 'Edit the month worked'}
                  onClick={() => toggleEditing('month')}
                >
                  <Pencil className="h-4 w-4" />
                  {isEditing('month') ? 'Done' : 'Edit'}
                </Button>
                <Button
                  type="button" variant="ghost" size="sm"
                  disabled={isSuggesting}
                  title="Read the records again"
                  onClick={fillFromRecords}
                >
                  <Wand2 className="h-4 w-4" />
                  {isSuggesting ? 'Reading…' : 'Re-read'}
                </Button>
              </div>
            </div>
            <p className="text-xs text-muted-foreground">
              Taken from attendance and leave as soon as you choose the person and the month.
              Edit to change any of it; clear a figure and it is left off the payslip.
            </p>
            <div className="grid gap-3 sm:grid-cols-5">
              {(Object.keys(ATTENDANCE_LABEL) as (keyof typeof ATTENDANCE_LABEL)[]).map((key) => (
                <div key={key} className="space-y-1.5">
                  <Label htmlFor={`gen-${key}`} className="text-xs">
                    {ATTENDANCE_LABEL[key]}
                  </Label>
                  <div className="flex items-center gap-1">
                    <Input
                      id={`gen-${key}`} type="number" min="0" step="0.5"
                      disabled={!isEditing('month')}
                      value={genAttendance[key] ?? ''}
                      onChange={(e) =>
                        setGenAttendance({ ...genAttendance, [key]: e.target.value })
                      }
                    />
                    {/* While editing, each figure can be put back to what the
                        records say without touching the other four. */}
                    {isEditing('month') ? (
                      <Button
                        type="button" variant="ghost" size="icon"
                        className="h-8 w-8 shrink-0"
                        aria-label={`Fill ${ATTENDANCE_LABEL[key].toLowerCase()} from records`}
                        title="Put this one back to what the records say"
                        disabled={isSuggesting}
                        onClick={() => fillOneFromRecords(key)}
                      >
                        <Wand2 className="h-3.5 w-3.5" />
                      </Button>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
            {suggestNote ? (
              <p className="text-xs text-emerald-700" role="status">{suggestNote}</p>
            ) : null}

            {/* What the days are worth, said out loud. Loss of pay used to be
                printed and nothing more; it is now deducted, and the figure
                has to be visible while HR types rather than only after the
                draft is saved (Raj, 2026-10-22). */}
            {genPreview.lopDays > 0 ? (
              <p className="text-xs" role="status">
                {genPreview.workingDays > 0 ? (
                  <>
                    {genPreview.lopDays} unpaid day{genPreview.lopDays === 1 ? '' : 's'} ×{' '}
                    {formatMoney(genPreview.perDay)} a day ={' '}
                    <strong className="font-medium">{formatMoney(genPreview.lop)}</strong>,
                    deducted as its own line on the payslip.
                  </>
                ) : (
                  <span className="text-destructive">
                    Set the working days as well — a day of loss of pay is the monthly figure
                    divided by them, so without them there is nothing to price it against.
                  </span>
                )}
              </p>
            ) : null}
          </div>

          {/* ------------------------------------------------ what it comes to */}
          <div className="rounded-lg border border-border bg-muted/30 p-3">
            <dl className="flex flex-wrap items-center gap-x-8 gap-y-2">
              <div>
                <dt className="text-xs text-muted-foreground">Earnings</dt>
                <dd className="font-medium">{formatMoney(genPreview.earnings)}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Deductions</dt>
                <dd className="font-medium">{formatMoney(genPreview.deductions)}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Loss of pay</dt>
                <dd className="font-medium">{formatMoney(genPreview.lop)}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Net pay</dt>
                <dd className="text-lg font-semibold">{formatMoney(genPreview.net)}</dd>
              </div>
            </dl>
            <p className="mt-2 text-xs text-muted-foreground">
              A preview. The payslip is worked out on the server when you create the draft, and
              loss of pay is priced from the monthly figure on record
              {genMonthlyGross > 0 ? ` (${formatMoney(genMonthlyGross)})` : ''} rather than from
              the earnings above.
            </p>
          </div>

          {/* --------------------------------------------- the leave summary */}
          <div className="space-y-2 rounded-lg border border-border p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Label>Leave summary</Label>
              <div className="flex items-center gap-2">
                <Button
                  type="button" variant={isEditing('leave') ? 'secondary' : 'outline'} size="sm"
                  aria-label={isEditing('leave') ? 'Done editing the leave summary' : 'Edit the leave summary'}
                  onClick={() => toggleEditing('leave')}
                >
                  <Pencil className="h-4 w-4" />
                  {isEditing('leave') ? 'Done' : 'Edit'}
                </Button>
                {isEditing('leave') ? (
                  <Button
                    type="button" variant="ghost" size="sm"
                    onClick={() =>
                      setGenLeave([...genLeave, { label: '', allocated: '', used: '', balance: '' }])
                    }
                  >
                    <Plus className="h-4 w-4" />
                    Add a row
                  </Button>
                ) : null}
              </div>
            </div>
            {genLeave.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                No leave to show — choose the person and the month, and their balances appear
                here.
              </p>
            ) : (
              <div className="space-y-2">
                {/* Named above the columns: three unlabelled number boxes in a
                    row is a guess every time (Raj, 2026-10-21). */}
                <div className="flex flex-wrap items-center gap-2 text-[0.65rem] font-medium uppercase tracking-wider text-muted-foreground">
                  <span className="min-w-[8rem] flex-1">Type</span>
                  <span className="w-[5.5rem]">Allocated</span>
                  <span className="w-[5.5rem]">Used</span>
                  <span className="w-[5.5rem]">Balance</span>
                  {isEditing('leave') ? <span className="w-9" /> : null}
                </div>
                {genLeave.map((pool, index) => (
                  <div key={index} className="flex flex-wrap items-center gap-2">
                    <Input
                      aria-label={`Leave row ${index + 1} type`}
                      className="min-w-[8rem] flex-1" maxLength={60} value={pool.label}
                      placeholder="Casual Leave"
                      disabled={!isEditing('leave')}
                      onChange={(e) =>
                        setGenLeave(genLeave.map((p, i) =>
                          i === index ? { ...p, label: e.target.value } : p))
                      }
                    />
                    {(['allocated', 'used', 'balance'] as const).map((field) => (
                      <Input
                        key={field}
                        aria-label={`Leave row ${index + 1} ${field}`}
                        className="w-[5.5rem]" type="number" step="0.5"
                        placeholder="0"
                        disabled={!isEditing('leave')}
                        value={pool[field]}
                        onChange={(e) =>
                          setGenLeave(genLeave.map((p, i) =>
                            i === index ? { ...p, [field]: e.target.value } : p))
                        }
                      />
                    ))}
                    {isEditing('leave') ? (
                      <Button
                        type="button" variant="ghost" size="icon"
                        aria-label={`Remove leave row ${index + 1}`}
                        onClick={() => setGenLeave(genLeave.filter((_, i) => i !== index))}
                      >
                        <Trash2 className="h-4 w-4 text-destructive" />
                      </Button>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* ------------------------------------------------ year to date */}
          <div className="space-y-2 rounded-lg border border-border p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Label htmlFor="gen-gross-ytd">Gross year to date (₹)</Label>
              <Button
                type="button" variant={isEditing('ytd') ? 'secondary' : 'outline'} size="sm"
                aria-label={isEditing('ytd') ? 'Done editing year to date' : 'Edit year to date'}
                onClick={() => toggleEditing('ytd')}
              >
                <Pencil className="h-4 w-4" />
                {isEditing('ytd') ? 'Done' : 'Edit'}
              </Button>
            </div>
            <Input
              id="gen-gross-ytd" type="number" min="0" step="0.01" value={genGrossYtd}
              disabled={!isEditing('ytd')}
              onChange={(e) => setGenGrossYtd(e.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              Earned since April, counting issued payslips. Clear it and no year-to-date column
              is printed. DENDO began issuing payslips in October, so this year's figure is
              partial.
            </p>
          </div>

          <FormError message={genError?.message} fields={genError?.fields} />

          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setGenerating(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={isGenerating}>Create draft</Button>
          </div>
        </form>
      </Dialog>

      {/* -------------------------------------------------------------- edit */}

      <Dialog
        open={editing !== null}
        onClose={() => setEditing(null)}
        size="wide"
        title={editing ? `${editing.employeeName} — ${formatMonth(editing.month)}` : 'Payslip'}
        description={
          editing
            ? `Monthly gross on record: ${formatMoney(editing.monthlyGross)}. Set what is actually being paid, including any cut.`
            : undefined
        }
      >
        <form onSubmit={onSaveLines} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="edit-pay-date">Pay date</Label>
            <Input
              id="edit-pay-date" type="date" required value={editPayDate}
              onChange={(e) => setEditPayDate(e.target.value)}
            />
          </div>

          <div className="space-y-2">
            <Label>Lines</Label>
            <div className="space-y-2">
              {lines.map((line, index) => (
                <div key={index} className="flex items-center gap-2">
                  <Input
                    aria-label={`Line ${index + 1} name`}
                    className="flex-1" required maxLength={80} value={line.name}
                    onChange={(e) => setLine(index, { name: e.target.value })}
                  />
                  <Select
                    aria-label={`Line ${index + 1} kind`}
                    className="w-[7.5rem]" value={line.type}
                    onChange={(e) => setLine(index, { type: e.target.value as LineDraft['type'] })}
                  >
                    <option value="EARNING">Earning</option>
                    <option value="DEDUCTION">Deduction</option>
                  </Select>
                  <Input
                    aria-label={`Line ${index + 1} amount`}
                    className="w-[8rem]" type="number" min="0" step="0.01" value={line.amount}
                    onChange={(e) => setLine(index, { amount: e.target.value })}
                  />
                  <Button
                    type="button" variant="ghost" size="icon"
                    aria-label={`Remove line ${index + 1}`}
                    onClick={() => setLines(lines.filter((_, i) => i !== index))}
                  >
                    <Trash2 className="h-4 w-4 text-destructive" />
                  </Button>
                </div>
              ))}
            </div>
            <Button
              type="button" variant="outline" size="sm"
              onClick={() => setLines([...lines, { name: '', type: 'EARNING', amount: '0' }])}
            >
              <Plus className="h-4 w-4" />
              Add a line
            </Button>
          </div>

          <dl className="grid grid-cols-3 gap-2 rounded-lg bg-muted/60 p-3 text-sm">
            <div>
              <dt className="text-xs text-muted-foreground">Earnings</dt>
              <dd className="font-medium">{formatMoney(editTotals.earnings)}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Deductions</dt>
              <dd className="font-medium">{formatMoney(editTotals.deductions)}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Net pay</dt>
              <dd className="font-semibold">
                {formatMoney(editTotals.earnings - editTotals.deductions)}
              </dd>
            </div>
          </dl>

          <FormError message={editError?.message} fields={editError?.fields} />

          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setEditing(null)}>
              Close
            </Button>
            <Button type="submit" variant="secondary" disabled={isSavingLines}>
              Save draft
            </Button>
            <Button
              type="button"
              disabled={isPublishing}
              onClick={() => editing && setConfirmPublish(editing)}
            >
              Issue
            </Button>
          </div>
        </form>
      </Dialog>

      {/* -------------------------------------------------------------- view */}

      <Dialog
        open={viewing !== null}
        onClose={() => {
          clearPayslipPrintRules()
          setViewing(null)
        }}
        size="wide"
        title={viewing ? `Payslip — ${formatMonth(viewing.month)}` : 'Payslip'}
      >
        {viewing ? (
          <>
            <PayslipDocument payslip={viewing} logoUrl={logoUrl} />
            <div className="mt-5 flex justify-end print:hidden">
              <Button variant="outline" onClick={printPayslip}>
                <Download className="h-4 w-4" />
                Download or print
              </Button>
            </div>
          </>
        ) : null}
      </Dialog>

      {/* ------------------------------------------------------- confirmations */}

      <Dialog
        open={confirmPublish !== null}
        onClose={() => setConfirmPublish(null)}
        title="Issue this payslip?"
        description="The employee will be able to see and download it, and nothing on it can be changed afterwards. A mistake has to be corrected outside the system."
      >
        {confirmPublish ? (
          <dl className="mb-4 space-y-1 rounded-lg bg-muted/60 p-3 text-sm">
            <div className="flex justify-between">
              <dt className="text-muted-foreground">Person</dt>
              <dd className="font-medium">{confirmPublish.employeeName}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-muted-foreground">Month</dt>
              <dd>{formatMonth(confirmPublish.month)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-muted-foreground">Net pay</dt>
              <dd className="font-semibold">{formatMoney(confirmPublish.netPay)}</dd>
            </div>
          </dl>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => setConfirmPublish(null)}>Cancel</Button>
          <Button
            disabled={isPublishing}
            onClick={() => confirmPublish && publish(confirmPublish)}
          >
            Issue payslip
          </Button>
        </div>
      </Dialog>

      <Dialog
        open={confirmDelete !== null}
        onClose={() => setConfirmDelete(null)}
        title="Discard this draft?"
        description="Only a draft can be discarded. You can generate a fresh one for the same month afterwards."
      >
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => setConfirmDelete(null)}>Cancel</Button>
          <Button
            variant="destructive"
            onClick={() => confirmDelete && discard(confirmDelete)}
          >
            Discard
          </Button>
        </div>
      </Dialog>
    </div>
  )
}
