import { useState } from 'react'
import { Modal, ScrollView, StyleSheet, View } from 'react-native'
import { useCreatePermissionMutation } from '@/features/leave/leaveApi'
import { Body, Button, ErrorText, Field, Heading, Label } from '@/components'
import { DateField, TimeField } from '@/components/DateTimeFields'
import { isValidTime, toIsoDate } from '@/lib/dates'
import { errorMessage } from '@/lib/errors'
import { theme } from '@/lib/theme'

/**
 * A short absence within one working day — a bank appointment, a school run.
 * Distinct from leave: it costs no Casual Leave balance and is measured in
 * minutes rather than days, which is why it has its own form.
 */
export const PermissionSheet = ({
  visible, onClose,
}: { visible: boolean; onClose: () => void }) => {
  const [createPermission, { isLoading }] = useCreatePermissionMutation()
  const [date, setDate] = useState('')
  const [startTime, setStartTime] = useState('')
  const [endTime, setEndTime] = useState('')
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)

  const close = () => {
    setDate(''); setStartTime(''); setEndTime(''); setReason(''); setError(null)
    onClose()
  }

  const submit = async () => {
    setError(null)
    const isoDate = toIsoDate(date)
    // Checked here rather than sent: the server answers in ISO terms, which is
    // not the format the employee was shown.
    if (!isoDate) { setError('Enter the date as DD-MM-YYYY.'); return }
    if (!isValidTime(startTime) || !isValidTime(endTime)) {
      setError('Enter both times as HH:MM on a 24-hour clock.')
      return
    }
    if (endTime <= startTime) {
      setError('The end time must be after the start time.')
      return
    }

    try {
      await createPermission({ date: isoDate, startTime, endTime, reason }).unwrap()
      close()
    } catch (caught) {
      setError(errorMessage(caught, 'Could not submit the request.'))
    }
  }

  const minutes = () => {
    if (!isValidTime(startTime) || !isValidTime(endTime) || endTime <= startTime) return null
    const [sh, sm] = startTime.split(':').map(Number)
    const [eh, em] = endTime.split(':').map(Number)
    return eh * 60 + em - (sh * 60 + sm)
  }

  const duration = minutes()

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={close}>
      <ScrollView contentContainerStyle={styles.sheet} keyboardShouldPersistTaps="handled">
        <Heading>Request permission</Heading>
        <Body muted>
          A short absence within one working day. It does not use your casual leave balance.
        </Body>

        <View>
          <Label>Date</Label>
          <DateField value={date} onChange={setDate} />
        </View>

        <View style={styles.timeRow}>
          <View style={styles.timeField}>
            <Label>From</Label>
            <TimeField value={startTime} onChange={setStartTime} />
          </View>
          <View style={styles.timeField}>
            <Label>To</Label>
            <TimeField value={endTime} onChange={setEndTime} />
          </View>
        </View>

        {/* Shown before submitting, because the duration is what an admin
            actually reviews. */}
        {duration ? (
          <Body muted>{Math.floor(duration / 60)}h {String(duration % 60).padStart(2, '0')}m away.</Body>
        ) : null}

        <View>
          <Label>Reason</Label>
          <Field
            value={reason}
            onChangeText={setReason}
            placeholder="Why you need the time"
            multiline
            style={styles.multiline}
          />
        </View>

        <ErrorText message={error} />
        <Button
          title="Submit request"
          onPress={submit}
          loading={isLoading}
          disabled={!date || !startTime || !endTime || !reason.trim()}
        />
        <Button title="Cancel" variant="outline" onPress={close} />
      </ScrollView>
    </Modal>
  )
}

const styles = StyleSheet.create({
  sheet: {
    paddingHorizontal: theme.spacing(5),
    paddingTop: theme.spacing(5),
    paddingBottom: theme.spacing(8),
    gap: theme.spacing(3),
    backgroundColor: theme.colors.background,
    flexGrow: 1,
  },
  timeRow: { flexDirection: 'row', gap: theme.spacing(3) },
  timeField: { flex: 1 },
  multiline: { height: 96, textAlignVertical: 'top' },
})
