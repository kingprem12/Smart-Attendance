import { type FormEvent, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft, Lock } from 'lucide-react'
import { parseApiError } from '@/lib/apiError'
import { formatDate, formatTime } from '@/lib/utils'
import {
  Badge, Button, Card, CardContent, ErrorState, Input, Label, PageHeader, Spinner,
} from '@/components/ui'
import { FormError } from '@/components/ui/dialog'
import { useAddQueryMessageMutation, useMyQueryQuery, useRequestReopenMutation } from '../employeeApi'
import { QUERY_STATUS_LABEL, QUERY_STATUS_VARIANT } from './QueriesPage'

export const QueryDetailPage = () => {
  const { queryId = '' } = useParams()
  const { data: query, isLoading, isError, refetch } = useMyQueryQuery(queryId)
  const [addMessage, { isLoading: sending }] = useAddQueryMessageMutation()
  const [requestReopen, { isLoading: reopening }] = useRequestReopenMutation()
  const [error, setError] = useState<string | null>(null)
  const [askingReopen, setAskingReopen] = useState(false)

  if (isLoading) return <div className="flex justify-center py-16"><Spinner className="h-6 w-6" /></div>
  if (isError || !query) return <ErrorState message="Could not load this query." onRetry={refetch} />

  // A closed query accepts no further messages, so the box is not offered.
  const closed = query.status === 'CLOSED'
  const pendingReopen = query.reopenRequests.some((request) => request.status === 'PENDING')

  const onSend = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError(null)
    const form = event.currentTarget
    const body = String(new FormData(form).get('body') ?? '').trim()
    if (!body) return
    void (async () => {
      try {
        await addMessage({ queryId, body }).unwrap()
        form.reset()
      } catch (caught) {
        setError(parseApiError(caught).message)
      }
    })()
  }

  const onReopen = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError(null)
    const reason = String(new FormData(event.currentTarget).get('reason') ?? '').trim()
    if (!reason) return
    void (async () => {
      try {
        await requestReopen({ queryId, reason }).unwrap()
        setAskingReopen(false)
      } catch (caught) {
        setError(parseApiError(caught).message)
      }
    })()
  }

  return (
    <div className="max-w-3xl space-y-4">
      <Link to="/my/queries" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" />
        Queries
      </Link>

      <PageHeader
        title={query.subject}
        description={`Raised ${formatDate(query.createdAt)}`}
        action={
          <div className="flex items-center gap-2">
            {query.isConfidential ? (
              <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                <Lock className="h-3 w-3" />
                Confidential
              </span>
            ) : null}
            <Badge variant={QUERY_STATUS_VARIANT[query.status]}>
              {QUERY_STATUS_LABEL[query.status]}
            </Badge>
          </div>
        }
      />

      <Card>
        <CardContent className="p-4 sm:p-5">
          <p className="whitespace-pre-wrap text-sm">{query.body}</p>
        </CardContent>
      </Card>

      {query.messages.map((message) => (
        <Card key={message.id} className={message.authorType === 'ADMIN' ? 'border-primary/30' : undefined}>
          <CardContent className="space-y-1 p-4 sm:p-5">
            <p className="text-xs text-muted-foreground">
              {message.authorName}
              {message.authorType === 'ADMIN' ? ' · HR' : ''}
              {' · '}
              {formatDate(message.createdAt)} {formatTime(message.createdAt)}
            </p>
            <p className="whitespace-pre-wrap text-sm">{message.body}</p>
          </CardContent>
        </Card>
      ))}

      <FormError message={error} />

      {query.reopenRequests.length ? (
        <Card>
          <CardContent className="space-y-2 p-4 sm:p-5">
            <p className="text-sm font-semibold">Reopen requests</p>
            {query.reopenRequests.map((request) => (
              <div key={request.id} className="text-sm">
                <p className="text-muted-foreground">
                  {formatDate(request.createdAt)} · {request.status.toLowerCase()}
                </p>
                <p>{request.reason}</p>
                {request.rejectionReason ? (
                  <p className="text-muted-foreground">Reason given: {request.rejectionReason}</p>
                ) : null}
              </div>
            ))}
          </CardContent>
        </Card>
      ) : null}

      {closed ? (
        <p className="text-sm text-muted-foreground">
          This query is closed, so no more messages can be added.
        </p>
      ) : (
        <Card>
          <CardContent className="space-y-3 p-4 sm:p-5">
            <form onSubmit={onSend} className="space-y-2">
              <Label htmlFor="body">Add a message</Label>
              <textarea
                id="body"
                name="body"
                rows={3}
                maxLength={5000}
                className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
              />
              <Button type="submit" variant="outline" disabled={sending}>Send</Button>
            </form>

            {/* PRD §83: replying to a resolved query does NOT reopen it. That
                takes an explicit request with a reason, which an admin
                approves or rejects — so the page says so rather than letting
                the employee assume a reply was enough. */}
            {query.status === 'RESOLVED' ? (
              <div className="space-y-2 border-t border-border pt-3">
                <p className="text-sm text-muted-foreground">
                  Replying does not reopen a resolved query. If it is not settled, ask HR to reopen
                  it.
                </p>
                {pendingReopen ? (
                  <p className="text-sm">A reopen request is already with HR.</p>
                ) : askingReopen ? (
                  <form onSubmit={onReopen} className="space-y-2">
                    <Label htmlFor="reason">Why should it be reopened?</Label>
                    <Input id="reason" name="reason" required maxLength={1000} />
                    <div className="flex gap-2">
                      <Button type="submit" disabled={reopening}>Send request</Button>
                      <Button type="button" variant="outline" onClick={() => setAskingReopen(false)}>
                        Cancel
                      </Button>
                    </div>
                  </form>
                ) : (
                  <Button variant="outline" onClick={() => setAskingReopen(true)}>
                    Ask to reopen
                  </Button>
                )}
              </div>
            ) : null}
          </CardContent>
        </Card>
      )}
    </div>
  )
}
