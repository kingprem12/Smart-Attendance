import { type FormEvent, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft, Lock } from 'lucide-react'
import { useReviewTaskMutation, useTaskQuery } from '@/features/performance/performanceApi'
import { useEmployeeQuery } from '@/features/employees/employeesApi'
import { parseApiError } from '@/lib/apiError'
import { formatDate, formatTime } from '@/lib/utils'
import {
  Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle,
  ErrorState, Input, Label, PageHeader, Spinner,
} from '@/components/ui'
import { FormError } from '@/components/ui/dialog'
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table'
import { hoursFrom } from './PerformancePage'

export const TaskDetailPage = () => {
  const { taskId = '' } = useParams()
  const { data: task, isLoading, isError, refetch } = useTaskQuery(taskId)
  const { data: employee } = useEmployeeQuery(task?.employeeId ?? '', { skip: !task })
  const [reviewTask, { isLoading: isSaving }] = useReviewTaskMutation()
  const [feedback, setFeedback] = useState('')
  const [error, setError] = useState<ReturnType<typeof parseApiError> | null>(null)

  if (isLoading) return <div className="flex justify-center py-16"><Spinner className="h-6 w-6" /></div>
  if (isError || !task) return <ErrorState message="Could not load this task." onRetry={refetch} />

  const submitReview = async (event: FormEvent) => {
    event.preventDefault()
    setError(null)
    try {
      await reviewTask({ id: taskId, feedback }).unwrap()
      setFeedback('')
    } catch (caught) {
      setError(parseApiError(caught))
    }
  }

  return (
    <div className="max-w-3xl">
      <Link to="/performance" className="mb-4 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" />
        Performance
      </Link>

      <PageHeader
        title={task.title}
        description={
          employee
            ? `${employee.employeeCode} · ${employee.firstName} ${employee.lastName} · ${hoursFrom(task.totalMinutes)} logged · Created ${formatDate(task.createdAt)}`
            : `Created ${formatDate(task.createdAt)}`
        }
        action={
          <Badge variant={task.status === 'COMPLETED' ? 'success' : 'secondary'}>
            {task.status.replace('_', ' ').toLowerCase()}
          </Badge>
        }
      />

      {task.isLocked ? (
        <div className="mb-4 flex items-start gap-3 rounded-lg border bg-muted/40 p-4">
          <Lock className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
          <div className="text-sm">
            <p className="font-medium">Locked for the employee</p>
            <p className="text-muted-foreground">
              Reviewed on {formatDate(task.lockedAt)}. The employee can still read the task and
              this feedback, but can no longer change it, its subtasks, or its hours.
            </p>
          </div>
        </div>
      ) : null}

      {task.description ? (
        <Card className="mb-4">
          <CardHeader className="pb-2"><CardTitle className="text-base">Description</CardTitle></CardHeader>
          <CardContent><p className="whitespace-pre-wrap text-sm">{task.description}</p></CardContent>
        </Card>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Subtasks</CardTitle>
          </CardHeader>
          <CardContent>
            {task.subtasks.length === 0 ? (
              <p className="py-2 text-sm text-muted-foreground">None.</p>
            ) : (
              <ul className="space-y-2">
                {task.subtasks.map((subtask) => (
                  <li key={subtask.id} className="flex items-center justify-between text-sm">
                    <span>{subtask.title}</span>
                    <Badge variant={subtask.status === 'COMPLETED' ? 'success' : 'secondary'}>
                      {subtask.status.replace('_', ' ').toLowerCase()}
                    </Badge>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Hours logged</CardTitle>
            <CardDescription>
              {/* Per-day entries are what let one task span days without becoming
                  a new task each morning. */}
              Recorded per day against this one task.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {task.timeEntries.length === 0 ? (
              <p className="py-2 text-sm text-muted-foreground">Nothing logged yet.</p>
            ) : (
              <Table>
                <THead><TR><TH>Date</TH><TH>Time</TH><TH>Note</TH></TR></THead>
                <TBody>
                  {task.timeEntries.map((entry) => (
                    <TR key={entry.id}>
                      <TD className="whitespace-nowrap">{formatDate(entry.workDate)}</TD>
                      <TD>{hoursFrom(entry.minutes)}</TD>
                      <TD className="text-sm text-muted-foreground">{entry.note ?? '—'}</TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            )}
          </CardContent>
        </Card>
      </div>

      <Card className="mt-4">
        <CardHeader>
          <CardTitle className="text-base">Review</CardTitle>
          <CardDescription>
            Feedback accumulates as history. The first review locks the task.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {task.reviews.map((review) => (
            <div key={review.id} className="rounded-lg border bg-muted/30 p-3">
              <p className="text-xs text-muted-foreground">
                {review.adminName} · {formatDate(review.createdAt)} {formatTime(review.createdAt)}
              </p>
              <p className="mt-1 whitespace-pre-wrap text-sm">{review.feedback}</p>
            </div>
          ))}

          <form onSubmit={submitReview} className="space-y-2">
            <Label htmlFor="feedback">
              {task.reviews.length ? 'Add further feedback' : 'Give feedback'}
            </Label>
            <div className="flex gap-2">
              <Input id="feedback" value={feedback} onChange={(e) => setFeedback(e.target.value)}
                placeholder="What went well, what to change…" required />
              <Button type="submit" disabled={isSaving || !feedback.trim()}>Submit</Button>
            </div>
            {!task.isLocked ? (
              <p className="text-xs text-muted-foreground">
                Submitting locks this task for the employee.
              </p>
            ) : null}
            <FormError message={error?.message} fields={error?.fields} />
          </form>
        </CardContent>
      </Card>
    </div>
  )
}
