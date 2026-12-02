import { useState } from 'react'
import { parseApiError } from '@/lib/apiError'
import { formatDate, formatTime } from '@/lib/utils'
import { Button, ErrorState, PageHeader, Spinner } from '@/components/ui'
import { Nothing, Panel, PanelRow } from '@/components/ui/panel'
import { FormError } from '@/components/ui/dialog'
import { Pagination } from '@/components/ui/table'
import { useMarkNotificationsReadMutation, useMyNotificationsQuery } from '../employeeApi'

export const NotificationsPage = () => {
  const [page, setPage] = useState(1)
  const { data, isLoading, isError, refetch } = useMyNotificationsQuery({ page })
  const [markRead, { isLoading: marking }] = useMarkNotificationsReadMutation()
  const [error, setError] = useState<string | null>(null)

  const mark = (body: { ids?: string[]; all?: boolean }) => {
    setError(null)
    void (async () => {
      try {
        await markRead(body).unwrap()
      } catch (caught) {
        setError(parseApiError(caught).message)
      }
    })()
  }

  if (isLoading) return <div className="flex justify-center py-16"><Spinner className="h-6 w-6" /></div>
  if (isError || !data) return <ErrorState message="Could not load your notifications." onRetry={refetch} />

  return (
    <div className="space-y-4">
      <PageHeader
        title="Notifications"
        description="Decisions on your requests, feedback on your work, and reminders."
      />

      <FormError message={error} />

      {/* The count is the UNREAD count, not the page's row count: how many are
          waiting is the only number worth a chip here. */}
      <Panel
        title="Newest first"
        count={data.unreadCount}
        action={
          data.unreadCount ? (
            <Button variant="outline" disabled={marking} onClick={() => mark({ all: true })}>
              Mark all as read
            </Button>
          ) : undefined
        }
        footer={
          <Pagination
            page={data.meta.page} pageSize={data.meta.pageSize}
            total={data.meta.total} totalPages={data.meta.totalPages} onPage={setPage}
          />
        }
      >
        {data.data.length === 0 ? (
          <Nothing title="Nothing yet" hint="You will be told here when something changes." />
        ) : (
          data.data.map((notification) => {
            const unread = notification.readAt === null
            return (
              <PanelRow key={notification.id} accent={unread ? 'default' : undefined}>
                <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
                  <p className={unread ? 'font-semibold' : 'font-medium text-muted-foreground'}>
                    {notification.title}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {formatDate(notification.createdAt)} {formatTime(notification.createdAt)}
                  </p>
                </div>
                <p className="mt-0.5 text-sm">{notification.body}</p>
                {unread ? (
                  <Button
                    variant="outline"
                    size="sm"
                    className="mt-2"
                    disabled={marking}
                    onClick={() => mark({ ids: [notification.id] })}
                  >
                    Mark as read
                  </Button>
                ) : null}
              </PanelRow>
            )
          })
        )}
      </Panel>
    </div>
  )
}
