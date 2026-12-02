import { type FormEvent, useState } from 'react'
import { Link } from 'react-router-dom'
import { Lock, Plus } from 'lucide-react'
import { parseApiError } from '@/lib/apiError'
import { formatDate } from '@/lib/utils'
import {
  Badge, Button, ErrorState, Input, Label, PageHeader, Spinner,
} from '@/components/ui'
import { Nothing, Panel, PanelRow } from '@/components/ui/panel'
import { Dialog, FormError, Select } from '@/components/ui/dialog'
import { Pagination } from '@/components/ui/table'
import { useCreateTaskMutation, useMyTasksQuery, type TaskStatus } from '../employeeApi'
import { hoursAndMinutes } from '../requests'

export const STATUS_LABEL: Record<TaskStatus, string> = {
  TODO: 'To do', IN_PROGRESS: 'In progress', BLOCKED: 'Blocked', COMPLETED: 'Completed',
}

export const STATUS_VARIANT: Record<TaskStatus, 'secondary' | 'default' | 'warning' | 'success'> = {
  TODO: 'secondary', IN_PROGRESS: 'default', BLOCKED: 'warning', COMPLETED: 'success',
}

export const TasksPage = () => {
  const [page, setPage] = useState(1)
  const [status, setStatus] = useState<TaskStatus | ''>('')
  const [creating, setCreating] = useState(false)
  const { data, isLoading, isError, refetch } = useMyTasksQuery({
    page, ...(status ? { status } : {}),
  })

  if (isLoading) return <div className="flex justify-center py-16"><Spinner className="h-6 w-6" /></div>
  if (isError || !data) return <ErrorState message="Could not load your tasks." onRetry={refetch} />

  return (
    <div className="space-y-4">
      <PageHeader
        title="My tasks"
        description="You record the work assigned to you. Once an admin reviews a task it is locked, and you can read it but not change it."
      />

      {/* The filter sits in the panel header with the count it changes, rather
          than as a labelled field floating above the list. */}
      <Panel
        title="Tasks"
        count={data.meta.total}
        action={
          <div className="flex items-center gap-2">
            <Select
              aria-label="Status"
              id="taskStatus"
              className="h-9 w-40"
              value={status}
              onChange={(event) => { setStatus(event.target.value as TaskStatus | ''); setPage(1) }}
            >
              <option value="">All statuses</option>
              {(Object.keys(STATUS_LABEL) as TaskStatus[]).map((value) => (
                <option key={value} value={value}>{STATUS_LABEL[value]}</option>
              ))}
            </Select>
            <Button onClick={() => setCreating(true)}>
              <Plus className="h-4 w-4" />
              New task
            </Button>
          </div>
        }
        footer={
          <Pagination
            page={data.meta.page} pageSize={data.meta.pageSize}
            total={data.meta.total} totalPages={data.meta.totalPages} onPage={setPage}
          />
        }
      >
        {data.data.length === 0 ? (
          <Nothing
            title={status ? 'No tasks with that status' : 'No tasks yet'}
            hint={status
              ? 'Clear the filter to see the rest.'
              : 'Add the work you have been given, then record the hours against it.'}
          />
        ) : (
          data.data.map((task) => {
            const done = task.subtasks.filter((subtask) => subtask.status === 'COMPLETED').length
            return (
              <PanelRow key={task.id} accent={STATUS_VARIANT[task.status]}>
                <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
                  <Link to={`/my/tasks/${task.id}`} className="font-medium hover:underline">
                    {task.title}
                  </Link>
                  <div className="flex items-center gap-2">
                    {task.isLocked ? (
                      <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                        <Lock className="h-3 w-3" />
                        Reviewed
                      </span>
                    ) : null}
                    <Badge variant={STATUS_VARIANT[task.status]}>{STATUS_LABEL[task.status]}</Badge>
                  </div>
                </div>
                <p className="mt-0.5 text-sm text-muted-foreground">
                  {hoursAndMinutes(task.totalMinutes)} logged
                  {task.subtasks.length ? ` · ${done} of ${task.subtasks.length} subtasks done` : ''}
                  {task.dueDate ? ` · due ${formatDate(task.dueDate)}` : ''}
                </p>
              </PanelRow>
            )
          })
        )}
      </Panel>

      <NewTaskDialog open={creating} onClose={() => setCreating(false)} />
    </div>
  )
}

const NewTaskDialog = ({ open, onClose }: { open: boolean; onClose: () => void }) => {
  const [createTask, { isLoading }] = useCreateTaskMutation()
  const [error, setError] = useState<ReturnType<typeof parseApiError> | null>(null)

  const close = () => { setError(null); onClose() }

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError(null)
    const form = new FormData(event.currentTarget)
    const optional = (key: string) => {
      const value = String(form.get(key) ?? '').trim()
      // Left out rather than sent empty: the schema would refuse a blank where
      // it accepts nothing at all.
      return value ? { [key]: value } : {}
    }
    try {
      await createTask({
        title: String(form.get('title')),
        ...optional('description'),
        ...optional('startDate'),
        ...optional('dueDate'),
      }).unwrap()
      close()
    } catch (caught) {
      setError(parseApiError(caught))
    }
  }

  return (
    <Dialog
      open={open}
      onClose={close}
      title="New task"
      description="Add subtasks and hours once it exists."
    >
      <form onSubmit={onSubmit} className="space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor="title">Title</Label>
          <Input id="title" name="title" required maxLength={200} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="description">Description</Label>
          <Input id="description" name="description" maxLength={2000} />
          <p className="text-xs text-muted-foreground">Optional.</p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="startDate">Start date</Label>
            <Input id="startDate" name="startDate" type="date" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="dueDate">Due date</Label>
            <Input id="dueDate" name="dueDate" type="date" />
          </div>
        </div>
        <FormError message={error?.message} fields={error?.fields} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={close}>Cancel</Button>
          <Button type="submit" disabled={isLoading}>Create task</Button>
        </div>
      </form>
    </Dialog>
  )
}
