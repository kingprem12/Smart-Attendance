import { type FormEvent, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, KeyRound, Laptop, PauseCircle, Pencil, ShuffleIcon, UserCheck, UserX } from 'lucide-react'
import {
  useBankDetailQuery, useUpdateBankDetailMutation,
  useDepartmentHistoryQuery, useEmployeeQuery, useHoldEmployeeMutation,
  useResumeEmployeeMutation, useTerminateEmployeeMutation,
  useTransferDepartmentMutation, useUpdateCredentialsMutation,
} from '@/features/employees/employeesApi'
import { useDepartmentsQuery } from '@/features/departments/departmentsApi'
import {
  type LeavePool,
  useAdjustCasualLeaveBalanceMutation, useCasualLeaveBalanceQuery,
} from '@/features/leave/leaveBalanceApi'
import { useEmployeeAssetsQuery } from '@/features/assets/assetsApi'
import { EpfForm11Card } from '@/components/EpfForm11Card'
import { useRole } from '@/features/auth/useRole'
import { parseApiError } from '@/lib/apiError'
import { employmentTypeLabel, formatDate } from '@/lib/utils'
import {
  Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, ErrorState,
  Input, Label, PageHeader, Spinner,
} from '@/components/ui'
import { Dialog, FormError, Select } from '@/components/ui/dialog'
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table'

const Field = ({ label, value }: { label: string; value: string | null | undefined }) => (
  <div>
    <p className="text-xs uppercase tracking-wide text-muted-foreground">{label}</p>
    <p className="mt-0.5 text-sm">{value || '—'}</p>
  </div>
)

