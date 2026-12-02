import { useState } from 'react'
import { Download, FileText } from 'lucide-react'
import { formatDate, formatMoney, formatMonth } from '@/lib/utils'
import { clearPayslipPrintRules, printPayslip } from '@/lib/printPayslip'
import { Button, ErrorState, PageHeader, Spinner } from '@/components/ui'
import { Nothing, Panel, PanelRow } from '@/components/ui/panel'
import { Dialog } from '@/components/ui/dialog'
import { Pagination } from '@/components/ui/table'
import { PayslipDocument } from '@/components/PayslipDocument'
import { useBrandLogo } from '@/components/BrandLogo'
import { type MyPayslip, useMyPayslipsQuery } from '../employeeApi'

/**
 * The employee's own payslips (DENDO, 2026-10-15).
 *
 * Only issued ones ever appear — the server decides that, so a draft HR is
 * mid-way through is not here and is a 404 if asked for directly. "Download"
 * is the browser's print-to-PDF of the same document shown on screen.
 */
export const PayslipsPage = () => {
  const [page, setPage] = useState(1)
  const [open, setOpen] = useState<MyPayslip | null>(null)
  const { data, isLoading, isError, refetch } = useMyPayslipsQuery({ page })
  const logoUrl = useBrandLogo()

  const close = () => {
    clearPayslipPrintRules()
    setOpen(null)
  }

  if (isLoading) {
    return <div className="flex justify-center py-16"><Spinner className="h-6 w-6" /></div>
  }
  if (isError || !data) {
    return <ErrorState message="Could not load your payslips." onRetry={refetch} />
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="Payslips"
        description="Your monthly statement, once HR has issued it. Open one to see the breakdown or save it as a PDF."
      />

      <Panel
        title="Issued payslips"
        count={data.meta.total}
        footer={
          <Pagination
            page={data.meta.page}
            pageSize={data.meta.pageSize}
            total={data.meta.total}
            totalPages={data.meta.totalPages}
            onPage={setPage}
          />
        }
      >
        {data.data.length === 0 ? (
          <Nothing
            title="No payslips yet"
            hint="One appears here for each month after HR issues it."
          />
        ) : (
          data.data.map((payslip) => (
            <PanelRow key={payslip.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
              <div className="min-w-0">
                <p className="font-medium">{formatMonth(payslip.month)}</p>
                <p className="mt-0.5 text-sm text-muted-foreground">
                  Paid on {formatDate(payslip.payDate)}
                  {payslip.paymentMode ? ` · ${payslip.paymentMode}` : ''}
                </p>
              </div>
              <div className="flex items-center gap-4">
                <div className="text-right">
                  <p className="text-xs text-muted-foreground">Net pay</p>
                  <p className="text-lg font-semibold tabular-nums">
                    {formatMoney(payslip.netPay)}
                  </p>
                </div>
                <Button variant="outline" onClick={() => setOpen(payslip)}>
                  <FileText className="h-4 w-4" />
                  View payslip
                </Button>
              </div>
            </PanelRow>
          ))
        )}
      </Panel>

      <Dialog
        open={open !== null}
        onClose={close}
        size="wide"
        title={open ? `Payslip — ${formatMonth(open.month)}` : 'Payslip'}
      >
        {open ? (
          <>
            <PayslipDocument payslip={open} logoUrl={logoUrl} />
            <div className="mt-5 flex justify-end print:hidden">
              <Button variant="outline" onClick={printPayslip}>
                <Download className="h-4 w-4" />
                Download or print
              </Button>
            </div>
          </>
        ) : null}
      </Dialog>
    </div>
  )
}
