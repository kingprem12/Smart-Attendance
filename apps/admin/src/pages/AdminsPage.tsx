import { type FormEvent, useState } from 'react'
import { Plus, ShieldAlert } from 'lucide-react'
import {
  useAdminsQuery, useCreateAdminMutation, useRemoveAdminMutation, useUpdateAdminMutation,
} from '@/features/admins/adminsApi'
import { useDepartmentsQuery } from '@/features/departments/departmentsApi'
import { useRole } from '@/features/auth/useRole'
import { parseApiError } from '@/lib/apiError'
import { formatDate } from '@/lib/utils'
import type { Admin, AdminRole } from '@/app/types'
import { Badge, Button, Input, Label, PageHeader } from '@/components/ui'
import { Dialog, FormError, Select } from '@/components/ui/dialog'
import { Pagination, TablePanel, TBody, TD, TH, THead, TR, TableState } from '@/components/ui/table'

const ROLE_LABEL: Record<AdminRole, string> = {
  SUPER_ADMIN: 'Super Admin', HR_ADMIN: 'HR Admin', DEPARTMENT_ADMIN: 'Department Admin',
}

export const AdminsPage = () => {
  const { me } = useRole()
  const [page, setPage] = useState(1)
  const [includeRemoved, setIncludeRemoved] = useState(false)
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState<Admin | null>(null)
  const [error, setError] = useState<string | null>(null)

  const { data, isLoading, isError, refetch } = useAdminsQuery({ page, pageSize: 25, includeRemoved })
  const [removeAdmin] = useRemoveAdminMutation()

  const remove = async (admin: Admin) => {
    setError(null)
    try {
      await removeAdmin(admin.id).unwrap()
    } catch (caught) {
      // CANNOT_REMOVE_SELF or LAST_SUPER_ADMIN — the server explains which.
      setError(parseApiError(caught).message)
    }
  }

  const activeSuperAdmins = data?.data.filter((a) => a.role === 'SUPER_ADMIN' && !a.removedAt).length ?? 0

  return (
    <div>
      <PageHeader
        title="Admin accounts"
        description="Super Admin only. Removing an account revokes access but keeps its audit history."
      />

      {/* A single Super Admin is one forgotten password away from needing
          database access, since no role can reset the last one. */}
      {activeSuperAdmins <= 1 ? (
        <div className="mb-4 flex items-start gap-3 rounded-lg border border-amber-200 bg-amber-50 p-4">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          <div className="text-sm text-amber-900">
            <p className="font-medium">Only one Super Admin</p>
            <p>
              No role can reset the last Super Admin's password. Keep a second account,
              with its credentials stored securely and not used day to day.
            </p>
          </div>
        </div>
      ) : null}

      {error ? <div className="mb-4"><FormError message={error} /></div> : null}

      <TablePanel
        title="Admin accounts"
        count={data?.meta.total}
        action={
          <Button onClick={() => setCreating(true)}>
            <Plus className="h-4 w-4" />
            New admin
          </Button>
        }
        filters={
          <label className="flex items-center gap-2 pb-1 text-sm">
            <input type="checkbox" checked={includeRemoved}
              onChange={(e) => { setIncludeRemoved(e.target.checked); setPage(1) }} />
            Show removed accounts
          </label>
        }
        footer={data ? (
          <Pagination page={data.meta.page} pageSize={data.meta.pageSize}
            total={data.meta.total} totalPages={data.meta.totalPages} onPage={setPage} />
        ) : null}
      >
        <THead>
          <TR>
            <TH>Name</TH><TH>Email</TH><TH>Role</TH><TH>Department</TH>
            <TH>Last sign-in</TH><TH className="text-right">Actions</TH>
          </TR>
        </THead>
        <TBody>
          <TableState
            isLoading={isLoading} isError={isError} isEmpty={!data?.data.length} colSpan={6}
            emptyTitle="No admin accounts" onRetry={refetch}
          >
            {data?.data.map((admin) => (
              <TR key={admin.id}>
                <TD className="font-medium">
                  {admin.name}
                  {admin.id === me?.id ? <Badge variant="outline" className="ml-2">You</Badge> : null}
                </TD>
                <TD className="text-sm text-muted-foreground">{admin.email}</TD>
                <TD><Badge variant={admin.role === 'SUPER_ADMIN' ? 'default' : 'secondary'}>
                  {ROLE_LABEL[admin.role]}
                </Badge></TD>
                <TD>{admin.department?.name ?? '—'}</TD>
                <TD className="whitespace-nowrap text-sm">
                  {admin.lastLoginAt ? formatDate(admin.lastLoginAt) : 'Never'}
                </TD>
                <TD className="text-right">
                  {admin.removedAt ? (
                    <Badge variant="destructive">Removed</Badge>
                  ) : (
                    <div className="flex justify-end gap-2">
                      <Button size="sm" variant="outline" onClick={() => setEditing(admin)}>Edit</Button>
                      <Button size="sm" variant="ghost" onClick={() => remove(admin)}
                        disabled={admin.id === me?.id}
                        title={admin.id === me?.id ? 'You cannot remove your own account' : undefined}>
                        Remove
                      </Button>
                    </div>
                  )}
                </TD>
              </TR>
            ))}
          </TableState>
        </TBody>
      </TablePanel>

      <AdminDialog
        open={creating || Boolean(editing)} admin={editing}
        onClose={() => { setCreating(false); setEditing(null) }}
      />
    </div>
  )
}

