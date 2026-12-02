import { useState } from 'react'
import { ScrollView, StyleSheet, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import {
  useAddQueryMessageMutation, useQueryThreadQuery, useRequestReopenMutation,
} from '@/features/queries/queryApi'
import { BackButton, Badge, Body, Button, Card, ErrorText, Field, Heading, Label } from '@/components'
import { theme, formatDate, formatTime } from '@/lib/theme'
import { errorMessage } from '@/lib/errors'
import { QUERY_STATUS_LABEL, QUERY_STATUS_TONE } from '@/screens/QueriesScreen'
import { useStatusBarStyle } from '@/components/ScreenHeader'

export const QueryDetailScreen = ({
  queryId, onBack,
}: { queryId: string; onBack: () => void }) => {
  // Pale background, so the clock and battery icons must stay dark.
  useStatusBarStyle('dark-content')

  const insets = useSafeAreaInsets()
  const { data: thread } = useQueryThreadQuery(queryId)
  const [addMessage, { isLoading: sending }] = useAddQueryMessageMutation()
  const [requestReopen, { isLoading: reopening }] = useRequestReopenMutation()

  const [reply, setReply] = useState('')
  const [reopenReason, setReopenReason] = useState('')
  const [error, setError] = useState<string | null>(null)

  if (!thread) {
    return (
      <View style={[styles.flex, { paddingTop: insets.top + theme.spacing(3) }]}>
        <Body muted>Loading…</Body>
      </View>
    )
  }

  // A closed thread takes no more messages; reopening is a request an admin
  // decides on, not something the employee can do directly (PRD §110).
  const isClosed = thread.status === 'CLOSED'
  const pendingReopen = thread.reopenRequests.some((r) => r.status === 'PENDING')

  const run = async (action: () => Promise<unknown>) => {
    setError(null)
    try {
      await action()
    } catch (caught) {
      setError(errorMessage(caught))
    }
  }

  return (
    <ScrollView
      style={styles.flex}
      contentContainerStyle={[
        styles.content,
        { paddingTop: insets.top + theme.spacing(3), paddingBottom: insets.bottom + theme.spacing(6) },
      ]}
    >
      <BackButton onPress={onBack} to="queries" />
      <Heading>{thread.subject}</Heading>

      <View style={styles.badges}>
        <Badge label={QUERY_STATUS_LABEL[thread.status]} tone={QUERY_STATUS_TONE[thread.status]} />
        {thread.isConfidential ? <Badge label="confidential" tone="danger" /> : null}
      </View>

      <ErrorText message={error} />

      <Card>
        <Body>{thread.body}</Body>
        <Body muted>You · {formatDate(thread.createdAt)} {formatTime(thread.createdAt)}</Body>
      </Card>

      {thread.messages.map((message) => (
        <Card
          key={message.id}
          style={message.authorType === 'ADMIN' ? styles.fromAdmin : undefined}
        >
          <Body>{message.body}</Body>
          <Body muted>
            {message.authorType === 'ADMIN' ? message.authorName : 'You'} ·{' '}
            {formatDate(message.createdAt)} {formatTime(message.createdAt)}
          </Body>
        </Card>
      ))}

      {thread.reopenRequests.map((request) => (
        <Card key={request.id}>
          <Label>Reopen request</Label>
          <Body muted>{request.reason}</Body>
          <Badge
            label={request.status.toLowerCase()}
            tone={request.status === 'APPROVED' ? 'success'
              : request.status === 'REJECTED' ? 'danger' : 'warning'}
          />
          {request.rejectionReason ? <Body muted>{request.rejectionReason}</Body> : null}
        </Card>
      ))}

      {isClosed ? (
        <Card>
          <Label>This query is closed</Label>
          {pendingReopen ? (
            <Body muted>Your reopen request is waiting for an admin decision.</Body>
          ) : (
            <>
              <Body muted>Ask an admin to reopen it if there is more to discuss.</Body>
              <Field
                value={reopenReason}
                onChangeText={setReopenReason}
                placeholder="Why should this be reopened?"
                multiline
                style={styles.multiline}
              />
              <Button
                title="Request reopen"
                loading={reopening}
                disabled={!reopenReason.trim()}
                onPress={() =>
                  void run(async () => {
                    await requestReopen({ queryId, reason: reopenReason.trim() }).unwrap()
                    setReopenReason('')
                  })
                }
              />
            </>
          )}
        </Card>
      ) : (
        <Card>
          <Label>Reply</Label>
          <Field
            value={reply}
            onChangeText={setReply}
            placeholder="Add to this conversation"
            multiline
            style={styles.multiline}
          />
          <Button
            title="Send"
            loading={sending}
            disabled={!reply.trim()}
            onPress={() =>
              void run(async () => {
                await addMessage({ queryId, body: reply.trim() }).unwrap()
                setReply('')
              })
            }
          />
        </Card>
      )}
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: theme.colors.background },
  content: { paddingHorizontal: theme.spacing(5), gap: theme.spacing(3) },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  fromAdmin: { backgroundColor: '#eef2ff', borderColor: theme.colors.primary },
  multiline: { height: 96, textAlignVertical: 'top', marginTop: 8 },
})
