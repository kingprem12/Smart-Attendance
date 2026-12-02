import { useState } from 'react'
import { Alert, Modal, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import {
  useCancelLeaveMutation, useCreateLeaveMutation, useLeaveBalanceQuery,
  useMyLeavesQuery, useMyPermissionsQuery, useMyWfhQuery, useCancelWfhMutation,
  type LeaveType, type RequestStatus,
} from '@/features/leave/leaveApi'
import { useMeQuery } from '@/features/auth/authApi'
import { useUploadProfileImageMutation } from '@/features/profile/profileApi'
import { pickCertificate } from '@/lib/pickers'
import { PermissionSheet } from '@/screens/PermissionSheet'
import { ScreenHeader } from '@/components/ScreenHeader'
import { WfhSheet } from '@/screens/WfhSheet'
import { DATE_PLACEHOLDER, canCancelRequest, toIsoDate } from '@/lib/dates'
import { errorMessage } from '@/lib/errors'
import { Badge, Body, Button, Card, ErrorText, Field, Heading, Label } from '@/components'
import { DateField } from '@/components/DateTimeFields'
import { theme, formatDate, formatClockTime } from '@/lib/theme'

const STATUS_TONE: Record<RequestStatus, 'success' | 'warning' | 'danger' | 'muted'> = {
  APPROVED: 'success', PENDING: 'warning', REJECTED: 'danger', CANCELLED: 'muted',
}

const TYPE_LABEL: Record<LeaveType, string> = {
  CASUAL: 'Casual leave', SICK: 'Sick leave', LOSS_OF_PAY: 'Loss of pay',
}

export const LeaveScreen = () => {
  const insets = useSafeAreaInsets()
  const { data: leaves, refetch, isFetching } = useMyLeavesQuery()
  const { data: balance } = useLeaveBalanceQuery()
  const [cancelLeave] = useCancelLeaveMutation()
  const [applying, setApplying] = useState(false)
  const [requestingPermission, setRequestingPermission] = useState(false)
  const [requestingWfh, setRequestingWfh] = useState(false)
  const { data: me } = useMeQuery()
  const { data: permissions } = useMyPermissionsQuery()
  const { data: wfh } = useMyWfhQuery()
  const [cancelWfh] = useCancelWfhMutation()
  const [error, setError] = useState<string | null>(null)

  const cancel = (id: string) =>
    // Cancelling is whole-request only; to take fewer days you cancel and
    // re-apply (PRD §64). Saying so avoids a confusing refusal later.
    Alert.alert(
      'Cancel this request?',
      'The whole request is cancelled. To take fewer days, cancel and apply again.',
      [
        { text: 'Keep it', style: 'cancel' },
        {
          text: 'Cancel request',
          style: 'destructive',
          onPress: async () => {
            setError(null)
            try {
              await cancelLeave(id).unwrap()
            } catch (caught) {
              setError(errorMessage(caught, 'Could not cancel.'))
            }
          },
        },
      ],
    )

  return (
    <View style={styles.flex}>
      <ScrollView
        // The header applies the safe-area inset itself, so iOS must not add
        // its own on top: "automatic" pushed the gradient down the screen and
        // left the pale background showing above it.
        contentInsetAdjustmentBehavior="never"
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + theme.spacing(8) }]}
        refreshControl={<RefreshControl refreshing={isFetching} onRefresh={() => void refetch()} />}
      >
        <ScreenHeader subtitle="TIME OFF" title="Leave" overlap={theme.spacing(8)} />

        <View style={styles.body}>
        <Card style={styles.lifted}>
          <Body muted>Casual leave available</Body>
          <Text style={styles.balance}>{balance?.balance ?? '—'}</Text>
          <Body muted>
            {balance ? `${balance.accruedTotal} accrued · ${balance.consumedTotal} used` : ''}
          </Body>
        </Card>

        <Button title="Apply for leave" onPress={() => setApplying(true)} />
        <Button
          title="Request permission"
          variant="outline"
          onPress={() => setRequestingPermission(true)}
        />
        <Button
          title="Request work from home"
          variant="outline"
          onPress={() => setRequestingWfh(true)}
        />

        <ErrorText message={error} />

        {leaves?.data.length === 0 ? (
          <Card>
            <Body muted>You have not applied for any leave yet.</Body>
          </Card>
        ) : null}

        {leaves?.data.map((leave) => (
          <Card key={leave.id}>
            <View style={styles.cardHeader}>
              <View style={styles.flexShrink}>
                <Text style={styles.type}>{TYPE_LABEL[leave.type]}</Text>
                <Body muted>
                  {formatDate(leave.fromDate)}
                  {leave.fromDate !== leave.toDate ? ` – ${formatDate(leave.toDate)}` : ''}
                </Body>
              </View>
              <Badge label={leave.status.toLowerCase()} tone={STATUS_TONE[leave.status]} />
            </View>

            <View style={styles.daysRow}>
              <Body>
                <Text style={styles.days}>{leave.days}</Text> day
                {Number(leave.days) === 1 ? '' : 's'}
              </Body>
              {/* The gap against the calendar span is the non-working days
                  excluded, not a mistake. */}
              {Number(leave.days) !== leave.calendarDays ? (
                <Body muted> of {leave.calendarDays} calendar days</Body>
              ) : null}
            </View>

            <Body muted>{leave.reason}</Body>

            {leave.rejectionReason ? (
              <View style={styles.rejection}>
                <Body muted>Reason given: {leave.rejectionReason}</Body>
              </View>
            ) : null}

            {canCancelRequest(leave.status, leave.fromDate) ? (
              <View style={styles.cancelRow}>
                <Button title="Cancel request" variant="outline" onPress={() => cancel(leave.id)} />
              </View>
            ) : null}
          </Card>
        ))}
        {permissions?.data.length ? (
          <>
            <Label>Permission requests</Label>
            {permissions.data.map((permission) => (
              <Card key={permission.id}>
                <View style={styles.cardHeader}>
                  <View style={styles.flexShrink}>
                    <Text style={styles.type}>{formatDate(permission.date)}</Text>
                    <Body muted>
                      {formatClockTime(permission.startTime)} – {formatClockTime(permission.endTime)}
                      {' · '}
                      {Math.floor(permission.durationMinutes / 60)}h{' '}
                      {String(permission.durationMinutes % 60).padStart(2, '0')}m
                    </Body>
                  </View>
                  <Badge
                    label={permission.status.toLowerCase()}
                    tone={STATUS_TONE[permission.status]}
                  />
                </View>
                <Body muted>{permission.reason}</Body>
                {permission.rejectionReason ? (
                  <Body muted>Reason given: {permission.rejectionReason}</Body>
                ) : null}
              </Card>
            ))}
          </>
        ) : null}
        {wfh?.data.length ? (
          <>
            <Label>Work from home</Label>
            {wfh.data.map((request) => (
              <Card key={request.id}>
                <View style={styles.cardHeader}>
                  <View style={styles.flexShrink}>
                    <Text style={styles.type}>
                      {formatDate(request.fromDate)}
                      {request.fromDate !== request.toDate
                        ? ` – ${formatDate(request.toDate)}`
                        : ''}
                    </Text>
                  </View>
                  <Badge label={request.status.toLowerCase()} tone={STATUS_TONE[request.status]} />
                </View>
                {request.reason ? <Body muted>{request.reason}</Body> : null}
                {request.rejectionReason ? (
                  <Body muted>Reason given: {request.rejectionReason}</Body>
                ) : null}
                {canCancelRequest(request.status, request.fromDate) ? (
                  <View style={styles.cancelRow}>
                    <Button
                      title="Cancel request"
                      variant="outline"
                      onPress={() =>
                        Alert.alert('Cancel this request?', 'You will need to re-apply.', [
                          { text: 'Keep', style: 'cancel' },
                          {
                            text: 'Cancel request',
                            style: 'destructive',
                            onPress: () => {
                              cancelWfh(request.id)
                                .unwrap()
                                .catch((caught) =>
                                  setError(errorMessage(caught, 'Could not cancel.')),
                                )
                            },
                          },
                        ])
                      }
                    />
                  </View>
                ) : null}
              </Card>
            ))}
          </>
        ) : null}
        </View>
      </ScrollView>

      <WfhSheet visible={requestingWfh} onClose={() => setRequestingWfh(false)} />

      <PermissionSheet
        visible={requestingPermission}
        onClose={() => setRequestingPermission(false)}
      />

      <ApplyLeaveSheet
        visible={applying}
        balance={balance?.balance ?? 0}
        isIntern={me?.type === 'INTERN'}
        onClose={() => setApplying(false)}
      />
    </View>
  )
}

