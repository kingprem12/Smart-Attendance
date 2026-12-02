import { type FormEvent, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft, Lock } from 'lucide-react'
import { parseApiError } from '@/lib/apiError'
import { formatDate } from '@/lib/utils'
import {
  Badge, Button, Card, CardContent, CardHeader, CardTitle, ErrorState, Input, Label, PageHeader,
  Spinner,
} from '@/components/ui'
import { FormError, Select } from '@/components/ui/dialog'
import {
  useAddSubtaskMutation, useAddTimeEntryMutation, useMyDashboardQuery, useMyTaskQuery,
  useUpdateSubtaskMutation, useUpdateTaskMutation, type TaskStatus,
} from '../employeeApi'
import { hoursAndMinutes, hoursToMinutes } from '../requests'
import { STATUS_LABEL, STATUS_VARIANT } from './TasksPage'

export const TaskDetailPage = () => {
  const { taskId = '' } = useParams()
  const { data: task, isLoading, isError, refetch } = useMyTaskQuery(taskId)
  // The business date the hours will be attributed to. On a night shift the
  // computer's calendar day is the wrong answer, so the server's is used.
  const { data: dashboard } = useMyDashboardQuery()
  const [updateTask] = useUpdateTaskMutation()
  const [addSubtask, { isLoading: addingSubtask }] = useAddSubtaskMutation()
  const [updateSubtask] = useUpdateSubtaskMutation()
  const [addTimeEntry, { isLoading: addingTime }] = useAddTimeEntryMutation()
  const [error, setError] = useState<string | null>(null)
  const [hoursError, setHoursError] = useState<string | null>(null)

  if (isLoading) return <div className="flex justify-center py-16"><Spinner className="h-6 w-6" /></div>
  if (isError || !task) return <ErrorState message="Could not load this task." onRetry={refetch} />

  const locked = task.isLocked

  const run = async (work: () => Promise<unknown>) => {
    setError(null)
    try {
      await work()
    } catch (caught) {
      // TASK_LOCKED is the likely one on a tab left open while an admin
      // reviewed, and the server's wording says so better than a guess.
      setError(parseApiError(caught).message)
    }
  }

  const onAddSubtask = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = event.currentTarget
    const title = String(new FormData(form).get('subtask') ?? '').trim()
    if (!title) return
    void run(async () => {
      await addSubtask({ taskId, title }).unwrap()
      form.reset()
    })
  }

  const onLogHours = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setHoursError(null)
    const form = event.currentTarget
    const data = new FormData(form)
    // Employees think in hours; the API stores whole minutes.
    const minutes = hoursToMinutes(String(data.get('hours') ?? ''))
    if (minutes === null) {
      setHoursError('Enter the hours worked as a number, for example 1.5 or 2:45.')
      return
    }
    const note = String(data.get('note') ?? '').trim()
    void run(async () => {
      await addTimeEntry({
        taskId,
        // The server's business date, not the browser's.
        workDate: dashboard?.workDate ?? new Date().toISOString().slice(0, 10),
        minutes,
        ...(note ? { note } : {}),
      }).unwrap()
      form.reset()
    })
  }

  return (
    <div className="max-w-3xl space-y-4">
      <Link to="/my/tasks" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" />
        My tasks
      </Link>

      <PageHeader
        title={task.title}
        description={`${hoursAndMinutes(task.totalMinutes)} logged · created ${formatDate(task.createdAt)}`}
        /* While the task is still the employee's to change, the status IS
           the control — a card of its own for one dropdown was a frame around
           nothing. Once it is locked the badge states it instead. */
        action={locked ? (
          <Badge variant={STATUS_VARIANT[task.status]}>{STATUS_LABEL[task.status]}</Badge>
        ) : (
          <Select
            aria-label="Task status"
            className="h-9 w-44"
            value={task.status}
            onChange={(event) =>
              void run(() =>
                updateTask({ taskId, status: event.target.value as TaskStatus }).unwrap(),
              )
            }
          >
            {(Object.keys(STATUS_LABEL) as TaskStatus[]).map((value) => (
              <option key={value} value={value}>{STATUS_LABEL[value]}</option>
            ))}
          </Select>
        )}
      />

      {locked ? (
        <div className="flex items-start gap-3 rounded-lg border border-border bg-muted/40 p-4">
          <Lock className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
          <div className="text-sm">
            <p className="font-medium">Reviewed on {formatDate(task.lockedAt)}</p>
            <p className="text-muted-foreground">
              This task is now locked. You can read it and the feedback below, but it can no longer
              be changed — speak to your admin if something needs correcting.
            </p>
          </div>
        </div>
      ) : null}

      <FormError message={error} />

      {task.description ? (
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-base">Description</CardTitle></CardHeader>
          <CardContent><p className="whitespace-pre-wrap text-sm">{task.description}</p></CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-base">Subtasks</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          {task.subtasks.length === 0 ? (
            <p className="text-sm text-muted-foreground">None.</p>
          ) : (
            <ul className="space-y-2">
              {task.subtasks.map((subtask) => (
                <li key={subtask.id} className="flex items-center justify-between gap-3 text-sm">
                  <span>{subtask.title}</span>
                  {locked ? (
                    <Badge variant={STATUS_VARIANT[subtask.status]}>{STATUS_LABEL[subtask.status]}</Badge>
                  ) : (
                    <Select
                      aria-label={`Status of ${subtask.title}`}
                      className="w-40"
                      value={subtask.status}
                      onChange={(event) =>
                        void run(() =>
                          updateSubtask({
                            taskId, subtaskId: subtask.id,
                            status: event.target.value as TaskStatus,
                          }).unwrap(),
                        )
                      }
                    >
                      {(Object.keys(STATUS_LABEL) as TaskStatus[]).map((value) => (
                        <option key={value} value={value}>{STATUS_LABEL[value]}</option>
                      ))}
                    </Select>
                  )}
                </li>
              ))}
            </ul>
          )}

          {!locked ? (
            <form onSubmit={onAddSubtask} className="flex gap-2">
              <Input name="subtask" placeholder="Add a subtask" maxLength={200} />
              <Button type="submit" variant="outline" disabled={addingSubtask}>Add</Button>
            </form>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-base">Hours</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          {task.timeEntries.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing logged yet.</p>
          ) : (
            <ul className="space-y-1.5 text-sm">
              {task.timeEntries.map((entry) => (
                <li key={entry.id} className="flex justify-between gap-3">
                  <span>
                    {formatDate(entry.workDate)}
                    {entry.note ? <span className="text-muted-foreground"> · {entry.note}</span> : null}
                  </span>
                  <span className="tabular-nums">{hoursAndMinutes(entry.minutes)}</span>
                </li>
              ))}
            </ul>
          )}

          {!locked ? (
            <form onSubmit={onLogHours} className="space-y-3">
              <div className="flex flex-wrap items-end gap-2">
                <div className="space-y-1.5">
                  <Label htmlFor="hours">Hours worked</Label>
                  <Input id="hours" name="hours" className="w-28" placeholder="e.g. 1.5" />
                </div>
                <div className="min-w-40 flex-1 space-y-1.5">
                  <Label htmlFor="note">Note</Label>
                  <Input id="note" name="note" maxLength={500} />
                </div>
                <Button type="submit" variant="outline" disabled={addingTime}>Log</Button>
              </div>
              <p className="text-xs text-muted-foreground">
                A decimal or h:mm — 1.5 or 2:45.
                {dashboard ? ` Logged against ${formatDate(dashboard.workDate)}.` : ''}
              </p>
              <FormError message={hoursError} />
            </form>
          ) : null}
        </CardContent>
      </Card>

      {task.reviews.length ? (
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-base">Feedback</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            {task.reviews.map((review) => (
              <div key={review.id} className="space-y-1">
                <p className="text-xs text-muted-foreground">
                  {review.adminName} · {formatDate(review.createdAt)}
                </p>
                <p className="whitespace-pre-wrap text-sm">{review.feedback}</p>
              </div>
            ))}
          </CardContent>
        </Card>
      ) : null}
    </div>
  )
}
