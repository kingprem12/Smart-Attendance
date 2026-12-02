import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Lock } from 'lucide-react'
import { useTasksQuery, type TaskStatus } from '@/features/performance/performanceApi'
import { useEmployeesQuery } from '@/features/employees/employeesApi'
import { EMPLOYEE_PAGE_SIZE } from '@/lib/employeePicker'
import { useDepartmentsQuery } from '@/features/departments/departmentsApi'
import { useRole } from '@/features/auth/useRole'
import { formatDate } from '@/lib/utils'
import { Badge, Label, PageHeader } from '@/components/ui'
import { Select } from '@/components/ui/dialog'
import { Pagination, TablePanel, TBody, TD, TH, THead, TR, TableState } from '@/components/ui/table'

const STATUS_VARIANT: Record<TaskStatus, 'secondary' | 'default' | 'warning' | 'success'> = {
  TODO: 'secondary', IN_PROGRESS: 'default', BLOCKED: 'warning', COMPLETED: 'success',
}

export const hoursFrom = (minutes: number) =>
  `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`

export const PerformancePage = () => {
  const { isOrgWide } = useRole()
  const [page, setPage] = useState(1)
  const [status, setStatus] = useState<TaskStatus | ''>('')
  const [employeeId, setEmployeeId] = useState('')
  const [departmentId, setDepartmentId] = useState('')

  const { data, isLoading, isError, refetch } = useTasksQuery({
    page, pageSize: 25,
    status: status || undefined,
    employeeId: employeeId || undefined,
    departmentId: departmentId || undefined,
  })
  const { data: employees } = useEmployeesQuery({
    pageSize: EMPLOYEE_PAGE_SIZE, status: 'ACTIVE',
  })
  const { data: departments } = useDepartmentsQuery({ status: 'ACTIVE' })

  const byId = new Map(employees?.data.map((e) => [e.id, e]) ?? [])

  return (
    <div>
      <PageHeader
        title="Performance"
        description="Tasks employees record in the app, with the hours they log against them. Reviewing a task locks it for further editing."
      />

      <TablePanel
        title="All tasks"
        count={data?.meta.total}
        filters={<>
          <div className="space-y-1.5">
            <Label htmlFor="status" className="text-xs text-muted-foreground">Status</Label>
            <Select id="status" className="w-40" value={status}
              onChange={(e) => { setStatus(e.target.value as TaskStatus | ''); setPage(1) }}>
              <option value="">All statuses</option>
              <option value="TODO">To do</option>
              <option value="IN_PROGRESS">In progress</option>
              <option value="BLOCKED">Blocked</option>
              <option value="COMPLETED">Completed</option>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="employee" className="text-xs text-muted-foreground">Employee</Label>
            <Select id="employee" className="w-52" value={employeeId}
              onChange={(e) => { setEmployeeId(e.target.value); setPage(1) }}>
              <option value="">All employees</option>
              {employees?.data.map((e) => (
                <option key={e.id} value={e.id}>{e.employeeCode} · {e.firstName} {e.lastName}</option>
              ))}
            </Select>
          </div>
          {isOrgWide ? (
            <div className="space-y-1.5">
              <Label htmlFor="dept" className="text-xs text-muted-foreground">Department</Label>
              <Select id="dept" className="w-44" value={departmentId}
                onChange={(e) => { setDepartmentId(e.target.value); setPage(1) }}>
                <option value="">All departments</option>
                {departments?.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </Select>
            </div>
          ) : null}
        </>}
        footer={data ? (
            <Pagination page={data.meta.page} pageSize={data.meta.pageSize}
              total={data.meta.total} totalPages={data.meta.totalPages} onPage={setPage} />
        ) : null}
      >
        <THead>
          <TR>
            <TH>Task</TH><TH>Employee</TH><TH>Created</TH><TH>Status</TH>
            <TH>Hours</TH><TH>Due</TH><TH>Review</TH>
          </TR>
        </THead>
        <TBody>
          <TableState
            isLoading={isLoading} isError={isError} isEmpty={!data?.data.length} colSpan={7}
            emptyTitle="No tasks recorded"
            emptyDescription="Employees create these in the mobile app; administrators do not open tasks on their behalf."
            onRetry={refetch}
          >
            {data?.data.map((task) => {
              const employee = byId.get(task.employeeId)
              return (
                <TR key={task.id}>
                  <TD>
                    <Link to={`/performance/${task.id}`} className="font-medium hover:underline">
                      {task.title}
                    </Link>
                    {task.subtasks.length ? (
                      <p className="text-xs text-muted-foreground">
                        {task.subtasks.filter((s) => s.status === 'COMPLETED').length} of{' '}
                        {task.subtasks.length} subtasks done
                      </p>
                    ) : null}
                  </TD>
                  <TD className="text-sm">
                    {employee ? (
                      <>
                        <span className="font-mono text-xs text-muted-foreground">
                          {employee.employeeCode}
                        </span>{' '}
                        {employee.firstName} {employee.lastName}
                      </>
                    ) : '—'}
                  </TD>
                  <TD className="whitespace-nowrap">{formatDate(task.createdAt)}</TD>
                  <TD>
                    <Badge variant={STATUS_VARIANT[task.status]}>
                      {task.status.replace('_', ' ').toLowerCase()}
                    </Badge>
                  </TD>
                  <TD className="whitespace-nowrap">{hoursFrom(task.totalMinutes)}</TD>
                  <TD className="whitespace-nowrap">{task.dueDate ? formatDate(task.dueDate) : '—'}</TD>
                  <TD>
                    {task.isLocked ? (
                      <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                        <Lock className="h-3 w-3" />
                        Reviewed ({task.reviews.length})
                      </span>
                    ) : (
                      <Badge variant="outline">Not reviewed</Badge>
                    )}
                  </TD>
                </TR>
              )
            })}
          </TableState>
        </TBody>
      </TablePanel>
    </div>
  )
}
