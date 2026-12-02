import { type FormEvent, useState } from 'react'
import { AlertTriangle, MapPin, Plus } from 'lucide-react'
import {
  useActivateOfficeLocationMutation, useCreateOfficeLocationMutation,
  useOfficeLocationsQuery, useUpdateOfficeLocationMutation, type OfficeLocation,
} from '@/features/office/officeApi'
import { useRole } from '@/features/auth/useRole'
import { parseApiError } from '@/lib/apiError'
import { formatDate } from '@/lib/utils'
import {
  Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle,
  Input, Label, PageHeader,
} from '@/components/ui'
import { Dialog, FormError } from '@/components/ui/dialog'

export const OfficeLocationsPage = () => {
  const { isSuperAdmin } = useRole()
  const { data, isLoading, isError, refetch } = useOfficeLocationsQuery()
  const [activate] = useActivateOfficeLocationMutation()
  const [editing, setEditing] = useState<OfficeLocation | null>(null)
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const makeActive = async (id: string) => {
    setError(null)
    try {
      await activate(id).unwrap()
    } catch (caught) {
      setError(parseApiError(caught).message)
    }
  }

  const active = data?.find((l) => l.isActive)

  return (
    <div>
      <PageHeader
        title="Office location"
        description="The geofence attendance is checked against. Exactly one location is active at a time."
        action={
          isSuperAdmin ? (
            <Button onClick={() => setCreating(true)}>
              <Plus className="h-4 w-4" />
              Add location
            </Button>
          ) : null
        }
      />

      {/* Without an active location nobody can check in at all, so this is
          stated rather than left for someone to discover at 9am. */}
      {!isLoading && !active ? (
        <div className="mb-4 flex items-start gap-3 rounded-lg border border-destructive/30 bg-destructive/5 p-4">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
          <div className="text-sm">
            <p className="font-medium text-destructive">No active location</p>
            <p className="text-muted-foreground">
              Employees cannot check in or out until one is active.
            </p>
          </div>
        </div>
      ) : null}

      {error ? <div className="mb-4"><FormError message={error} /></div> : null}

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {data?.map((location) => (
          <Card key={location.id} className={location.isActive ? 'border-primary/40' : undefined}>
            <CardHeader className="pb-3">
              <div className="flex items-start justify-between">
                <CardTitle className="flex items-center gap-2 text-base">
                  <MapPin className="h-4 w-4" />
                  {location.name}
                </CardTitle>
                {location.isActive ? <Badge>Active</Badge> : <Badge variant="secondary">Inactive</Badge>}
              </div>
              <CardDescription>
                {location.latitude.toFixed(6)}, {location.longitude.toFixed(6)}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-2 text-sm text-muted-foreground">
              <p>Radius · {location.radiusMeters} m</p>
              {location.isActive ? <p>In use since {formatDate(location.effectiveFrom)}</p> : null}
              <a
                className="inline-block text-xs text-primary hover:underline"
                href={`https://www.google.com/maps?q=${location.latitude},${location.longitude}`}
                target="_blank" rel="noreferrer"
              >
                View on a map
              </a>
              {isSuperAdmin ? (
                <div className="flex gap-2 pt-2">
                  <Button variant="outline" size="sm" onClick={() => setEditing(location)}>Edit</Button>
                  {!location.isActive ? (
                    <Button size="sm" onClick={() => makeActive(location.id)}>Make active</Button>
                  ) : null}
                </div>
              ) : null}
            </CardContent>
          </Card>
        ))}
        {isLoading ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
        {isError ? <Button variant="outline" onClick={refetch}>Could not load — retry</Button> : null}
      </div>

      <div className="mt-6 rounded-lg border bg-muted/30 p-4 text-sm text-muted-foreground">
        <p className="font-medium text-foreground">Changing the location does not rewrite history</p>
        <p className="mt-1">
          Each attendance record stores the coordinates, radius and measured distance that
          applied when the punch was made, so past attendance still explains itself after a move.
        </p>
      </div>

      <LocationDialog
        open={creating || Boolean(editing)} location={editing}
        onClose={() => { setCreating(false); setEditing(null) }}
      />
    </div>
  )
}

const LocationDialog = ({
  open, location, onClose,
}: { open: boolean; location: OfficeLocation | null; onClose: () => void }) => {
  const [create, { isLoading: isCreating }] = useCreateOfficeLocationMutation()
  const [update, { isLoading: isUpdating }] = useUpdateOfficeLocationMutation()
  const [error, setError] = useState<ReturnType<typeof parseApiError> | null>(null)

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError(null)
    const form = new FormData(event.currentTarget)
    const body = {
      name: String(form.get('name')),
      latitude: Number(form.get('latitude')),
      longitude: Number(form.get('longitude')),
      radiusMeters: Number(form.get('radiusMeters')),
    }
    try {
      if (location) await update({ id: location.id, body }).unwrap()
      else await create(body).unwrap()
      onClose()
    } catch (caught) {
      setError(parseApiError(caught))
    }
  }

  return (
    <Dialog
      open={open} onClose={onClose}
      title={location ? `Edit ${location.name}` : 'Add office location'}
      description={
        location
          ? undefined
          : 'The first location created becomes active automatically. Later ones must be activated explicitly.'
      }
    >
      <form onSubmit={onSubmit} className="space-y-4" key={location?.id ?? 'new'}>
        <div className="space-y-1.5">
          <Label htmlFor="name">Name</Label>
          <Input id="name" name="name" required autoFocus defaultValue={location?.name}
            placeholder="e.g. Head Office" />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="latitude">Latitude</Label>
            <Input id="latitude" name="latitude" type="number" step="0.000001" min={-90} max={90}
              required defaultValue={location?.latitude} placeholder="12.915800" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="longitude">Longitude</Label>
            <Input id="longitude" name="longitude" type="number" step="0.000001" min={-180} max={180}
              required defaultValue={location?.longitude} placeholder="77.616500" />
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="radiusMeters">Radius (metres)</Label>
          <Input id="radiusMeters" name="radiusMeters" type="number" min={10} max={5000}
            required defaultValue={location?.radiusMeters ?? 200} />
          <p className="text-xs text-muted-foreground">
            Below about 50 m, ordinary GPS error starts rejecting employees who are inside the
            building.
          </p>
        </div>
        <FormError message={error?.message} fields={error?.fields} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={isCreating || isUpdating}>
            {location ? 'Save changes' : 'Add location'}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
