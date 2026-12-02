import { type FormEvent, useState } from 'react'
import { Plus } from 'lucide-react'
import {
  useCreateDepartmentMutation, useDepartmentsQuery, useUpdateDepartmentMutation,
} from '@/features/departments/departmentsApi'
import { useRole } from '@/features/auth/useRole'
import { parseApiError } from '@/lib/apiError'
import type { Department } from '@/app/types'
import { Badge, Button, Input, Label, PageHeader } from '@/components/ui'
import { Dialog, FormError } from '@/components/ui/dialog'
import { TablePanel, TBody, TD, TH, THead, TR, TableState } from '@/components/ui/table'

export const DepartmentsPage = () => {
  const { isSuperAdmin } = useRole()
  const { data, isLoading, isError, refetch } = useDepartmentsQuery()
  const [createDepartment, { isLoading: isCreating }] = useCreateDepartmentMutation()
  const [updateDepartment] = useUpdateDepartmentMutation()

  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  const [error, setError] = useState<ReturnType<typeof parseApiError> | null>(null)
  const [rowError, setRowError] = useState<string | null>(null)

  const onCreate = async (event: FormEvent) => {
    event.preventDefault()
    setError(null)
    try {
      await createDepartment({ name }).unwrap()
      setName('')
      setCreating(false)
    } catch (caught) {
      setError(parseApiError(caught))
    }
  }

  const toggleStatus = async (department: Department) => {
    setRowError(null)
    const next = department.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE'
    try {
      await updateDepartment({ id: department.id, body: { status: next } }).unwrap()
    } catch (caught) {
      // The common case is DEPARTMENT_HAS_ACTIVE_EMPLOYEES (PRD §19), and the
      // server's message already names how many must be moved first.
      setRowError(parseApiError(caught).message)
    }
  }

  return (
    <div>
      <PageHeader
        title="Departments"
        description="Departments are dynamic. Renaming one keeps its history intact."
      />

      {rowError ? <div className="mb-4"><FormError message={rowError} /></div> : null}

      <TablePanel
        title="Departments"
        count={data?.length}
        action={
          isSuperAdmin ? (
            <Button onClick={() => setCreating(true)}>
              <Plus className="h-4 w-4" />
              New department
            </Button>
          ) : null
        }
      >
        <THead>
          <TR>
            <TH>Name</TH>
            <TH>Status</TH>
            <TH>Active employees</TH>
            {isSuperAdmin ? <TH className="text-right">Actions</TH> : null}
          </TR>
        </THead>
        <TBody>
          <TableState
            isLoading={isLoading}
            isError={isError}
            isEmpty={!data?.length}
            colSpan={isSuperAdmin ? 4 : 3}
            emptyTitle="No departments yet"
            emptyDescription="Create one before adding employees."
            onRetry={refetch}
          >
            {data?.map((department) => (
              <TR key={department.id}>
                <TD className="font-medium">{department.name}</TD>
                <TD>
                  <Badge variant={department.status === 'ACTIVE' ? 'success' : 'secondary'}>
                    {department.status === 'ACTIVE' ? 'Active' : 'Inactive'}
                  </Badge>
                </TD>
                <TD>{department.activeEmployeeCount}</TD>
                {isSuperAdmin ? (
                  <TD className="text-right">
                    <Button variant="outline" size="sm" onClick={() => toggleStatus(department)}>
                      {department.status === 'ACTIVE' ? 'Deactivate' : 'Reactivate'}
                    </Button>
                  </TD>
                ) : null}
              </TR>
            ))}
          </TableState>
        </TBody>
      </TablePanel>

      <Dialog
        open={creating}
        onClose={() => setCreating(false)}
        title="New department"
        description="Only a Super Admin can create departments."
      >
        <form onSubmit={onCreate} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="dept-name">Name</Label>
            <Input
              id="dept-name" required autoFocus value={name}
              onChange={(e) => setName(e.target.value)} placeholder="e.g. Customer Support"
            />
          </div>
          <FormError message={error?.message} fields={error?.fields} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setCreating(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={isCreating}>Create</Button>
          </div>
        </form>
      </Dialog>
    </div>
  )
}