/**
 * Interns apply through a single form and say whether the reason is personal
 * or medical (DENDO, 2026-08-26, revising D31). The choice maps to the same
 * leave types employees pick by hand — personal to Casual, medical to Sick —
 * so the certificate rule and the balance check are the server's, unchanged.
 */
const INTERN_REASONS = [
  { key: 'CASUAL' as const, label: 'Personal reason' },
  { key: 'SICK' as const, label: 'Medical reason' },
]

const ApplyLeaveSheet = ({
  visible, balance, isIntern, onClose,
}: { visible: boolean; balance: number; isIntern: boolean; onClose: () => void }) => {
  // `presentationStyle="pageSheet"` is honoured on iOS only. On Android the
  // modal fills the screen, so its content starts under the status bar and the
  // heading collides with the clock. The inset is applied here rather than to
  // the shared sheet style because only this full-screen case needs it.
  const insets = useSafeAreaInsets()
  const [createLeave, { isLoading }] = useCreateLeaveMutation()
  const [uploadFile, { isLoading: uploading }] = useUploadProfileImageMutation()
  const [type, setType] = useState<LeaveType>('CASUAL')
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [reason, setReason] = useState('')
  const [certificate, setCertificate] = useState<{ id: string; name: string } | null>(null)
  const [error, setError] = useState<string | null>(null)

  const reset = () => {
    setFromDate(''); setToDate(''); setReason(''); setCertificate(null); setError(null)
  }

  const attachCertificate = async () => {
    setError(null)
    const picked = await pickCertificate()
    if (!picked) return
    if (picked.error) {
      setError(picked.error)
      return
    }
    try {
      const file = await uploadFile({
        uri: picked.uri, name: picked.name, type: picked.type, purpose: 'MEDICAL_CERTIFICATE',
      }).unwrap()
      setCertificate({ id: file.id, name: picked.name })
    } catch (caught) {
      setError(errorMessage(caught, 'Could not upload the certificate.'))
    }
  }

  const submit = async () => {
    setError(null)
    const from = toIsoDate(fromDate)
    const to = toDate.trim() ? toIsoDate(toDate) : from
    // Caught here rather than sent: the server would answer with a message
    // about ISO format, which is not the format the employee was shown.
    if (!from) { setError('Enter the start date as DD-MM-YYYY.'); return }
    if (!to) { setError('Enter the end date as DD-MM-YYYY.'); return }

    const send = (leaveType: LeaveType) =>
      createLeave({
        type: leaveType, fromDate: from, toDate: to, reason,
        ...(certificate ? { medicalCertificateFileId: certificate.id } : {}),
      }).unwrap()

    try {
      await send(type)
      reset()
      onClose()
    } catch (caught) {
      const code = (caught as { data?: { code?: string } })?.data?.code

      /**
       * An intern picks a reason, not a leave type, so there is no Loss of Pay
       * chip for them to choose. Rather than refuse and leave them with no way
       * to request unavoidable time off, offer it — using the server's own
       * working-day count instead of guessing at one here.
       */
      if (isIntern && code === 'CL_INSUFFICIENT_BALANCE') {
        Alert.alert(
          'Not enough leave left',
          `You have ${balance} day(s) available. Submit this as unpaid leave instead?`,
          [
            { text: 'Cancel', style: 'cancel' },
            {
              text: 'Submit as unpaid',
              onPress: () => {
                send('LOSS_OF_PAY')
                  .then(() => { reset(); onClose() })
                  .catch((retry) =>
                    setError(errorMessage(retry, 'Could not submit the request.')),
                  )
              },
            },
          ],
        )
        return
      }

      // Covers the 7-day cap, insufficient balance, and the certificate rule —
      // each of which the server explains better than a generic message would.
      setError(errorMessage(caught, 'Could not submit the request.'))
    }
  }

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <ScrollView
        contentContainerStyle={[styles.sheet, { paddingTop: insets.top + theme.spacing(5) }]}
        keyboardShouldPersistTaps="handled">
        <Heading>Apply for leave</Heading>

        <View>
          <Label>{isIntern ? 'Reason' : 'Type'}</Label>
          <View style={styles.typeRow}>
            {(isIntern
              ? INTERN_REASONS
              : (['CASUAL', 'SICK', 'LOSS_OF_PAY'] as const).map((key) => ({
                  key, label: TYPE_LABEL[key],
                }))
            ).map((option) => (
              <Pressable
                key={option.key}
                onPress={() => setType(option.key)}
                style={[styles.typeChip, type === option.key && styles.typeChipActive]}
              >
                <Text
                  style={[styles.typeChipText, type === option.key && styles.typeChipTextActive]}
                >
                  {option.label}
                </Text>
              </Pressable>
            ))}
          </View>

          {isIntern ? (
            <Body muted>
              You have {balance} day(s) available. Unused days carry to next month.
              {type === 'SICK' ? ' More than one day needs a medical certificate.' : ''}
            </Body>
          ) : (
            <>
              {type === 'CASUAL' ? (
                <Body muted>You have {balance} day(s) available. Requests cannot exceed 7 days.</Body>
              ) : null}
              {type === 'SICK' ? (
                <Body muted>More than one day needs a medical certificate.</Body>
              ) : null}
              {type === 'LOSS_OF_PAY' ? (
                <Body muted>Unpaid. Use this when your leave balance cannot cover the days.</Body>
              ) : null}
            </>
          )}
        </View>

        <View>
          <Label>From</Label>
          <DateField value={fromDate} onChange={setFromDate} />
        </View>

        <View>
          <Label>To</Label>
          <DateField
            value={toDate}
            onChange={setToDate}
            placeholder={`${DATE_PLACEHOLDER} — blank for a single day`}
          />
        </View>

        {/* Sick leave beyond one day is refused without a certificate (PRD
            §57), so the attachment belongs on the form rather than being
            discovered through a rejection. */}
        {type === 'SICK' ? (
          <View>
            <Label>Medical certificate</Label>
            {certificate ? (
              <View style={styles.attachRow}>
                <Body muted>{certificate.name}</Body>
                <Text style={styles.removeLink} onPress={() => setCertificate(null)}>Remove</Text>
              </View>
            ) : (
              <Body muted>Required for more than one day. PDF or PNG.</Body>
            )}
            <Button
              title={certificate ? 'Replace certificate' : 'Attach certificate'}
              variant="outline"
              loading={uploading}
              onPress={attachCertificate}
            />
          </View>
        ) : null}

        <View>
          <Label>Reason</Label>
          <Field value={reason} onChangeText={setReason} placeholder="Why you need the time off" multiline />
        </View>

        <ErrorText message={error} />

        <Button
          title="Submit request"
          onPress={submit}
          loading={isLoading}
          disabled={!fromDate || !reason}
        />
        <Button title="Cancel" variant="outline" onPress={onClose} />
      </ScrollView>
    </Modal>
  )
}

