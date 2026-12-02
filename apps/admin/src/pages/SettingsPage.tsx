import { type FormEvent, useState } from 'react'
import { useSettingsQuery, useUpdateSettingsMutation } from '@/features/settings/settingsApi'
import {
  useBrandingQuery, useClearLogoMutation, useUploadLogoMutation,
} from '@/features/branding/brandingApi'
import { BrandLogo } from '@/components/BrandLogo'
import { useRole } from '@/features/auth/useRole'
import { parseApiError } from '@/lib/apiError'
import {
  Button, Card, CardContent, CardDescription, CardHeader, CardTitle,
  ErrorState, Input, Label, PageHeader, Spinner,
} from '@/components/ui'
import { FormError } from '@/components/ui/dialog'

/**
 * JPEG is offered but not accepted by default (D28, revised 2026-08-24): its
 * lossy compression can blur the small print on a scanned certificate, so
 * DENDO accepts PDF and PNG. It stays selectable rather than being removed,
 * because this is a configurable rule and not a property of the code.
 */
const CERTIFICATE_TYPES = [
  { value: 'application/pdf', label: 'PDF' },
  { value: 'image/png', label: 'PNG' },
  { value: 'image/jpeg', label: 'JPEG' },
]

/**
 * The organisation logo (DENDO, 2026-10-16).
 *
 * Its own card with its own buttons rather than a field in the big form: a
 * file upload is not something to submit alongside fifteen other values, and
 * replacing the logo takes effect the moment it is saved — everywhere at once,
 * which is worth saying on the page.
 */
