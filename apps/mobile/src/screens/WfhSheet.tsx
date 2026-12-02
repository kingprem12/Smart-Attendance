import { useState } from 'react'
import { Modal, ScrollView, StyleSheet, View } from 'react-native'
import { useCreateWfhMutation } from '@/features/leave/leaveApi'
import { Body, Button, ErrorText, Field, Heading, Label } from '@/components'
import { DateField } from '@/components/DateTimeFields'
import { DATE_PLACEHOLDER, toIsoDate } from '@/lib/dates'
import { errorMessage } from '@/lib/errors'
import { theme } from '@/lib/theme'

/**
 * Working remotely needs approval in advance (PRD §62) — it is not something
 * an employee reports afterwards. The reason is optional, so the form does not
 * insist on one.
 */
export const WfhSheet = ({ visible, onClose }: { visible: boolean; onClose: () => void }) => {
  const [createWfh, { isLoading }] = useCreateWfhMutation()
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)

  const close = () => {
    setFromDate(''); setToDate(''); setReason(''); setError(null)
    onClose()
  }

  const submit = async () => {
    setError(null)
    const from = toIsoDate(fromDate)
    const to = toDate.trim() ? toIsoDate(toDate) : from
    // Caught here rather than sent: the server replies in ISO terms, which is
    // not the format the employee was shown.
    if (!from) { setError('Enter the start date as DD-MM-YYYY.'); return }
    if (!to) { setError('Enter the end date as DD-MM-YYYY.'); return }

    try {
      await createWfh({ fromDate: from, toDate: to, reason: reason.trim() || undefined }).unwrap()
      close()
    } catch (caught) {
      setError(errorMessage(caught, 'Could not submit the request.'))
    }
  }

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={close}>
      <ScrollView contentContainerStyle={styles.sheet} keyboardShouldPersistTaps="handled">
        <Heading>Work from home</Heading>
        <Body muted>
          Needs approval before you work remotely, so send it in advance.
        </Body>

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

        <View>
          <Label>Reason</Label>
          <Field
            value={reason}
            onChangeText={setReason}
            placeholder="Optional"
            multiline
            style={styles.multiline}
          />
        </View>

        <ErrorText message={error} />
        <Button title="Submit request" onPress={submit} loading={isLoading} disabled={!fromDate} />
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
  multiline: { height: 96, textAlignVertical: 'top' },
})
