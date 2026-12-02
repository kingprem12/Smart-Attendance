import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useMarkReadMutation, useNotificationsQuery } from '@/features/notifications/notificationsApi'
import { cn, formatDate, formatTime } from '@/lib/utils'
import { Button, PageHeader } from '@/components/ui'
import { Nothing, Panel, PanelRow } from '@/components/ui/panel'
import { Pagination } from '@/components/ui/table'

/** Where a notification points, so it is actionable rather than just informative. */
const linkFor = (payload: { entity?: string; id?: string } | null) => {
  if (!payload?.entity || !payload.id) return null
  switch (payload.entity) {
    case 'Query': return `/queries/${payload.id}`
    case 'Task': return `/performance/${payload.id}`
    case 'LeaveRequest': return '/approvals'
    case 'PermissionRequest': return '/approvals'
    case 'WfhRequest': return '/approvals'
    case 'AttendanceRequest': return '/attendance/requests'
    case 'Attendance': return '/attendance'
    default: return null
  }
}

export const NotificationsPage = () => {
  const [page, setPage] = useState(1)
  const [unreadOnly, setUnreadOnly] = useState(false)
  const { data, isLoading } = useNotificationsQuery({ page, pageSize: 25, unreadOnly })
  const [markRead] = useMarkReadMutation()

  return (
    <div className="max-w-3xl">
      <PageHeader
        title="Notifications"
        description="Requests that need your attention, and decisions recorded against your account."
      />

      {/* The count is the UNREAD count: how many are waiting is the number
          worth a chip, not how many the page happens to be showing. */}
      <Panel
        title="Newest first"
        count={data?.unreadCount}
        action={
          <div className="flex items-center gap-3">
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={unreadOnly}
                onChange={(e) => { setUnreadOnly(e.target.checked); setPage(1) }} />
              Unread only
            </label>
            {data?.unreadCount ? (
              <Button variant="outline" onClick={() => markRead({ all: true })}>
                Mark all read
              </Button>
            ) : null}
          </div>
        }
        footer={data ? (
          <Pagination page={data.meta.page} pageSize={data.meta.pageSize}
            total={data.meta.total} totalPages={data.meta.totalPages} onPage={setPage} />
        ) : null}
      >
        {isLoading ? <Nothing title="Loading…" /> : null}
        {data?.data.length === 0 ? (
          <Nothing
            title={unreadOnly ? 'Nothing unread' : 'Nothing here'}
            hint="You will be told when a request needs a decision."
          />
        ) : null}

        {data?.data.map((notification) => {
          const to = linkFor(notification.payload)
          const unread = notification.readAt === null
          const content = (
            <PanelRow accent={unread ? 'default' : undefined} className={cn(to && 'hover:bg-accent')}>
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className={cn('text-sm', unread ? 'font-semibold' : 'font-medium text-muted-foreground')}>
                    {notification.title}
                  </p>
                  <p className="mt-0.5 text-sm text-muted-foreground">{notification.body}</p>
                </div>
                <p className="shrink-0 text-xs text-muted-foreground">
                  {formatDate(notification.createdAt)} {formatTime(notification.createdAt)}
                </p>
              </div>
            </PanelRow>
          )

          return to ? (
            <Link key={notification.id} to={to} onClick={() => markRead({ ids: [notification.id] })}
              className="block">
              {content}
            </Link>
          ) : (
            <div key={notification.id}>{content}</div>
          )
        })}
      </Panel>
    </div>
  )
}
