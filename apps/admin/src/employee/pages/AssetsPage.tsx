import { useState } from 'react'
import { Check, Laptop } from 'lucide-react'
import { parseApiError } from '@/lib/apiError'
import { formatDate } from '@/lib/utils'
import {
  Badge, Button, Card, CardContent, ErrorState, PageHeader, Spinner,
} from '@/components/ui'
import { Nothing, Panel, PanelRow } from '@/components/ui/panel'
import { FormError } from '@/components/ui/dialog'
import { type MyHolding, useAcknowledgeAssetMutation, useMyAssetsQuery } from '../employeeApi'

const CONDITION_LABEL = { NEW: 'New', GOOD: 'Good', FAIR: 'Fair', DAMAGED: 'Damaged' } as const

/**
 * What the company has given you (DENDO, 2026-10-16; PRD §117c).
 *
 * Confirming receipt is the point of this page. Nobody else can do it — not
 * HR, not an admin — because it is the record that matters on the day
 * something cannot be found.
 */
export const AssetsPage = () => {
  const [showReturned, setShowReturned] = useState(false)
  const { data, isLoading, isError, refetch } = useMyAssetsQuery(
    showReturned ? { includeReturned: true } : undefined,
  )
  const [acknowledge, { isLoading: isConfirming }] = useAcknowledgeAssetMutation()
  const [error, setError] = useState<string | null>(null)

  const confirm = async (holding: MyHolding) => {
    setError(null)
    try {
      await acknowledge(holding.assignmentId).unwrap()
    } catch (caught) {
      setError(parseApiError(caught).message)
    }
  }

  if (isLoading) {
    return <div className="flex justify-center py-16"><Spinner className="h-6 w-6" /></div>
  }
  if (isError || !data) {
    return <ErrorState message="Could not load your assets." onRetry={refetch} />
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="My assets"
        description="What DENDO has given you. Confirm each one when you receive it — only you can."
      />

      {data.awaitingConfirmation > 0 ? (
        <Card>
          <CardContent className="flex items-center gap-3 pt-5 sm:pt-6">
            <Laptop className="h-5 w-5 shrink-0 text-warning" />
            <p className="text-sm">
              {data.awaitingConfirmation === 1
                ? 'One asset is waiting for you to confirm you received it.'
                : `${data.awaitingConfirmation} assets are waiting for you to confirm you received them.`}
            </p>
          </CardContent>
        </Card>
      ) : null}

      {error ? <FormError message={error} /> : null}

      <Panel
        title="In your name"
        count={data.data.length}
        action={
          <Button variant="outline" onClick={() => setShowReturned((v) => !v)}>
            {showReturned ? 'Hide returned' : 'Show returned'}
          </Button>
        }
      >
        {data.data.length === 0 ? (
          <Nothing
            title="Nothing assigned to you"
            hint="Anything the company gives you — a laptop, a SIM, a tool login — will appear here."
          />
        ) : (
          data.data.map((holding) => (
            <PanelRow
              key={holding.assignmentId}
              accent={
                holding.returnedOn ? 'secondary'
                : holding.acknowledgedAt ? 'success'
                : 'warning'
              }
            >
              <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-medium">{holding.name}</p>
                    <Badge variant="outline">{holding.tag}</Badge>
                    {holding.returnedOn ? (
                      <Badge variant="secondary">Returned</Badge>
                    ) : holding.acknowledgedAt ? (
                      <Badge variant="success">Confirmed</Badge>
                    ) : (
                      <Badge variant="warning">Please confirm</Badge>
                    )}
                  </div>
                  {holding.identifier ? (
                    <p className="mt-1 text-sm text-muted-foreground">{holding.identifier}</p>
                  ) : null}
                  <p className="mt-1 text-sm text-muted-foreground">
                    Given to you on {formatDate(holding.assignedOn)}
                    {holding.returnedOn ? ` · returned ${formatDate(holding.returnedOn)}` : ''}
                    {holding.returnCondition
                      ? ` · ${CONDITION_LABEL[holding.returnCondition].toLowerCase()}`
                      : ''}
                  </p>
                  {holding.assignNote ? (
                    <p className="mt-1 text-sm">{holding.assignNote}</p>
                  ) : null}
                </div>

                {!holding.returnedOn && !holding.acknowledgedAt ? (
                  <Button disabled={isConfirming} onClick={() => confirm(holding)}>
                    <Check className="h-4 w-4" />
                    I received this
                  </Button>
                ) : null}
              </div>
            </PanelRow>
          ))
        )}
      </Panel>
    </div>
  )
}
