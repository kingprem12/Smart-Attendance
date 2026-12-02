import { useState } from 'react'
import { Modal, Pressable, RefreshControl, ScrollView, StyleSheet, Switch, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import {
  useCreateQueryMutation, useMyQueriesQuery, type QueryStatus,
} from '@/features/queries/queryApi'
import { BackButton, Badge, Body, Button, Card, ErrorText, Field, Heading, Label } from '@/components'
import { theme, formatDate } from '@/lib/theme'
import { errorMessage } from '@/lib/errors'
import { useStatusBarStyle } from '@/components/ScreenHeader'

export const QUERY_STATUS_LABEL: Record<QueryStatus, string> = {
  PENDING: 'Pending',
  IN_REVIEW: 'In review',
  RESOLVED: 'Resolved',
  CLOSED: 'Closed',
}

export const QUERY_STATUS_TONE: Record<QueryStatus, 'muted' | 'success' | 'warning' | 'danger'> = {
  PENDING: 'warning',
  IN_REVIEW: 'warning',
  RESOLVED: 'success',
  CLOSED: 'muted',
}

const NewQuerySheet = ({ visible, onClose }: { visible: boolean; onClose: () => void }) => {
  const insets = useSafeAreaInsets()
  const [subject, setSubject] = useState('')
  const [body, setBody] = useState('')
  const [isConfidential, setConfidential] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [createQuery, { isLoading }] = useCreateQueryMutation()

  const close = () => {
    setSubject('')
    setBody('')
    setConfidential(false)
    setError(null)
    onClose()
  }

  const submit = async () => {
    setError(null)
    try {
      await createQuery({ subject: subject.trim(), body: body.trim(), isConfidential }).unwrap()
      close()
    } catch (caught) {
      setError(errorMessage(caught))
    }
  }

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={close}>
      <ScrollView
        style={styles.flex}
        contentContainerStyle={[styles.sheet, { paddingTop: insets.top + theme.spacing(3) }]}
        keyboardShouldPersistTaps="handled"
      >
        <Heading>Raise a query</Heading>

        <View>
          <Label>Subject</Label>
          <Field value={subject} onChangeText={setSubject} placeholder="What is this about?" />
        </View>

        <View>
          <Label>Details</Label>
          <Field
            value={body}
            onChangeText={setBody}
            placeholder="Explain the issue"
            multiline
            style={styles.multiline}
          />
        </View>

        {/* The whole row toggles: a bare Switch is a small target, and the
            explanation beside it is what the employee is actually reading. */}
        <Pressable style={styles.switchRow} onPress={() => setConfidential((on) => !on)}>
          <View style={styles.grow}>
            <Label>Confidential</Label>
            {/* Confidential queries reach HR and Super Admin only — never the
                department admin (PRD §107). Saying so is the whole point of
                the toggle. */}
            <Body muted>
              Only HR and Super Admin can read a confidential query. Your department admin cannot.
            </Body>
          </View>
          <Switch value={isConfidential} onValueChange={setConfidential} />
        </Pressable>

        <ErrorText message={error} />
        <Button
          title="Submit query"
          onPress={submit}
          loading={isLoading}
          disabled={!subject.trim() || !body.trim()}
        />
        <Button title="Cancel" variant="outline" onPress={close} />
      </ScrollView>
    </Modal>
  )
}

export const QueriesScreen = ({
  onBack, onOpenQuery,
}: { onBack: () => void; onOpenQuery: (queryId: string) => void }) => {
  // Pale background, so the clock and battery icons must stay dark.
  useStatusBarStyle('dark-content')

  const insets = useSafeAreaInsets()
  const [creating, setCreating] = useState(false)
  const { data, refetch, isFetching } = useMyQueriesQuery({ page: 1 })

  return (
    <>
      <ScrollView
        style={styles.flex}
        contentContainerStyle={[
          styles.content,
          { paddingTop: insets.top + theme.spacing(3), paddingBottom: insets.bottom + theme.spacing(6) },
        ]}
        refreshControl={<RefreshControl refreshing={isFetching} onRefresh={() => void refetch()} />}
      >
        <BackButton onPress={onBack} to="profile" />
        <Heading>My queries</Heading>
        <Button title="Raise a query" onPress={() => setCreating(true)} />

        {data?.data.length === 0 ? (
          <Card><Body muted>You have not raised any queries.</Body></Card>
        ) : null}

        {data?.data.map((thread) => (
          <Pressable key={thread.id} onPress={() => onOpenQuery(thread.id)}>
            <Card>
              <View style={styles.header}>
                <Text style={styles.title}>{thread.subject}</Text>
                <Badge
                  label={QUERY_STATUS_LABEL[thread.status]}
                  tone={QUERY_STATUS_TONE[thread.status]}
                />
              </View>
              <Body muted>Raised {formatDate(thread.createdAt)}</Body>
              {thread.isConfidential ? <Badge label="confidential" tone="danger" /> : null}
              <Body muted>
                {thread.messages.length === 0
                  ? 'No replies yet'
                  : `${thread.messages.length} message(s)`}
              </Body>
            </Card>
          </Pressable>
        ))}
      </ScrollView>

      <NewQuerySheet visible={creating} onClose={() => setCreating(false)} />
    </>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: theme.colors.background },
  content: { paddingHorizontal: theme.spacing(5), gap: theme.spacing(3) },
  sheet: {
    paddingHorizontal: theme.spacing(5), paddingBottom: theme.spacing(8),
    gap: theme.spacing(3), backgroundColor: theme.colors.background, flexGrow: 1,
  },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 },
  title: { ...theme.text.heading, color: theme.colors.foreground, flexShrink: 1 },
  multiline: { height: 120, textAlignVertical: 'top' },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  grow: { flex: 1 },
})
