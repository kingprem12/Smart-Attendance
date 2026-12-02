import { type FormEvent, useState } from 'react'
import { Link } from 'react-router-dom'
import { Lock, MessageSquarePlus } from 'lucide-react'
import { parseApiError } from '@/lib/apiError'
import { formatDate } from '@/lib/utils'
import {
  Badge, Button, ErrorState, Input, Label, PageHeader, Spinner,
} from '@/components/ui'
import { Nothing, Panel, PanelRow } from '@/components/ui/panel'
import { Dialog, FormError } from '@/components/ui/dialog'
import { Pagination } from '@/components/ui/table'
import { useCreateQueryMutation, useMyQueriesQuery, type QueryStatus } from '../employeeApi'

export const QUERY_STATUS_LABEL: Record<QueryStatus, string> = {
  PENDING: 'Pending', IN_REVIEW: 'In review', RESOLVED: 'Resolved', CLOSED: 'Closed',
}

export const QUERY_STATUS_VARIANT: Record<QueryStatus, 'warning' | 'default' | 'success' | 'secondary'> = {
  PENDING: 'warning', IN_REVIEW: 'default', RESOLVED: 'success', CLOSED: 'secondary',
}

export const QueriesPage = () => {
  const [page, setPage] = useState(1)
  const [asking, setAsking] = useState(false)
  const { data, isLoading, isError, refetch } = useMyQueriesQuery({ page })

  if (isLoading) return <div className="flex justify-center py-16"><Spinner className="h-6 w-6" /></div>
  if (isError || !data) return <ErrorState message="Could not load your queries." onRetry={refetch} />

  return (
    <div className="space-y-4">
      <PageHeader
        title="Queries and feedback"
        description="Ask HR something, raise a concern, or give feedback."
      />

      <Panel
        title="Your queries"
        count={data.meta.total}
        action={
          <Button onClick={() => setAsking(true)}>
            <MessageSquarePlus className="h-4 w-4" />
            New query
          </Button>
        }
        footer={
          <Pagination
            page={data.meta.page} pageSize={data.meta.pageSize}
            total={data.meta.total} totalPages={data.meta.totalPages} onPage={setPage}
          />
        }
      >
        {data.data.length === 0 ? (
          <Nothing title="Nothing raised yet" hint="Anything you send here reaches HR." />
        ) : (
          data.data.map((query) => (
            <PanelRow key={query.id} accent={QUERY_STATUS_VARIANT[query.status]}>
              <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
                <Link to={`/my/queries/${query.id}`} className="font-medium hover:underline">
                  {query.subject}
                </Link>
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
              </div>
              <p className="mt-0.5 text-sm text-muted-foreground">
                Raised {formatDate(query.createdAt)}
                {query.messages.length ? ` · ${query.messages.length} message(s)` : ''}
              </p>
            </PanelRow>
          ))
        )}
      </Panel>

      <NewQueryDialog open={asking} onClose={() => setAsking(false)} />
    </div>
  )
}

const NewQueryDialog = ({ open, onClose }: { open: boolean; onClose: () => void }) => {
  const [createQuery, { isLoading }] = useCreateQueryMutation()
  const [error, setError] = useState<ReturnType<typeof parseApiError> | null>(null)

  const close = () => { setError(null); onClose() }

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError(null)
    const form = new FormData(event.currentTarget)
    try {
      await createQuery({
        subject: String(form.get('subject')),
        body: String(form.get('body')),
        isConfidential: form.get('isConfidential') === 'on',
      }).unwrap()
      close()
    } catch (caught) {
      setError(parseApiError(caught))
    }
  }

  return (
    <Dialog open={open} onClose={close} title="New query">
      <form onSubmit={onSubmit} className="space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor="subject">Subject</Label>
          <Input id="subject" name="subject" required maxLength={200} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="body">Your query</Label>
          <textarea
            id="body"
            name="body"
            required
            rows={5}
            maxLength={5000}
            className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
          />
        </div>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" name="isConfidential" className="mt-0.5 h-4 w-4 rounded border-input" />
          <span>
            Confidential
            {/* PRD §84/§105: only Super Admin and HR Admin can open a
                confidential query, and a Department Admin never can. */}
            <span className="block text-xs text-muted-foreground">
              Only HR and the Super Admin can read it. Your department admin cannot.
            </span>
          </span>
        </label>
        <FormError message={error?.message} fields={error?.fields} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={close}>Cancel</Button>
          <Button type="submit" disabled={isLoading}>Send</Button>
        </div>
      </form>
    </Dialog>
  )
}
