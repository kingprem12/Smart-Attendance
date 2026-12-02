import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Lock, MessageSquare } from 'lucide-react'
import { useQueriesQuery, type QueryStatus } from '@/features/queries/queriesApi'
import { useRole } from '@/features/auth/useRole'
import { formatDate } from '@/lib/utils'
import { Badge, Label, PageHeader } from '@/components/ui'
import { Select } from '@/components/ui/dialog'
import { Pagination, TablePanel, TBody, TD, TH, THead, TR, TableState } from '@/components/ui/table'

const STATUS_VARIANT = {
  PENDING: 'warning', IN_REVIEW: 'default', RESOLVED: 'success', CLOSED: 'secondary',
} as const

export const QueriesPage = () => {
  const { isOrgWide } = useRole()
  const [page, setPage] = useState(1)
  const [status, setStatus] = useState<QueryStatus | ''>('')

  const { data, isLoading, isError, refetch } = useQueriesQuery({
    page, pageSize: 25, status: status || undefined,
  })

  return (
    <div>
      <PageHeader
        title="Queries & feedback"
        description={
          isOrgWide
            ? 'Everything raised by employees, including confidential matters.'
            : 'Queries from your department. Confidential ones go to HR only.'
        }
      />

      <TablePanel
        title="All queries"
        count={data?.meta.total}
        filters={<>
          <div className="space-y-1.5">
            <Label htmlFor="status" className="text-xs text-muted-foreground">Status</Label>
            <Select
              id="status" className="w-40" value={status}
              onChange={(e) => { setStatus(e.target.value as QueryStatus | ''); setPage(1) }}
            >
              <option value="">All</option>
              <option value="PENDING">Pending</option>
              <option value="IN_REVIEW">In review</option>
              <option value="RESOLVED">Resolved</option>
              <option value="CLOSED">Closed</option>
            </Select>
          </div>
        </>}
        footer={data ? (
            <Pagination
              page={data.meta.page} pageSize={data.meta.pageSize}
              total={data.meta.total} totalPages={data.meta.totalPages} onPage={setPage}
            />
        ) : null}
      >
        <THead>
          <TR>
            <TH>Subject</TH>
            <TH>From</TH>
            <TH>Department</TH>
            <TH>Raised</TH>
            <TH>Status</TH>
          </TR>
        </THead>
        <TBody>
          <TableState
            isLoading={isLoading} isError={isError} isEmpty={!data?.data.length} colSpan={5}
            emptyTitle="No queries"
            emptyDescription="Employees raise these from the mobile app."
            onRetry={refetch}
          >
            {data?.data.map((row) => (
              <TR key={row.id}>
                <TD>
                  <Link to={`/queries/${row.id}`} className="font-medium hover:underline">
                    {row.subject}
                  </Link>
                  {row.isConfidential ? (
                    // Only Super Admin and HR Admin ever see one of these — a
                    // Department Admin's list never contains them.
                    <Badge variant="destructive" className="ml-2">
                      <Lock className="mr-1 h-3 w-3" />
                      Confidential
                    </Badge>
                  ) : null}
                  {row.messages.length ? (
                    <span className="ml-2 inline-flex items-center gap-1 text-xs text-muted-foreground">
                      <MessageSquare className="h-3 w-3" />
                      {row.messages.length}
                    </span>
                  ) : null}
                </TD>
                <TD className="font-mono text-xs">{row.employeeCode}</TD>
                <TD>{row.departmentNameSnapshot ?? '—'}</TD>
                <TD className="whitespace-nowrap">{formatDate(row.createdAt)}</TD>
                <TD>
                  <Badge variant={STATUS_VARIANT[row.status]}>
                    {row.status.replace('_', ' ').toLowerCase()}
                  </Badge>
                  {row.reopenRequests.some((r) => r.status === 'PENDING') ? (
                    <Badge variant="warning" className="ml-1">Reopen requested</Badge>
                  ) : null}
                </TD>
              </TR>
            ))}
          </TableState>
        </TBody>
      </TablePanel>
    </div>
  )
}
