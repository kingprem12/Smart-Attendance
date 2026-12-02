import { type FormEvent, useState } from 'react'
import { parseApiError } from '@/lib/apiError'
import { employmentTypeLabel, formatDate } from '@/lib/utils'
import {
  Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, ErrorState, Input,
  Label, PageHeader, Spinner,
} from '@/components/ui'
import { FormError, Select } from '@/components/ui/dialog'
import {
  BLOOD_GROUPS, useMyProfileQuery, useUpdateMyProfileMutation, useUploadFileMutation,
} from '../employeeApi'
import { BankDetailCard } from './BankDetailCard'

/**
 * What the employee may change about themselves (PRD §13), and what only HR
 * can (PRD §14).
 *
 * The admin-controlled half is shown as plain text with no control beside it,
 * because the server refuses those fields outright — its schema is strict, so
 * an editable-looking box would be a box whose save always fails.
 */
export const ProfilePage = () => {
  const { data: me, isLoading, isError, refetch } = useMyProfileQuery()
  const [updateProfile, { isLoading: saving }] = useUpdateMyProfileMutation()
  const [uploadFile, { isLoading: uploadingImage }] = useUploadFileMutation()
  const [error, setError] = useState<ReturnType<typeof parseApiError> | null>(null)
  const [saved, setSaved] = useState(false)

  if (isLoading) return <div className="flex justify-center py-16"><Spinner className="h-6 w-6" /></div>
  if (isError || !me) return <ErrorState message="Could not load your profile." onRetry={refetch} />

  const save = async (body: Parameters<typeof updateProfile>[0]) => {
    setError(null)
    setSaved(false)
    try {
      await updateProfile(body).unwrap()
      setSaved(true)
    } catch (caught) {
      setError(parseApiError(caught))
    }
  }

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const bloodGroup = String(form.get('bloodGroup') ?? '')
    void save({
      mobileNumber: String(form.get('mobileNumber') ?? ''),
      emergencyName: String(form.get('emergencyName') ?? ''),
      emergencyRelation: String(form.get('emergencyRelation') ?? ''),
      emergencyMobile: String(form.get('emergencyMobile') ?? ''),
      // Null clears it. An empty string is not one of the eight types and the
      // server would refuse it.
      bloodGroup: bloodGroup || null,
    })
  }

  /**
   * Two calls, not one: the image is stored first, and the id returned is what
   * attaches it. The server re-checks on the second that the file exists, was
   * uploaded by this employee, and is an image — so nobody can set someone
   * else's picture, or point an avatar at a medical certificate.
   */
  const onPickImage = async (file: File | undefined) => {
    if (!file) return
    setError(null)
    setSaved(false)
    try {
      const uploaded = await uploadFile({ file, purpose: 'PROFILE_IMAGE' }).unwrap()
      await save({ profileImageId: uploaded.id })
    } catch (caught) {
      setError(parseApiError(caught))
    }
  }

  return (
    <div className="max-w-3xl space-y-4">
      <PageHeader title="My profile" description="Keep your contact details current — HR uses them in an emergency." />

      <Card>
        <CardContent className="flex flex-wrap items-center gap-4 p-5">
          {me.profileImageUrl ? (
            <img src={me.profileImageUrl} alt="" className="size-16 shrink-0 rounded-full object-cover" />
          ) : (
            <span className="grid size-16 shrink-0 place-items-center rounded-full bg-primary-subtle text-lg font-semibold text-primary">
              {me.firstName[0]}{me.lastName[0]}
            </span>
          )}
          <div className="min-w-0 flex-1">
            <p className="text-lg font-semibold">{me.firstName} {me.lastName}</p>
            <p className="text-sm text-muted-foreground">
              {me.employeeCode} · {employmentTypeLabel(me.type)}
              {me.designation ? ` · ${me.designation}` : ''}
            </p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="photo" className="text-xs text-muted-foreground">Change photo</Label>
            <Input
              id="photo"
              type="file"
              accept="image/png,image/jpeg"
              disabled={uploadingImage || saving}
              onChange={(event) => void onPickImage(event.target.files?.[0])}
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Employment</CardTitle>
          <CardDescription>
            HR keeps these. Ask them if something here is wrong — your password and sign-in email
            are theirs to change too.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <dl className="grid gap-4 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-muted-foreground">Department</dt>
              <dd className="font-medium">{me.currentDepartment?.name ?? '—'}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Joined</dt>
              <dd className="font-medium">{formatDate(me.joiningDate)}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Sign-in email</dt>
              <dd className="font-medium">{me.email}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Status</dt>
              <dd><Badge variant={me.status === 'ACTIVE' ? 'success' : 'secondary'}>{me.status.toLowerCase()}</Badge></dd>
            </div>
          </dl>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Your details</CardTitle>
          <CardDescription>These are yours to keep up to date.</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={onSubmit} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="mobileNumber">Mobile number</Label>
                <Input id="mobileNumber" name="mobileNumber" maxLength={20} defaultValue={me.mobileNumber ?? ''} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="bloodGroup">Blood group</Label>
                <Select id="bloodGroup" name="bloodGroup" defaultValue={me.bloodGroup ?? ''}>
                  <option value="">Not set</option>
                  {BLOOD_GROUPS.map((group) => <option key={group} value={group}>{group}</option>)}
                </Select>
                {/* Only the eight types, because this is the field somebody
                    reads in an emergency: "O positive" looks answered while
                    being unusable. */}
                <p className="text-xs text-muted-foreground">
                  HR does not collect this at onboarding, so only you can supply it.
                </p>
              </div>
            </div>

            <fieldset className="space-y-4 rounded-lg border border-border p-4">
              <legend className="px-1 text-sm font-medium">Emergency contact</legend>
              <div className="grid gap-4 sm:grid-cols-3">
                <div className="space-y-1.5">
                  <Label htmlFor="emergencyName">Name</Label>
                  <Input id="emergencyName" name="emergencyName" maxLength={120} defaultValue={me.emergencyName ?? ''} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="emergencyRelation">Relationship</Label>
                  <Input id="emergencyRelation" name="emergencyRelation" maxLength={60} defaultValue={me.emergencyRelation ?? ''} />
                </div>
                <div className="space-y-1.5">
                  {/* Not "Mobile number": the employee's own field above
                      carries that name, and two controls with one accessible
                      name are ambiguous to a screen reader. */}
                  <Label htmlFor="emergencyMobile">Their mobile number</Label>
                  <Input id="emergencyMobile" name="emergencyMobile" maxLength={20} defaultValue={me.emergencyMobile ?? ''} />
                </div>
              </div>
            </fieldset>

            <FormError message={error?.message} fields={error?.fields} />
            <div className="flex items-center gap-3">
              <Button type="submit" disabled={saving}>Save changes</Button>
              {saved ? <p className="text-sm text-success">Saved.</p> : null}
            </div>
          </form>
        </CardContent>
      </Card>

      <BankDetailCard />
    </div>
  )
}