const styles = StyleSheet.create({
  attachRow: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    gap: 12, marginBottom: 8,
  },
  removeLink: { color: theme.colors.danger, fontWeight: '600' },
  flex: { flex: 1, backgroundColor: theme.colors.background },
  content: { flexGrow: 1 },
  body: { paddingHorizontal: theme.spacing(5), gap: theme.spacing(4) },
  lifted: { marginTop: -theme.spacing(8) },
  balance: { ...theme.text.figure, color: theme.colors.foreground },
  cardHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 },
  flexShrink: { flexShrink: 1 },
  type: { ...theme.text.heading, color: theme.colors.foreground },
  daysRow: { flexDirection: 'row', alignItems: 'baseline', marginVertical: theme.spacing(2) },
  days: { ...theme.text.display },
  rejection: {
    marginTop: theme.spacing(2), paddingTop: theme.spacing(2),
    borderTopWidth: 1, borderTopColor: theme.colors.border,
  },
  cancelRow: { marginTop: theme.spacing(3) },
  sheet: { padding: theme.spacing(5), gap: theme.spacing(4) },
  typeRow: { flexDirection: 'row', gap: 8, marginBottom: theme.spacing(2), flexWrap: 'wrap' },
  typeChip: {
    paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999,
    borderWidth: 1, borderColor: theme.colors.border,
  },
  typeChipActive: { backgroundColor: theme.colors.primary, borderColor: theme.colors.primary },
  typeChipText: { ...theme.text.bodyStrong, color: theme.colors.foreground },
  typeChipTextActive: { color: theme.colors.primaryForeground, fontWeight: '600' },
})
