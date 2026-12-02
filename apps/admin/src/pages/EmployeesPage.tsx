import { type FormEvent, useState } from 'react'
import { Link } from 'react-router-dom'
import { Plus, Search, X } from 'lucide-react'
import { useCreateEmployeeMutation, useEmployeesQuery } from '@/features/employees/employeesApi'
import { useDepartmentsQuery } from '@/features/departments/departmentsApi'
import { useRole } from '@/features/auth/useRole'
import { parseApiError } from '@/lib/apiError'
import { formatDate } from '@/lib/utils'
import type { EmployeeStatus } from '@/app/types'
import { Badge, Button, Input, Label, PageHeader } from '@/components/ui'
import { Dialog, FormError, Select } from '@/components/ui/dialog'
import { Pagination, TablePanel, TBody, TD, TH, THead, TR, TableState } from '@/components/ui/table'

const STATUS_VARIANT = {
  ACTIVE: 'success', INACTIVE: 'warning', TERMINATED: 'destructive',
} as const

/** The panel is named after the view in force, so the count is never ambiguous. */
const VIEW_TITLE: Record<EmployeeStatus, string> = {
  ACTIVE: 'Active employees', INACTIVE: 'On hold', TERMINATED: 'Terminated',
}

export const EmployeesPage = () => {
  const { isOrgWide, isReadOnly } = useRole()
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [searchInput, setSearchInput] = useState('')
  // ACTIVE by default, matching the API and PRD §9.
  const [status, setStatus] = useState<EmployeeStatus>('ACTIVE')
  const [departmentId, setDepartmentId] = useState('')
  const [joinedFrom, setJoinedFrom] = useState('')
  const [joinedTo, setJoinedTo] = useState('')

  const { data, isLoading, isError, isFetching, refetch } = useEmployeesQuery({
    page, pageSize: 20, status,
    search: search || undefined,
    departmentId: departmentId || undefined,
    joinedFrom: joinedFrom || undefined,
    joinedTo: joinedTo || undefined,
  })

  const { data: departments } = useDepartmentsQuery({ status: 'ACTIVE' })

  const [creating, setCreating] = useState(false)

  // Status is excluded: ACTIVE is the default view, not a filter the admin set.
  const hasFilters = Boolean(search || departmentId || joinedFrom || joinedTo)

  const clearFilters = () => {
    setSearch('')
    setSearchInput('')
    setDepartmentId('')
    setJoinedFrom('')
    setJoinedTo('')
    setPage(1)
  }

  const applySearch = (event: FormEvent) => {
    event.preventDefault()
    setSearch(searchInput)
    setPage(1)
  }

  return (
    <div>
      <PageHeader
        title="Employees"
        description={
          isReadOnly
            ? 'Employees in your department. Only HR can make changes.'
            : 'Active employees are shown by default.'
        }
      />

      <TablePanel
        title={VIEW_TITLE[status]}
        count={data?.meta.total}
        action={
          isOrgWide ? (
            <Button onClick={() => setCreating(true)}>
              <Plus className="h-4 w-4" />
              Add employee
            </Button>
          ) : null
        }
        filters={<>
        <form onSubmit={applySearch} className="flex items-end gap-2">
          <div className="space-y-1.5">
            <Label htmlFor="search" className="text-xs text-muted-foreground">Search</Label>
            <Input
              id="search" value={searchInput} onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Name, email or code" className="w-64"
            />
          </div>
          <Button type="submit" variant="outline">
            <Search className="h-4 w-4" />
          </Button>
        </form>

        <div className="space-y-1.5">
          <Label htmlFor="status" className="text-xs text-muted-foreground">Status</Label>
          <Select
            id="status" className="w-40" value={status}
            onChange={(e) => { setStatus(e.target.value as EmployeeStatus); setPage(1) }}
          >
            <option value="ACTIVE">Active</option>
            {/* INACTIVE is the stored value; "on hold" is what it means, and
                what the admin who set it will be looking for. */}
            <option value="INACTIVE">On hold</option>
            <option value="TERMINATED">Terminated</option>
          </Select>
        </div>

        {/* A Department Admin is scoped server-side regardless, so the filter
            would only ever return their own department — hide it. */}
        {isOrgWide ? (
          <div className="space-y-1.5">
            <Label htmlFor="department" className="text-xs text-muted-foreground">Department</Label>
            <Select
              id="department" className="w-48" value={departmentId}
              onChange={(e) => { setDepartmentId(e.target.value); setPage(1) }}
            >
              <option value="">All departments</option>
              {departments?.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </Select>
          </div>
        ) : null}

        {/* Joining-date window. Either end works alone — "joined since April"
            is as ordinary a question as a closed range. */}
        <div className="space-y-1.5">
          <Label htmlFor="joinedFrom" className="text-xs text-muted-foreground">Joined from</Label>
          <Input
            id="joinedFrom" type="date" className="w-40" value={joinedFrom}
            max={joinedTo || undefined}
            onChange={(e) => { setJoinedFrom(e.target.value); setPage(1) }}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="joinedTo" className="text-xs text-muted-foreground">Joined to</Label>
          <Input
            id="joinedTo" type="date" className="w-40" value={joinedTo}
            min={joinedFrom || undefined}
            onChange={(e) => { setJoinedTo(e.target.value); setPage(1) }}
          />
        </div>

        {/* Only offered once a filter is set, so it never sits there inert. */}
        {hasFilters ? (
          <Button variant="ghost" size="sm" onClick={clearFilters}>
            <X className="h-4 w-4" />
            Clear
          </Button>
        ) : null}

        {isFetching ? <span className="pb-2 text-xs text-muted-foreground">Updating…</span> : null}
        </>}
        footer={data ? (
          <Pagination
            page={data.meta.page} pageSize={data.meta.pageSize}
            total={data.meta.total} totalPages={data.meta.totalPages} onPage={setPage}
          />
        ) : null}
      >
        <THead>
          <TR>
            <TH>Code</TH>
            <TH>Name</TH>
            <TH>Department</TH>
            <TH>Designation</TH>
            <TH>Joined</TH>
            <TH>Status</TH>
          </TR>
        </THead>
        <TBody>
          <TableState
            isLoading={isLoading} isError={isError} isEmpty={!data?.data.length}
            colSpan={6}
            emptyTitle={
              hasFilters
                ? 'No employees match these filters'
                : status === 'INACTIVE'
                  ? 'Nobody is on hold'
                  : `No ${status.toLowerCase()} employees`
            }
            // Names the filters actually in force. "No results" without saying
            // what was applied leaves the admin guessing which one to relax.
            emptyDescription={
              hasFilters
                ? `Filtering on ${[
                    search ? `search "${search}"` : null,
                    departmentId ? 'a department' : null,
                    joinedFrom && joinedTo
                      ? `joined ${joinedFrom} to ${joinedTo}`
                      : joinedFrom
                        ? `joined on or after ${joinedFrom}`
                        : joinedTo
                          ? `joined on or before ${joinedTo}`
                          : null,
                  ]
                    .filter(Boolean)
                    .join(', ')}.`
                : undefined
            }
            onRetry={refetch}
          >
            {data?.data.map((employee) => (
              <TR key={employee.id}>
                <TD className="font-mono text-xs">{employee.employeeCode}</TD>
                <TD>
                  <Link to={`/employees/${employee.id}`} className="font-medium hover:underline">
                    {employee.firstName} {employee.lastName}
                  </Link>
                  <p className="text-xs text-muted-foreground">{employee.email}</p>
                </TD>
                <TD>{employee.currentDepartment?.name ?? '—'}</TD>
                <TD>{employee.designation ?? '—'}</TD>
                <TD>{formatDate(employee.joiningDate)}</TD>
                <TD>
                  <div className="flex items-center gap-2">
                    <Badge variant={STATUS_VARIANT[employee.status]}>
                      {employee.status === 'INACTIVE'
                        ? 'On hold'
                        : employee.status.charAt(0) + employee.status.slice(1).toLowerCase()}
                    </Badge>
                    {employee.type === 'INTERN' ? <Badge variant="outline">Intern</Badge> : null}
                  </div>
                </TD>
              </TR>
            ))}
          </TableState>
        </TBody>
      </TablePanel>

      <CreateEmployeeDialog open={creating} onClose={() => setCreating(false)} />
    </div>
  )
}

const CreateEmployeeDialog = ({ open, onClose }: { open: boolean; onClose: () => void }) => {
  const [createEmployee, { isLoading }] = useCreateEmployeeMutation()
  const { data: departments } = useDepartmentsQuery({ status: 'ACTIVE' })
  const [error, setError] = useState<ReturnType<typeof parseApiError> | null>(null)

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError(null)
    const form = new FormData(event.currentTarget)
    const body = Object.fromEntries(
      [...form.entries()].filter(([, value]) => value !== ''),
    )
    try {
      await createEmployee(body).unwrap()
      onClose()
    } catch (caught) {
      setError(parseApiError(caught))
    }
  }

  return (
    <Dialog
      open={open} onClose={onClose} title="Add employee"
      description="The employee code is generated automatically. You set the initial password; the employee cannot change it."
    >
      <form onSubmit={onSubmit} className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="firstName">First name</Label>
            <Input id="firstName" name="firstName" required autoFocus />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="lastName">Last name</Label>
            <Input id="lastName" name="lastName" required />
          </div>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="email">Login email</Label>
          <Input id="email" name="email" type="email" required />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="password">Initial password</Label>
          <Input id="password" name="password" type="password" minLength={8} required />
          <p className="text-xs text-muted-foreground">
            At least 8 characters. Only an admin can change it later.
          </p>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="departmentId">Department</Label>
            <Select id="departmentId" name="departmentId" required defaultValue="">
              <option value="" disabled>Select…</option>
              {departments?.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="type">Type</Label>
            <Select id="type" name="type" defaultValue="EMPLOYEE">
              <option value="EMPLOYEE">Fulltime - Employee</option>
              <option value="INTERN">Intern</option>
            </Select>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="joiningDate">Joining date</Label>
            <Input id="joiningDate" name="joiningDate" type="date" required />
            <p className="text-xs text-muted-foreground">
              Casual Leave accrues from this month.
            </p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="designation">Designation</Label>
            <Input id="designation" name="designation" />
          </div>
        </div>

        <FormError message={error?.message} fields={error?.fields} />

        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={isLoading}>Create employee</Button>
        </div>
      </form>
    </Dialog>
  )
}
