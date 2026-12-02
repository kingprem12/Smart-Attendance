import { useState } from 'react'
import { useAuditLogsQuery } from '@/features/audit/auditApi'
import { formatDate, formatTime } from '@/lib/utils'
import { Badge, Input, Label, PageHeader } from '@/components/ui'
import { Pagination, TablePanel, TBody, TD, TH, THead, TR, TableState } from '@/components/ui/table'

export const AuditLogPage = () => {
  const [page, setPage] = useState(1)
  const [action, setAction] = useState('')
  const [input, setInput] = useState('')

  const { data, isLoading, isError, refetch } = useAuditLogsQuery({
    page, pageSize: 25, action: action || undefined,
  })

  return (
    <div>
      <PageHeader
        title="Audit log"
        description="Read-only. There is no way to edit or delete an entry, including for a Super Admin."
      />

      <form
        className="mb-4 flex items-end gap-2"
        onSubmit={(e) => { e.preventDefault(); setAction(input); setPage(1) }}
      >
        <div className="space-y-1.5">
          <Label htmlFor="action" className="text-xs text-muted-foreground">Action</Label>
          <Input id="action" className="w-72" value={input} onChange={(e) => setInput(e.target.value)}
            placeholder="e.g. leave. or employee.terminate" />
          {/* Prefix match, so "leave." finds every leave action without
              listing them. */}
          <p className="text-xs text-muted-foreground">Matches by prefix.</p>
        </div>
      </form>

      <TablePanel
        title="Recent entries"
        count={data?.meta.total}
        footer={data ? (
            <Pagination page={data.meta.page} pageSize={data.meta.pageSize}
              total={data.meta.total} totalPages={data.meta.totalPages} onPage={setPage} />
        ) : null}
      >
        <THead>
          <TR><TH>When</TH><TH>Who</TH><TH>Action</TH><TH>Entity</TH><TH>Detail</TH></TR>
        </THead>
        <TBody>
          <TableState
            isLoading={isLoading} isError={isError} isEmpty={!data?.data.length} colSpan={5}
            emptyTitle={action ? 'No entries match' : 'No audit entries yet'}
            onRetry={refetch}
          >
            {data?.data.map((entry) => (
              <TR key={entry.id}>
                <TD className="whitespace-nowrap text-sm">
                  {formatDate(entry.createdAt)}
                  <span className="ml-1 text-muted-foreground">{formatTime(entry.createdAt)}</span>
                </TD>
                <TD className="text-sm">
                  {/* Snapshotted, so the trail stays readable after an admin
                      account is removed. */}
                  {entry.actorNameSnapshot ?? (entry.actorType === 'SYSTEM' ? 'System' : 'Unknown')}
                  {entry.actorType === 'SYSTEM' ? (
                    <Badge variant="outline" className="ml-2">Automated</Badge>
                  ) : null}
                </TD>
                <TD><code className="text-xs">{entry.action}</code></TD>
                <TD className="text-sm text-muted-foreground">{entry.entityType}</TD>
                <TD className="max-w-md">
                  {entry.afterData ? (
                    <code className="block truncate text-xs text-muted-foreground"
                      title={JSON.stringify(entry.afterData)}>
                      {JSON.stringify(entry.afterData)}
                    </code>
                  ) : '—'}
                </TD>
              </TR>
            ))}
          </TableState>
        </TBody>
      </TablePanel>
    </div>
  )
}
