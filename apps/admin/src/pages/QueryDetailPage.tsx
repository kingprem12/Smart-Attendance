import { type FormEvent, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft, Lock } from 'lucide-react'
import {
  useDecideReopenMutation, usePostQueryMessageMutation, useQueryQuery,
  useUpdateQueryStatusMutation, type QueryStatus,
} from '@/features/queries/queriesApi'
import { useRole } from '@/features/auth/useRole'
import { parseApiError } from '@/lib/apiError'
import { cn, formatDate, formatTime } from '@/lib/utils'
import {
  Badge, Button, Card, CardContent, CardHeader, CardTitle, ErrorState,
  Input, Label, PageHeader, Spinner,
} from '@/components/ui'
import { FormError } from '@/components/ui/dialog'

/** PRD §78: the only forward moves. Anything else is refused by the server. */
const NEXT_STATUS: Partial<Record<QueryStatus, { to: QueryStatus; label: string }>> = {
  PENDING: { to: 'IN_REVIEW', label: 'Start review' },
  IN_REVIEW: { to: 'RESOLVED', label: 'Mark resolved' },
  RESOLVED: { to: 'CLOSED', label: 'Close' },
}

export const QueryDetailPage = () => {
  const { queryId = '' } = useParams()
  const { me } = useRole()
  const { data: query, isLoading, isError, refetch } = useQueryQuery(queryId)
  const [postMessage, { isLoading: isPosting }] = usePostQueryMessageMutation()
  const [updateStatus, { isLoading: isUpdating }] = useUpdateQueryStatusMutation()
  const [decideReopen] = useDecideReopenMutation()
  const [error, setError] = useState<string | null>(null)
  const [reply, setReply] = useState('')

  if (isLoading) return <div className="flex justify-center py-16"><Spinner className="h-6 w-6" /></div>
  if (isError || !query) return <ErrorState message="Could not load this query." onRetry={refetch} />

  const next = NEXT_STATUS[query.status]
  const pendingReopen = query.reopenRequests.find((r) => r.status === 'PENDING')

  const send = async (event: FormEvent) => {
    event.preventDefault()
    setError(null)
    try {
      await postMessage({ id: queryId, body: reply }).unwrap()
      setReply('')
    } catch (caught) {
      setError(parseApiError(caught).message)
    }
  }

  const advance = async () => {
    if (!next) return
    setError(null)
    try {
      await updateStatus({ id: queryId, status: next.to }).unwrap()
    } catch (caught) {
      setError(parseApiError(caught).message)
    }
  }

  const decide = async (decision: 'APPROVE' | 'REJECT') => {
    if (!pendingReopen) return
    setError(null)
    try {
      await decideReopen({ requestId: pendingReopen.id, queryId, decision }).unwrap()
    } catch (caught) {
      setError(parseApiError(caught).message)
    }
  }

  return (
    <div className="max-w-3xl">
      <Link to="/queries" className="mb-4 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" />
        Queries
      </Link>

      <PageHeader
        title={query.subject}
        description={`${query.employeeCode} · ${query.departmentNameSnapshot ?? 'No department'} · raised ${formatDate(query.createdAt)}`}
        action={
          next ? (
            <Button onClick={advance} disabled={isUpdating}>{next.label}</Button>
          ) : (
            <Badge variant="secondary">Closed</Badge>
          )
        }
      />

      {query.isConfidential ? (
        <div className="mb-4 flex items-start gap-3 rounded-lg border border-destructive/30 bg-destructive/5 p-4">
          <Lock className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
          <div className="text-sm">
            <p className="font-medium text-destructive">Confidential</p>
            <p className="text-muted-foreground">
              Visible only to HR Admin and Super Admin. Department Admins cannot see this query
              at all.
            </p>
          </div>
        </div>
      ) : null}

      {error ? <div className="mb-4"><FormError message={error} /></div> : null}

      {pendingReopen ? (
        <Card className="mb-4 border-amber-200 bg-amber-50">
          <CardHeader className="pb-2">
            <CardTitle className="text-base text-amber-900">Reopen requested</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-sm text-amber-900">{pendingReopen.reason}</p>
            <p className="mt-2 text-xs text-amber-800">
              {/* Replying never reopens a resolved query — only this does. */}
              Approving returns the query to review. Rejecting leaves it resolved. Either way the
              employee is told.
            </p>
            <div className="mt-3 flex gap-2">
              <Button size="sm" variant="outline" onClick={() => decide('REJECT')}>
                Keep resolved
              </Button>
              <Button size="sm" onClick={() => decide('APPROVE')}>Reopen</Button>
            </div>
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Conversation</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="rounded-lg border bg-muted/30 p-3">
            <p className="text-xs text-muted-foreground">
              {query.employeeCode} · {formatDate(query.createdAt)} {formatTime(query.createdAt)}
            </p>
            <p className="mt-1 whitespace-pre-wrap text-sm">{query.body}</p>
          </div>

          {query.messages.map((message) => {
            const mine = message.authorType === 'ADMIN'
            return (
              <div
                key={message.id}
                className={cn(
                  'rounded-lg border p-3',
                  mine ? 'ml-8 border-primary/20 bg-primary/5' : 'mr-8 bg-muted/30',
                )}
              >
                <p className="text-xs text-muted-foreground">
                  {message.authorName} · {formatDate(message.createdAt)} {formatTime(message.createdAt)}
                </p>
                <p className="mt-1 whitespace-pre-wrap text-sm">{message.body}</p>
              </div>
            )
          })}

          {query.status === 'CLOSED' ? (
            <p className="py-2 text-center text-sm text-muted-foreground">
              This query is closed and accepts no further messages.
            </p>
          ) : (
            <form onSubmit={send} className="space-y-2 pt-2">
              <Label htmlFor="reply">Reply as {me?.name}</Label>
              <div className="flex gap-2">
                <Input
                  id="reply" value={reply} onChange={(e) => setReply(e.target.value)}
                  placeholder="Write a response…" required
                />
                <Button type="submit" disabled={isPosting || !reply.trim()}>Send</Button>
              </div>
              {query.status === 'RESOLVED' ? (
                <p className="text-xs text-muted-foreground">
                  Replying does not reopen this query — the employee must request that
                  explicitly.
                </p>
              ) : null}
            </form>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