export const EmployeeDetailPage = () => {
  const { employeeId = '' } = useParams()
  const navigate = useNavigate()
  const { isOrgWide } = useRole()
  const { data: employee, isLoading, isError, refetch } = useEmployeeQuery(employeeId)
  const { data: history } = useDepartmentHistoryQuery(employeeId)

  const [editingPool, setEditingPool] = useState<LeavePool>('CASUAL')
  const [dialog, setDialog] = useState<
    'terminate' | 'transfer' | 'credentials' | 'balance' | 'hold' | 'bank' | null
  >(null)
  const [resume, { isLoading: resuming }] = useResumeEmployeeMutation()

  if (isLoading) {
    return <div className="flex justify-center py-16"><Spinner className="h-6 w-6" /></div>
  }
  if (isError || !employee) {
    return <ErrorState message="Could not load this employee." onRetry={refetch} />
  }

  const isTerminated = employee.status === 'TERMINATED'
  const isOnHold = employee.status === 'INACTIVE'

  return (
    <div>
      <Link to="/employees" className="mb-4 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" />
        Employees
      </Link>

      <PageHeader
        title={`${employee.firstName} ${employee.lastName}`}
        description={`${employee.employeeCode} · ${employee.currentDepartment?.name ?? 'No department'}`}
        action={
          isOrgWide && !isTerminated ? (
            <div className="flex gap-2">
              {isOnHold ? (
                // While held, the only useful action is bringing them back —
                // transferring or reissuing credentials for someone who cannot
                // log in is work that will need doing again on their return.
                <Button onClick={() => resume(employee.id)} disabled={resuming}>
                  <UserCheck className="h-4 w-4" />
                  Resume
                </Button>
              ) : (
                <>
                  <Button variant="outline" onClick={() => setDialog('transfer')}>
                    <ShuffleIcon className="h-4 w-4" />
                    Transfer
                  </Button>
                  <Button variant="outline" onClick={() => setDialog('credentials')}>
                    <KeyRound className="h-4 w-4" />
                    Credentials
                  </Button>
                  <Button variant="outline" onClick={() => setDialog('hold')}>
                    <PauseCircle className="h-4 w-4" />
                    Hold
                  </Button>
                  <Button variant="destructive" onClick={() => setDialog('terminate')}>
                    <UserX className="h-4 w-4" />
                    Terminate
                  </Button>
                </>
              )}
            </div>
          ) : null
        }
      />

      {isOnHold ? (
        <div className="mb-6 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm">
          <p className="font-medium text-amber-900">
            On hold since {formatDate(employee.heldAt)}
            {employee.expectedReturnOn ? ` · expected back ${formatDate(employee.expectedReturnOn)}` : ''}
          </p>
          {employee.holdReason ? (
            <p className="mt-1 text-amber-900">{employee.holdReason}</p>
          ) : null}
          <p className="mt-1 text-muted-foreground">
            Login is disabled and leave accrual is paused. Pending requests and the department
            assignment are untouched. Nothing restores the account automatically — use Resume.
          </p>
        </div>
      ) : null}

      {isTerminated ? (
        <div className="mb-6 rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm">
          <p className="font-medium text-destructive">
            Terminated on {formatDate(employee.terminatedAt)}
          </p>
          <p className="mt-1 text-muted-foreground">
            Login is disabled and all history is retained. Termination is permanent — a
            returning employee is created as a new record.
          </p>
        </div>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader><CardTitle className="text-base">Employment</CardTitle></CardHeader>
          <CardContent className="grid grid-cols-2 gap-4 sm:grid-cols-3">
            <Field label="Employee code" value={employee.employeeCode} />
            <Field label="Login email" value={employee.email} />
            <Field label="Type" value={employmentTypeLabel(employee.type)} />
            <Field label="Designation" value={employee.designation} />
            <Field label="Joining date" value={formatDate(employee.joiningDate)} />
            <div>
              <p className="text-xs uppercase tracking-wide text-muted-foreground">Status</p>
              <Badge
                className="mt-1"
                variant={isTerminated ? 'destructive' : isOnHold ? 'warning' : 'success'}
              >
                {/* "Inactive" is the stored value; "On hold" is what it means. */}
                {isOnHold ? 'On hold' : employee.status.charAt(0) + employee.status.slice(1).toLowerCase()}
              </Badge>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="text-base">Employee-managed</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            {/* These are the fields the employee edits in the app (PRD §13);
                admins see them but do not set them here. */}
            <Field label="Mobile" value={employee.mobileNumber} />
            {/* Employee-maintained, like the emergency contact beside it —
                read-only here because HR does not set it. */}
            <Field label="Blood group" value={employee.bloodGroup} />
            <Field label="Emergency contact" value={employee.emergencyName} />
            <Field label="Relationship" value={employee.emergencyRelation} />
            <Field label="Emergency mobile" value={employee.emergencyMobile} />
          </CardContent>
        </Card>
      </div>

      <CasualLeaveCard
        employeeId={employeeId}
        canEdit={isOrgWide && !isTerminated && !isOnHold}
        onEdit={(pool) => { setEditingPool(pool); setDialog('balance') }}
      />

      <AssetsHeldCard employeeId={employeeId} />

      <Card className="mt-4">
        <CardHeader>
          <CardTitle className="text-base">Department history</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <THead>
              <TR><TH>Department</TH><TH>From</TH><TH>To</TH></TR>
            </THead>
            <TBody>
              {history?.map((row) => (
                <TR key={row.id}>
                  <TD className="font-medium">{row.departmentName}</TD>
                  <TD>{formatDate(row.effectiveFrom)}</TD>
                  <TD>
                    {row.effectiveTo ? formatDate(row.effectiveTo) : <Badge variant="secondary">Current</Badge>}
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
          <p className="mt-3 text-xs text-muted-foreground">
            Past assignments are kept, so records made before a transfer still resolve to
            the department that applied at the time.
          </p>
        </CardContent>
      </Card>

      <TransferDialog
        open={dialog === 'transfer'} onClose={() => setDialog(null)}
        employeeId={employeeId} currentDepartmentId={employee.currentDepartment?.id}
        currentDesignation={employee.designation}
      />
      <CredentialsDialog
        open={dialog === 'credentials'} onClose={() => setDialog(null)} employeeId={employeeId}
      />
      <AdjustBalanceDialog
        open={dialog === 'balance'} onClose={() => setDialog(null)} employeeId={employeeId}
        pool={editingPool}
      />
      <BankDetailCard
        employeeId={employeeId}
        canManage={isOrgWide && !isTerminated}
        onEdit={() => setDialog('bank')}
      />

      {/* Provident-fund paperwork, kept apart from pay (D111). Org-wide only,
          like everything that touches somebody's statutory identifiers. */}
      {isOrgWide ? <EpfForm11Card employeeId={employeeId} /> : null}

      <HoldDialog
        open={dialog === 'hold'} onClose={() => setDialog(null)}
        employeeId={employeeId} name={`${employee.firstName} ${employee.lastName}`}
      />
      <BankDetailDialog
        open={dialog === 'bank'} onClose={() => setDialog(null)} employeeId={employeeId}
      />
      <TerminateDialog
        open={dialog === 'terminate'} onClose={() => setDialog(null)}
        employeeId={employeeId} name={`${employee.firstName} ${employee.lastName}`}
        onDone={() => navigate('/employees')}
      />
    </div>
  )
}

/**
 * What this person is holding (DENDO, 2026-10-16; PRD §117c).
 *
 * On the employee's own page because that is where somebody stands on the day
 * they leave: the open rows are the list of what has to come back, and a
 * leaving checklist is where assets usually go missing. It also says which
 * items the person never confirmed receiving, since that is the harder
 * conversation.
 */
const AssetsHeldCard = ({ employeeId }: { employeeId: string }) => {
  const { data, isLoading } = useEmployeeAssetsQuery({ employeeId })

  return (
    <Card className="mt-4">
      <CardHeader className="flex-row items-center justify-between space-y-0">
        <CardTitle className="text-base">Assets held</CardTitle>
        {data && data.outstanding > 0 ? (
          <Badge variant={data.awaitingConfirmation > 0 ? 'warning' : 'default'}>
            {data.outstanding} to come back
          </Badge>
        ) : null}
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <Spinner />
        ) : !data || data.data.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Nothing is assigned to this person.
          </p>
        ) : (
          <>
            <Table>
              <THead>
                <TR><TH>Tag</TH><TH>Asset</TH><TH>Since</TH><TH>Confirmed</TH></TR>
              </THead>
              <TBody>
                {data.data.map((holding) => (
                  <TR key={holding.assignmentId}>
                    <TD className="font-mono text-xs">{holding.tag}</TD>
                    <TD className="font-medium">{holding.name}</TD>
                    <TD>{formatDate(holding.assignedOn)}</TD>
                    <TD>
                      {holding.acknowledgedAt ? (
                        formatDate(holding.acknowledgedAt)
                      ) : (
                        <Badge variant="warning">Not confirmed</Badge>
                      )}
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
            <p className="mt-3 flex items-center gap-1.5 text-xs text-muted-foreground">
              <Laptop className="h-3.5 w-3.5" />
              These have to come back before this person leaves. Record each return on the
              Assets page.
            </p>
          </>
        )}
      </CardContent>
    </Card>
  )
}

/**
 * Casual Leave balance, with the accrual and consumption it is made of.
 *
 * The parts are shown rather than the balance alone: an admin about to change
 * the number needs to see whether it looks wrong because of a missing accrual
 * or because of leave already taken.
 */
const CasualLeaveCard = ({
  employeeId, canEdit, onEdit,
}: { employeeId: string; canEdit: boolean; onEdit: (pool: LeavePool) => void }) => {
  const { data, isLoading } = useCasualLeaveBalanceQuery(employeeId)

  return (
    <Card className="mt-4">
      <CardHeader>
        <CardTitle className="text-base">Leave balance</CardTitle>
        <CardDescription>
          Credited monthly and reset every April. Editing one records the difference in the
          ledger — nothing is overwritten.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {isLoading || !data ? (
          <Spinner className="h-5 w-5" />
        ) : (
          (data.pools ?? []).map((pool) => (
            <div key={pool.type}>
              <div className="mb-2 flex items-center justify-between gap-3">
                <p className="text-sm font-medium">{pool.label}</p>
                {canEdit ? (
                  <Button variant="outline" size="sm" onClick={() => onEdit(pool.type)}>
                    <Pencil className="h-4 w-4" />
                    Edit
                  </Button>
                ) : null}
              </div>
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                <div>
                  <p className="text-xs uppercase tracking-wide text-muted-foreground">Balance</p>
                  {/* Negative is legitimate — an admin may approve beyond the
                      balance (D22) — so it is coloured rather than hidden. */}
                  <p
                    className={`mt-0.5 text-2xl font-semibold ${pool.balance < 0 ? 'text-destructive' : ''}`}
                  >
                    {pool.balance}
                  </p>
                </div>
                <Field label="Accrued" value={String(pool.accruedTotal)} />
                <Field label="Consumed" value={String(pool.consumedTotal)} />
                <Field
                  label="Last credited"
                  value={pool.lastAccrualMonth ? formatDate(pool.lastAccrualMonth) : null}
                />
              </div>
            </div>
          ))
        )}
      </CardContent>
    </Card>
  )
}

/**
 * Sets the balance to a number the admin types.
 *
 * The current balance is shown inside the form because the ledger is
 * append-only: what gets stored is the difference between this figure and the
 * target, so an admin who cannot see the starting point cannot predict the
 * entry they are about to create.
 */
const AdjustBalanceDialog = ({
  open, onClose, employeeId, pool,
}: { open: boolean; onClose: () => void; employeeId: string; pool: LeavePool }) => {
  const { data } = useCasualLeaveBalanceQuery(employeeId, { skip: !open })
  const current = data?.pools?.find((p) => p.type === pool)
  const [adjust, { isLoading }] = useAdjustCasualLeaveBalanceMutation()
  const [error, setError] = useState<ReturnType<typeof parseApiError> | null>(null)

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError(null)
    const form = new FormData(event.currentTarget)
    try {
      await adjust({
        employeeId,
        targetBalance: Number(form.get('targetBalance')),
        reason: String(form.get('reason') || ''),
        type: pool,
      }).unwrap()
      onClose()
    } catch (caught) {
      setError(parseApiError(caught))
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={`Edit ${current?.label ?? 'leave'} balance`}
      description="The difference is recorded in the leave ledger with your reason — nothing is overwritten."
    >
      <form onSubmit={onSubmit} className="space-y-4">
        <p className="text-sm text-muted-foreground">
          Current balance:{' '}
          <span className="font-medium text-foreground">{current?.balance ?? '—'}</span> days
        </p>
        <div className="space-y-1.5">
          <Label htmlFor="bal-target">New balance (days)</Label>
          {/* Half days are real (D43), so the step matches what the API accepts. */}
          <Input
            id="bal-target" name="targetBalance" type="number" step="0.5"
            min={-365} max={365} required key={pool} defaultValue={current?.balance}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="bal-reason">Reason</Label>
          <Input
            id="bal-reason" name="reason" required maxLength={500}
            placeholder="Why this balance is changing"
          />
        </div>
        <FormError message={error?.message} fields={error?.fields} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={isLoading}>Save balance</Button>
        </div>
      </form>
    </Dialog>
  )
}

const TransferDialog = ({
  open, onClose, employeeId, currentDepartmentId, currentDesignation,
}: {
  open: boolean; onClose: () => void; employeeId: string
  currentDepartmentId?: string; currentDesignation?: string | null
}) => {
  const { data: departments } = useDepartmentsQuery({ status: 'ACTIVE' })
  const [transfer, { isLoading }] = useTransferDepartmentMutation()
  const [error, setError] = useState<ReturnType<typeof parseApiError> | null>(null)

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError(null)
    const form = new FormData(event.currentTarget)
    try {
      const designation = String(form.get('designation') ?? '').trim()
      await transfer({
        id: employeeId,
        departmentId: String(form.get('departmentId')),
        effectiveFrom: String(form.get('effectiveFrom')),
        // Sent only when it has actually changed, so an untouched box cannot
        // rewrite the title to the same value and clutter the audit trail.
        ...(designation && designation !== (currentDesignation ?? '') ? { designation } : {}),
      }).unwrap()
      onClose()
    } catch (caught) {
      setError(parseApiError(caught))
    }
  }

  return (
    <Dialog
      open={open} onClose={onClose} title="Transfer department"
      description="The current assignment is closed the day before the new one begins. Nothing historical changes."
    >
      <form onSubmit={onSubmit} className="space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor="departmentId">New department</Label>
          <Select id="departmentId" name="departmentId" required defaultValue="">
            <option value="" disabled>Select…</option>
            {departments?.filter((d) => d.id !== currentDepartmentId)
              .map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="effectiveFrom">Effective from</Label>
          <Input id="effectiveFrom" name="effectiveFrom" type="date" required />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="designation">Designation</Label>
          <Input
            id="designation" name="designation" maxLength={120}
            defaultValue={currentDesignation ?? ''}
          />
          <p className="text-xs text-muted-foreground">
            A move is usually a role change too. Leave it as it is to keep the current title.
          </p>
        </div>
        <FormError message={error?.message} fields={error?.fields} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={isLoading}>Transfer</Button>
        </div>
      </form>
    </Dialog>
  )
}

const CredentialsDialog = ({
  open, onClose, employeeId,
}: { open: boolean; onClose: () => void; employeeId: string }) => {
  const [update, { isLoading }] = useUpdateCredentialsMutation()
  const [error, setError] = useState<ReturnType<typeof parseApiError> | null>(null)
  const [done, setDone] = useState(false)

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError(null)
    const form = new FormData(event.currentTarget)
    const body = Object.fromEntries([...form.entries()].filter(([, v]) => v !== '')) as {
      email?: string; password?: string
    }
    try {
      await update({ id: employeeId, body }).unwrap()
      setDone(true)
    } catch (caught) {
      setError(parseApiError(caught))
    }
  }

  return (
    <Dialog
      open={open}
      onClose={() => { setDone(false); onClose() }}
      title="Change credentials"
      description="Employees cannot change their own email or password — only an admin can."
    >
      {done ? (
        <div className="space-y-4">
          <p className="text-sm">
            Updated. Any active sessions have been signed out, so the employee will need to
            sign in again.
          </p>
          <div className="flex justify-end">
            <Button onClick={() => { setDone(false); onClose() }}>Close</Button>
          </div>
        </div>
      ) : (
        <form onSubmit={onSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="cred-email">New login email</Label>
            <Input id="cred-email" name="email" type="email" placeholder="Leave blank to keep" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cred-password">New password</Label>
            <Input id="cred-password" name="password" type="password" minLength={8} placeholder="Leave blank to keep" />
          </div>
          <FormError message={error?.message} fields={error?.fields} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={isLoading}>Update</Button>
          </div>
        </form>
      )}
    </Dialog>
  )
}

const TerminateDialog = ({
  open, onClose, employeeId, name, onDone,
}: { open: boolean; onClose: () => void; employeeId: string; name: string; onDone: () => void }) => {
  const [terminate, { isLoading }] = useTerminateEmployeeMutation()
  const [error, setError] = useState<ReturnType<typeof parseApiError> | null>(null)

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError(null)
    const form = new FormData(event.currentTarget)
    try {
      await terminate({ id: employeeId, reason: String(form.get('reason') || '') || undefined }).unwrap()
      onClose()
      onDone()
    } catch (caught) {
      setError(parseApiError(caught))
    }
  }

  return (
    <Dialog open={open} onClose={onClose} title={`Terminate ${name}?`}>
      <form onSubmit={onSubmit} className="space-y-4">
        {/* Spelled out because it is irreversible and does more than it looks:
            sessions die immediately and pending requests are cancelled. */}
        <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          <p className="font-medium">This cannot be undone.</p>
          <ul className="mt-1 list-inside list-disc space-y-0.5">
            <li>Login is disabled immediately and active sessions end</li>
            <li>Pending leave, permission, WFH and attendance requests are cancelled</li>
            <li>All history is kept</li>
            <li>If they return, they are added as a new employee record</li>
            <li>Assets they hold are NOT returned automatically — record each one first</li>
          </ul>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="reason">Reason (optional)</Label>
          <Input id="reason" name="reason" placeholder="e.g. Resigned" />
        </div>
        <FormError message={error?.message} fields={error?.fields} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="destructive" disabled={isLoading}>
            Terminate employee
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

/**
 * Puts someone on hold.
 *
 * Reads as the counterpart to termination rather than a lesser version of it:
 * what makes a hold different is everything it does NOT do, so that is what
 * the dialog spells out.
 */
const HoldDialog = ({
  open, onClose, employeeId, name,
}: { open: boolean; onClose: () => void; employeeId: string; name: string }) => {
  const [hold, { isLoading }] = useHoldEmployeeMutation()
  const [error, setError] = useState<ReturnType<typeof parseApiError> | null>(null)

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError(null)
    const form = new FormData(event.currentTarget)
    try {
      await hold({
        id: employeeId,
        reason: String(form.get('reason') || '') || undefined,
        expectedReturnOn: String(form.get('expectedReturnOn') || '') || undefined,
      }).unwrap()
      onClose()
    } catch (caught) {
      setError(parseApiError(caught))
    }
  }

  return (
    <Dialog open={open} onClose={onClose} title={`Put ${name} on hold?`}>
      <form onSubmit={onSubmit} className="space-y-4">
        <div className="rounded-md border bg-muted/40 p-3 text-sm">
          <p className="font-medium">A temporary suspension, not a departure.</p>
          <ul className="mt-1 list-inside list-disc space-y-0.5 text-muted-foreground">
            <li>Login is disabled immediately and active sessions end</li>
            <li>Monthly leave accrual pauses — they return with the balance they left with</li>
            <li>The register stops marking them absent</li>
            <li>Pending requests and their department assignment are left alone</li>
            <li>Reversible at any time with Resume</li>
          </ul>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="hold-reason">Reason (optional)</Label>
          <Input id="hold-reason" name="reason" placeholder="e.g. Semester exams" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="expectedReturnOn">Expected back (optional)</Label>
          <Input id="expectedReturnOn" name="expectedReturnOn" type="date" />
          <p className="text-xs text-muted-foreground">
            For information only. Nothing restores the account on this date — coming back early
            or late is ordinary, so bringing them back stays a decision someone makes.
          </p>
        </div>
        <FormError message={error?.message} fields={error?.fields} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={isLoading}>Put on hold</Button>
        </div>
      </form>
    </Dialog>
  )
}

/**
 * Where this person's salary or stipend is paid.
 *
 * Shown in full rather than masked: HR is the one who has to put the number
 * into a payroll run, and a masked number they cannot read defeats the point
 * of recording it. A Department Admin never reaches this page's data — the API
 * refuses them — so the card simply does not render for them.
 */
const BankDetailCard = ({
  employeeId, canManage, onEdit,
}: { employeeId: string; canManage: boolean; onEdit: () => void }) => {
  const { data, isLoading, isError } = useBankDetailQuery(employeeId, { skip: !canManage })

  if (!canManage) return null

  return (
    <Card className="mt-4">
      <CardHeader className="flex-row items-center justify-between space-y-0">
        <CardTitle className="text-base">Bank details</CardTitle>
        {data ? (
          <Button variant="outline" size="sm" onClick={onEdit}>
            <Pencil className="h-4 w-4" />
            Amend
          </Button>
        ) : null}
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : isError ? (
          <p className="text-sm text-muted-foreground">Could not load bank details.</p>
        ) : !data ? (
          // Not an error: an employee who has not filled it in yet is ordinary,
          // and the message says whose move it is.
          <p className="text-sm text-muted-foreground">
            Not submitted yet. The employee enters these in the app; you can amend them
            afterwards.
          </p>
        ) : (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
            <Field label="Account holder" value={data.accountHolderName} />
            <Field label="Bank" value={data.bankName} />
            <Field label="Branch" value={data.branchName} />
            <Field label="Account number" value={data.accountNumber} />
            <Field label="IFSC" value={data.ifscCode} />
            <Field
              label="Account type"
              value={data.accountType === 'CURRENT' ? 'Current' : 'Savings'}
            />
            <Field label="Proof" value={data.proofFileName ?? 'Not attached'} />
            <Field label="Last updated" value={formatDate(data.updatedAt)} />
          </div>
        )}
      </CardContent>
    </Card>
  )
}

/**
 * Amending what is on record.
 *
 * Every field optional, so a corrected spelling does not mean re-typing an
 * account number — but changing the number means confirming it, because a
 * salary sent to a stranger is not recoverable and nothing later in payroll
 * would catch the typo.
 */
const BankDetailDialog = ({
  open, onClose, employeeId,
}: { open: boolean; onClose: () => void; employeeId: string }) => {
  const { data } = useBankDetailQuery(employeeId, { skip: !open })
  const [update, { isLoading }] = useUpdateBankDetailMutation()
  const [error, setError] = useState<ReturnType<typeof parseApiError> | null>(null)

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError(null)
    const form = new FormData(event.currentTarget)
    const body: Record<string, unknown> = {}
    for (const key of [
      'accountHolderName', 'bankName', 'branchName', 'ifscCode', 'accountType',
    ] as const) {
      const value = String(form.get(key) || '')
      if (value && value !== String(data?.[key] ?? '')) body[key] = value
    }
    const accountNumber = String(form.get('accountNumber') || '')
    if (accountNumber && accountNumber !== data?.accountNumber) {
      body.accountNumber = accountNumber
      body.confirmAccountNumber = String(form.get('confirmAccountNumber') || '')
    }
    if (Object.keys(body).length === 0) { onClose(); return }

    try {
      await update({ employeeId, body }).unwrap()
      onClose()
    } catch (caught) {
      setError(parseApiError(caught))
    }
  }

  return (
    <Dialog
      open={open} onClose={onClose} title="Amend bank details"
      description="Changing where someone's salary is paid is recorded against your account."
    >
      <form onSubmit={onSubmit} className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="accountHolderName">Account holder name</Label>
            <Input id="accountHolderName" name="accountHolderName" defaultValue={data?.accountHolderName} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="bankName">Bank name</Label>
            <Input id="bankName" name="bankName" defaultValue={data?.bankName} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="branchName">Branch name</Label>
            <Input id="branchName" name="branchName" defaultValue={data?.branchName} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ifscCode">IFSC code</Label>
            <Input id="ifscCode" name="ifscCode" defaultValue={data?.ifscCode} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="accountNumber">Account number</Label>
            <Input id="accountNumber" name="accountNumber" defaultValue={data?.accountNumber} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="confirmAccountNumber">Confirm account number</Label>
            <Input id="confirmAccountNumber" name="confirmAccountNumber" />
            <p className="text-xs text-muted-foreground">Only needed if you change the number.</p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="accountType">Account type</Label>
            <Select id="accountType" name="accountType" defaultValue={data?.accountType}>
              <option value="SAVINGS">Savings</option>
              <option value="CURRENT">Current</option>
            </Select>
          </div>
        </div>
        <FormError message={error?.message} fields={error?.fields} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={isLoading}>Save changes</Button>
        </div>
      </form>
    </Dialog>
  )
}