const LogoCard = ({ canChange }: { canChange: boolean }) => {
  const { data } = useBrandingQuery()
  const [uploadLogo, { isLoading: isUploading }] = useUploadLogoMutation()
  const [clearLogo, { isLoading: isClearing }] = useClearLogoMutation()
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState<string | null>(null)

  const onChoose = async (file: File | undefined) => {
    if (!file) return
    setError(null)
    setSaved(null)
    try {
      const result = await uploadLogo(file).unwrap()
      setSaved(`${result.fileName} is now the logo.`)
    } catch (caught) {
      setError(parseApiError(caught).message)
    }
  }

  const onClear = async () => {
    setError(null)
    setSaved(null)
    try {
      await clearLogo().unwrap()
      setSaved('Back to the logo the apps ship with.')
    } catch (caught) {
      setError(parseApiError(caught).message)
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Logo</CardTitle>
        <CardDescription>
          Used in the Admin Panel, on the employee website, on every payslip and as the browser
          tab icon. Changing it here changes all of them at once.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-center gap-4">
          <div className="grid size-20 shrink-0 place-items-center rounded-lg border border-border bg-card p-2">
            <BrandLogo className="max-h-full max-w-full" />
          </div>
          <div className="min-w-0 flex-1 space-y-1">
            <p className="text-sm font-medium">
              {data?.logoUrl ? 'Your uploaded logo' : 'The logo the apps ship with'}
            </p>
            <p className="text-xs text-muted-foreground">
              PNG, JPEG or WebP, up to 2 MB. A square image with a little space around the mark
              works best — it is shown small in the sidebar and larger on a payslip.
            </p>
            <p className="text-xs text-muted-foreground">
              SVG is not accepted: it is a scriptable document, and this is the one file served
              to everyone, including on the sign-in page.
            </p>
          </div>
        </div>

        {canChange ? (
          <div className="flex flex-wrap items-center gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="brandLogo">Upload a new logo</Label>
              <Input
                id="brandLogo" type="file" accept="image/png,image/jpeg,image/webp"
                disabled={isUploading}
                onChange={(event) => onChoose(event.target.files?.[0])}
              />
            </div>
            {data?.logoUrl ? (
              <Button
                type="button" variant="outline" className="self-end"
                disabled={isClearing} onClick={onClear}
              >
                Remove
              </Button>
            ) : null}
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">Only a Super Admin can change the logo.</p>
        )}

        {error ? <FormError message={error} /> : null}
        {saved ? <p className="text-sm text-emerald-700" role="status">{saved}</p> : null}
      </CardContent>
    </Card>
  )
}

export const SettingsPage = () => {
  const { isSuperAdmin } = useRole()
  const { data, isLoading, isError, refetch } = useSettingsQuery()
  const [updateSettings, { isLoading: isSaving }] = useUpdateSettingsMutation()
  const [error, setError] = useState<ReturnType<typeof parseApiError> | null>(null)
  const [saved, setSaved] = useState(false)

  if (isLoading) return <div className="flex justify-center py-16"><Spinner className="h-6 w-6" /></div>
  if (isError || !data) return <ErrorState message="Could not load settings." onRetry={refetch} />

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError(null)
    setSaved(false)
    const form = new FormData(event.currentTarget)
    try {
      await updateSettings({
        forgotCheckoutReminderDelayMinutes: Number(form.get('forgotCheckoutReminderDelayMinutes')),
        casualLeaveMaxRequestDays: Number(form.get('casualLeaveMaxRequestDays')),
        casualLeaveMonthlyAccrual: Number(form.get('casualLeaveMonthlyAccrual')),
        medicalCertificateMaxSizeMb: Number(form.get('medicalCertificateMaxSizeMb')),
        medicalCertificateRetentionDays: Number(form.get('medicalCertificateRetentionDays')),
        // The server requires at least one: an empty list would refuse every
        // upload, and that reads as a broken feature rather than a setting.
        medicalCertificateAllowedTypes: form.getAll('medicalCertificateAllowedTypes').map(String),
        attendanceGeofenceEnabled: form.get('attendanceGeofenceEnabled') === 'on',
        attendanceIpCheckEnabled: form.get('attendanceIpCheckEnabled') === 'on',
        // One per line, commas tolerated — people paste these out of a router
        // page or an email from the ISP, and the separator they arrive with is
        // not worth a validation error.
        attendanceAllowedIpRanges: String(form.get('attendanceAllowedIpRanges') ?? '')
          .split(/[\n,]/)
          .map((entry) => entry.trim())
          .filter(Boolean),
        loginMaxFailuresPerAddress: Number(form.get('loginMaxFailuresPerAddress')),
        loginAddressWindowMinutes: Number(form.get('loginAddressWindowMinutes')),
        loginMaxFailuresPerAccount: Number(form.get('loginMaxFailuresPerAccount')),
        loginAccountLockMinutes: Number(form.get('loginAccountLockMinutes')),
        payslipCompanyName: String(form.get('payslipCompanyName') ?? '').trim(),
        // Trimmed, and sent as an empty string when cleared: blank is a real
        // choice here, and the payslip leaves the line off rather than
        // printing an empty one.
        payslipCompanyAddress: String(form.get('payslipCompanyAddress') ?? '').trim(),
        payslipFooterNote: String(form.get('payslipFooterNote') ?? '').trim(),
        payslipCompanyPan: String(form.get('payslipCompanyPan') ?? '').trim().toUpperCase(),
        payslipCompanyGstin: String(form.get('payslipCompanyGstin') ?? '').trim().toUpperCase(),
        payslipSecondAddressEnabled: form.get('payslipSecondAddressEnabled') === 'on',
        payslipCompanySecondAddress:
          String(form.get('payslipCompanySecondAddress') ?? '').trim(),
        payslipSecondAddressLabel:
          String(form.get('payslipSecondAddressLabel') ?? '').trim() || 'Admin Office',
        reimbursementReceiptRequiredAbove: Number(
          form.get('reimbursementReceiptRequiredAbove'),
        ),
      }).unwrap()
      setSaved(true)
    } catch (caught) {
      setError(parseApiError(caught))
    }
  }

  return (
    <div className="max-w-2xl">
      <PageHeader
        title="Settings"
        description={
          isSuperAdmin
            ? 'Values the system reads at runtime. Changing one takes effect immediately.'
            : 'Read-only. Only a Super Admin can change these.'
        }
      />

      <div className="mb-4">
        <LogoCard canChange={isSuperAdmin} />
      </div>

      <form onSubmit={onSubmit} className="space-y-4">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Organisation</CardTitle>
            <CardDescription>
              Every business date — work dates, grace periods, monthly accrual — is resolved in
              this timezone, not the server's.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="space-y-1.5">
              <Label htmlFor="tz">Timezone</Label>
              {/* Read-only here: changing it would re-interpret every stored
                  business date, so it is a migration, not a setting toggle. */}
              <Input id="tz" value={data.organizationTimezone} disabled />
              <p className="text-xs text-muted-foreground">
                Fixed after go-live — changing it would reinterpret every recorded work date.
              </p>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Attendance</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-1.5">
              <Label htmlFor="reminder">Forgotten-checkout reminder (minutes)</Label>
              <Input id="reminder" name="forgotCheckoutReminderDelayMinutes" type="number"
                min={5} max={1440} required disabled={!isSuperAdmin}
                defaultValue={data.forgotCheckoutReminderDelayMinutes} />
              <p className="text-xs text-muted-foreground">
                How long after the shift ends before the employee is reminded. The system never
                checks anyone out automatically.
              </p>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Attendance security</CardTitle>
            <CardDescription>
              What a punch has to satisfy before it is accepted. Coordinates are supplied by the
              phone and can be altered before they reach the server, so the geofence alone does
              not prove where somebody was — the network check is the one that cannot be edited
              in transit.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                name="attendanceGeofenceEnabled"
                disabled={!isSuperAdmin}
                defaultChecked={data.attendanceGeofenceEnabled}
                className="mt-0.5 h-4 w-4 rounded border-input"
              />
              <span>
                Require employees to be inside the office radius to check in
                <span className="block text-xs text-muted-foreground">
                  With this off, the app and website no longer ask for a location, so a punch is
                  immediate and no position is recorded. Turn on the office network check below
                  first, or a check-in will be accepted from anywhere.
                </span>
              </span>
            </label>

            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                name="attendanceIpCheckEnabled"
                disabled={!isSuperAdmin}
                defaultChecked={data.attendanceIpCheckEnabled}
                className="mt-0.5 h-4 w-4 rounded border-input"
              />
              <span>
                Require check-in from the office network
                <span className="block text-xs text-muted-foreground">
                  Check-out is flagged rather than refused, so leaving the building never costs
                  someone their check-out.
                </span>
              </span>
            </label>

            <div className="space-y-1.5">
              <Label htmlFor="ipRanges">Office addresses</Label>
              <textarea
                id="ipRanges"
                name="attendanceAllowedIpRanges"
                rows={3}
                disabled={!isSuperAdmin}
                defaultValue={data.attendanceAllowedIpRanges.join('\n')}
                placeholder={'203.0.113.7\n203.0.113.0/24'}
                className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm font-mono disabled:opacity-60"
              />
              <p className="text-xs text-muted-foreground">
                One per line — the office's <strong>public</strong> address as the internet sees
                it, not 192.168.x.x. While this is empty the check stays off, so switching it on
                before filling it in cannot lock anyone out.
              </p>
              <p className="text-xs text-amber-700">
                Employees on mobile data will not match. If your broadband address is dynamic it
                will change without warning and check-in will start failing — ask your ISP for a
                static IP before relying on this.
              </p>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Sign-in security</CardTitle>
            <CardDescription>
              Limits on wrong passwords, for admins and employees alike. Only failed attempts
              count, so people signing in normally never use these up.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="loginAccountMax">Wrong passwords before an account is locked</Label>
              <Input id="loginAccountMax" name="loginMaxFailuresPerAccount" type="number" min={3} max={100}
                required disabled={!isSuperAdmin} defaultValue={data.loginMaxFailuresPerAccount} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="loginAccountLock">Account lock (minutes)</Label>
              <Input id="loginAccountLock" name="loginAccountLockMinutes" type="number" min={1} max={1440}
                required disabled={!isSuperAdmin} defaultValue={data.loginAccountLockMinutes} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="loginAddressMax">Failed attempts allowed from one address</Label>
              <Input id="loginAddressMax" name="loginMaxFailuresPerAddress" type="number" min={5} max={1000}
                required disabled={!isSuperAdmin} defaultValue={data.loginMaxFailuresPerAddress} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="loginAddressWindow">…within, and locked for (minutes)</Label>
              <Input id="loginAddressWindow" name="loginAddressWindowMinutes" type="number" min={1} max={1440}
                required disabled={!isSuperAdmin} defaultValue={data.loginAddressWindowMinutes} />
            </div>
            <p className="text-xs text-amber-700 sm:col-span-2">
              Everyone at the office reaches the internet from the same address. If that address is
              locked, nobody in the building can sign in until it clears — keep the per-address
              figure well above the number of mistyped passwords a normal morning produces.
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Leave</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="clMax">Maximum days per Casual Leave request</Label>
              <Input id="clMax" name="casualLeaveMaxRequestDays" type="number" min={1} max={60}
                required disabled={!isSuperAdmin} defaultValue={data.casualLeaveMaxRequestDays} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="clAccrual">Monthly Casual Leave accrual</Label>
              <Input id="clAccrual" name="casualLeaveMonthlyAccrual" type="number" step="0.5"
                min={0} max={10} required disabled={!isSuperAdmin}
                defaultValue={data.casualLeaveMonthlyAccrual} />
              <p className="text-xs text-muted-foreground">
                Credited from the joining month, never prorated.
              </p>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Medical certificates</CardTitle>
            <CardDescription>
              What employees may attach to a sick leave request, and how long it is kept.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5 sm:col-span-2">
              <Label>Accepted file types</Label>
              <div className="flex flex-wrap gap-4">
                {CERTIFICATE_TYPES.map((type) => (
                  <label key={type.value} className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      name="medicalCertificateAllowedTypes"
                      value={type.value}
                      disabled={!isSuperAdmin}
                      defaultChecked={data.medicalCertificateAllowedTypes.includes(type.value)}
                      className="h-4 w-4 rounded border-input"
                    />
                    {type.label}
                  </label>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">
                The employee app offers exactly these, so nobody can pick a file that would
                only be refused after uploading it.
              </p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="maxSize">Maximum size (MB)</Label>
              <Input id="maxSize" name="medicalCertificateMaxSizeMb" type="number" min={1} max={50}
                required disabled={!isSuperAdmin} defaultValue={data.medicalCertificateMaxSizeMb} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="retention">Retention (days)</Label>
              <Input id="retention" name="medicalCertificateRetentionDays" type="number"
                min={30} max={3650} required disabled={!isSuperAdmin}
                defaultValue={data.medicalCertificateRetentionDays} />
              <p className="text-xs text-muted-foreground">
                Certificates are permanently deleted after this. The leave record keeps showing
                one was supplied.
              </p>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Payslip letterhead</CardTitle>
            <CardDescription>
              What prints at the top and bottom of every payslip. Each payslip records these
              as they stood when it was issued, so changing them here never alters a payslip
              that has already gone out.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="payslipCompanyName">Company name</Label>
              <Input
                id="payslipCompanyName" name="payslipCompanyName" maxLength={120} required
                disabled={!isSuperAdmin} defaultValue={data.payslipCompanyName}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="payslipCompanyAddress">Registered address</Label>
              <textarea
                id="payslipCompanyAddress"
                name="payslipCompanyAddress"
                rows={4}
                maxLength={300}
                disabled={!isSuperAdmin}
                defaultValue={data.payslipCompanyAddress}
                placeholder={'123 Example Street\nTiruppur, Tamil Nadu 641601'}
                className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm disabled:opacity-60"
              />
              <p className="text-xs text-muted-foreground">
                One line per line — it prints exactly as typed. Leave it empty and the payslip
                shows only the company name, rather than a blank space where an address
                should be.
              </p>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="payslipCompanyPan">PAN</Label>
                <Input
                  id="payslipCompanyPan" name="payslipCompanyPan" maxLength={20}
                  disabled={!isSuperAdmin} defaultValue={data.payslipCompanyPan}
                  placeholder="e.g. AAFCI3189J"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="payslipCompanyGstin">GSTIN</Label>
                <Input
                  id="payslipCompanyGstin" name="payslipCompanyGstin" maxLength={20}
                  disabled={!isSuperAdmin} defaultValue={data.payslipCompanyGstin}
                  placeholder="e.g. 33AAFCI3189J1ZD"
                />
              </div>
            </div>
            <p className="text-xs text-muted-foreground">
              Printed under the address. Left off the payslip while empty — a made-up number on
              a pay document is worse than none.
            </p>

            <div className="space-y-3 rounded-lg border border-border p-3">
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  name="payslipSecondAddressEnabled"
                  disabled={!isSuperAdmin}
                  defaultChecked={data.payslipSecondAddressEnabled}
                  className="mt-0.5 h-4 w-4 rounded border-input"
                />
                <span>
                  Show a second address
                  <span className="block text-xs text-muted-foreground">
                    For an operations or admin office separate from the registered one. Off
                    means one address, which is what most payslips carry.
                  </span>
                </span>
              </label>

              <div className="space-y-1.5">
                <Label htmlFor="payslipSecondAddressLabel">What to call it</Label>
                <Input
                  id="payslipSecondAddressLabel" name="payslipSecondAddressLabel" maxLength={40}
                  disabled={!isSuperAdmin} defaultValue={data.payslipSecondAddressLabel}
                  placeholder="Admin Office"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="payslipCompanySecondAddress">Second address</Label>
                <textarea
                  id="payslipCompanySecondAddress"
                  name="payslipCompanySecondAddress"
                  rows={3}
                  maxLength={300}
                  disabled={!isSuperAdmin}
                  defaultValue={data.payslipCompanySecondAddress}
                  className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm disabled:opacity-60"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="payslipFooterNote">Closing note</Label>
              <textarea
                id="payslipFooterNote"
                name="payslipFooterNote"
                rows={2}
                maxLength={300}
                disabled={!isSuperAdmin}
                defaultValue={data.payslipFooterNote}
                placeholder="e.g. Raise any query about this payslip with HR within 7 days."
                className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm disabled:opacity-60"
              />
              <p className="text-xs text-muted-foreground">
                Printed under the breakdown, above the computer-generated notice. Optional.
              </p>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Reimbursement</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-1.5">
              <Label htmlFor="receiptAbove">A bill is required above (₹)</Label>
              <Input
                id="receiptAbove" name="reimbursementReceiptRequiredAbove" type="number"
                min={0} step="0.01" required disabled={!isSuperAdmin}
                defaultValue={data.reimbursementReceiptRequiredAbove}
              />
              <p className="text-xs text-muted-foreground">
                Below this an employee may claim without attaching anything. Zero makes a bill
                mandatory on every claim. There is no maximum claim amount — approving one is
                what decides it.
              </p>
            </div>
          </CardContent>
        </Card>

        <FormError message={error?.message} fields={error?.fields} />
        {saved ? <p className="text-sm text-emerald-700">Saved.</p> : null}

        {isSuperAdmin ? (
          <div className="flex justify-end">
            <Button type="submit" disabled={isSaving}>Save settings</Button>
          </div>
        ) : null}
      </form>
    </div>
  )
}