const AdminDialog = ({
  open, admin, onClose,
}: { open: boolean; admin: Admin | null; onClose: () => void }) => {
  const { data: departments } = useDepartmentsQuery({ status: 'ACTIVE' })
  const [createAdmin, { isLoading: isCreating }] = useCreateAdminMutation()
  const [updateAdmin, { isLoading: isUpdating }] = useUpdateAdminMutation()
  const [role, setRole] = useState<AdminRole>(admin?.role ?? 'HR_ADMIN')
  const [error, setError] = useState<ReturnType<typeof parseApiError> | null>(null)

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError(null)
    const form = new FormData(event.currentTarget)
    const departmentId = String(form.get('departmentId') || '') || null

    try {
      if (admin) {
        await updateAdmin({
          id: admin.id,
          body: {
            name: String(form.get('name')),
            role,
            // Cleared explicitly when the role no longer takes one, so the
            // pairing the server requires always holds.
            departmentId: role === 'DEPARTMENT_ADMIN' ? departmentId : null,
            ...(form.get('password') ? { password: String(form.get('password')) } : {}),
          },
        }).unwrap()
      } else {
        await createAdmin({
          name: String(form.get('name')),
          email: String(form.get('email')),
          password: String(form.get('password')),
          role,
          ...(role === 'DEPARTMENT_ADMIN' && departmentId ? { departmentId } : {}),
        }).unwrap()
      }
      onClose()
    } catch (caught) {
      setError(parseApiError(caught))
    }
  }

  return (
    <Dialog
      open={open} onClose={onClose}
      title={admin ? `Edit ${admin.name}` : 'New admin'}
      description={
        admin
          ? 'Changing the role, department or password signs the admin out of any active session.'
          : undefined
      }
    >
      <form onSubmit={onSubmit} className="space-y-4" key={admin?.id ?? 'new'}>
        <div className="space-y-1.5">
          <Label htmlFor="admin-name">Name</Label>
          <Input id="admin-name" name="name" required autoFocus defaultValue={admin?.name} />
        </div>

        {admin ? null : (
          <div className="space-y-1.5">
            <Label htmlFor="admin-email">Email</Label>
            <Input id="admin-email" name="email" type="email" required />
          </div>
        )}

        <div className="space-y-1.5">
          <Label htmlFor="admin-role">Role</Label>
          <Select id="admin-role" name="role" value={role}
            onChange={(e) => setRole(e.target.value as AdminRole)}>
            <option value="SUPER_ADMIN">Super Admin — full access</option>
            <option value="HR_ADMIN">HR Admin — organisation-wide HR</option>
            <option value="DEPARTMENT_ADMIN">Department Admin — one department, read-only</option>
          </Select>
        </div>

        {role === 'DEPARTMENT_ADMIN' ? (
          <div className="space-y-1.5">
            <Label htmlFor="admin-dept">Department</Label>
            <Select id="admin-dept" name="departmentId" required defaultValue={admin?.departmentId ?? ''}>
              <option value="" disabled>Select…</option>
              {departments?.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </Select>
          </div>
        ) : null}

        <div className="space-y-1.5">
          <Label htmlFor="admin-password">{admin ? 'New password' : 'Password'}</Label>
          <Input id="admin-password" name="password" type="password" minLength={8}
            required={!admin} placeholder={admin ? 'Leave blank to keep' : undefined} />
        </div>

        <FormError message={error?.message} fields={error?.fields} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={isCreating || isUpdating}>
            {admin ? 'Save changes' : 'Create admin'}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
