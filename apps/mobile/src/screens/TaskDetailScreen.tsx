import { useState } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import {
  useAddSubtaskMutation, useAddTimeEntryMutation, useTaskQuery,
  useUpdateSubtaskMutation, useUpdateTaskMutation, type TaskStatus,
} from '@/features/tasks/taskApi'
import { useDashboardQuery } from '@/features/attendance/attendanceApi'
import { BackButton, Badge, Body, Button, Card, ErrorText, Field, Heading, Label } from '@/components'
import { theme, formatDate } from '@/lib/theme'
import { errorMessage } from '@/lib/errors'
import { HOURS_PLACEHOLDER, hoursToMinutes } from '@/lib/dates'
import { STATUS_LABEL, STATUS_TONE, entryHours, hoursLabel } from '@/screens/TasksScreen'
import { useStatusBarStyle } from '@/components/ScreenHeader'

const STATUSES: TaskStatus[] = ['TODO', 'IN_PROGRESS', 'BLOCKED', 'COMPLETED']

export const TaskDetailScreen = ({ taskId, onBack }: { taskId: string; onBack: () => void }) => {
  // Pale background, so the clock and battery icons must stay dark.
  useStatusBarStyle('dark-content')

  const insets = useSafeAreaInsets()
  const { data: task } = useTaskQuery(taskId)
  // The work date a time entry belongs to is the server's business date, not
  // the device's calendar day — they differ on an overnight shift.
  const { data: dashboard } = useDashboardQuery()

  const [updateTask] = useUpdateTaskMutation()
  const [addSubtask, { isLoading: addingSubtask }] = useAddSubtaskMutation()
  const [updateSubtask] = useUpdateSubtaskMutation()
  const [addTimeEntry, { isLoading: loggingTime }] = useAddTimeEntryMutation()

  const [subtaskTitle, setSubtaskTitle] = useState('')
  const [hours, setHours] = useState('')
  const [note, setNote] = useState('')
  const [error, setError] = useState<string | null>(null)

  if (!task) {
    return (
      <View style={[styles.flex, { paddingTop: insets.top + theme.spacing(3) }]}>
        <Body muted>Loading…</Body>
      </View>
    )
  }

  const locked = task.isLocked

  const run = async (action: () => Promise<unknown>) => {
    setError(null)
    try {
      await action()
    } catch (caught) {
      setError(errorMessage(caught))
    }
  }

  const changeStatus = (status: TaskStatus) =>
    void run(async () => {
      await updateTask({ taskId, status }).unwrap()
    })

  const logTime = () => {
    // Employees think in hours; the API stores whole minutes.
    const parsed = hoursToMinutes(hours)
    if (parsed === null) {
      setError('Enter the hours worked as a number, for example 1.5.')
      return
    }
    if (!dashboard) {
      setError('Still loading your work date. Try again in a moment.')
      return
    }
    void run(async () => {
      await addTimeEntry({
        taskId, workDate: dashboard.workDate, minutes: parsed, note: note.trim() || undefined,
      }).unwrap()
      setHours('')
      setNote('')
    })
  }

  return (
    <ScrollView
      style={styles.flex}
      contentContainerStyle={[
        styles.content,
        { paddingTop: insets.top + theme.spacing(3), paddingBottom: insets.bottom + theme.spacing(6) },
      ]}
    >
      <BackButton onPress={onBack} to="tasks" />
      <Heading>{task.title}</Heading>
      {task.description ? <Body muted>{task.description}</Body> : null}

      <ErrorText message={error} />

      {locked ? (
        <Card>
          <Body>
            This task was locked{task.lockedAt ? ` on ${formatDate(task.lockedAt)}` : ''} and can no
            longer be edited. Ask your admin if something needs to change.
          </Body>
        </Card>
      ) : null}

      <Card>
        <Label>Status</Label>
        <View style={styles.chips}>
          {STATUSES.map((status) => {
            const selected = task.status === status
            return (
              <Pressable
                key={status}
                disabled={locked}
                onPress={() => changeStatus(status)}
                style={[styles.chip, selected && styles.chipSelected, locked && styles.chipDisabled]}
              >
                <Text style={[styles.chipText, selected && styles.chipTextSelected]}>
                  {STATUS_LABEL[status]}
                </Text>
              </Pressable>
            )
          })}
        </View>
        <View style={styles.metaRow}>
          {task.dueDate ? <Badge label={`due ${formatDate(task.dueDate)}`} /> : null}
          {task.completedAt ? (
            <Badge label={`completed ${formatDate(task.completedAt)}`} tone="success" />
          ) : null}
          <Badge label={STATUS_LABEL[task.status]} tone={STATUS_TONE[task.status]} />
        </View>
      </Card>

      <Card>
        <Label>Subtasks</Label>
        {task.subtasks.length === 0 ? <Body muted>No subtasks.</Body> : null}
        {task.subtasks.map((subtask) => (
          <Pressable
            key={subtask.id}
            disabled={locked}
            onPress={() =>
              // Tapping toggles between done and in progress; the four-state
              // machine lives on the task itself, not on every line item.
              changeSubtask(subtask.id, subtask.status === 'COMPLETED' ? 'IN_PROGRESS' : 'COMPLETED')
            }
            style={styles.subtaskRow}
          >
            <Text style={[styles.subtaskText, subtask.status === 'COMPLETED' && styles.subtaskDone]}>
              {subtask.status === 'COMPLETED' ? '☑' : '☐'}  {subtask.title}
            </Text>
          </Pressable>
        ))}

        {!locked ? (
          <View style={styles.addRow}>
            <Field
              value={subtaskTitle}
              onChangeText={setSubtaskTitle}
              placeholder="Add a subtask"
              style={styles.grow}
            />
            <Button
              title="Add"
              variant="outline"
              loading={addingSubtask}
              disabled={!subtaskTitle.trim()}
              onPress={() =>
                void run(async () => {
                  await addSubtask({ taskId, title: subtaskTitle.trim() }).unwrap()
                  setSubtaskTitle('')
                })
              }
            />
          </View>
        ) : null}
      </Card>

      <Card>
        <Label>Time</Label>
        <Body muted>{hoursLabel(task.totalMinutes)}</Body>
        {task.timeEntries.map((entry) => (
          <View key={entry.id} style={styles.entryRow}>
            <Body muted>{formatDate(entry.workDate)}</Body>
            <Text style={styles.entryMinutes}>{entryHours(entry.minutes)}</Text>
          </View>
        ))}

        {!locked ? (
          <>
            <View style={styles.addRow}>
              <Field
                value={hours}
                onChangeText={setHours}
                placeholder={`Hours worked — ${HOURS_PLACEHOLDER}`}
                keyboardType="decimal-pad"
                style={styles.grow}
              />
              <Button title="Log" variant="outline" loading={loggingTime} onPress={logTime} />
            </View>
            <Field value={note} onChangeText={setNote} placeholder="Note (optional)" />
            {dashboard ? <Body muted>Logged against {formatDate(dashboard.workDate)}.</Body> : null}
          </>
        ) : null}
      </Card>

      {task.reviews.length ? (
        <Card>
          <Label>Admin feedback</Label>
          {task.reviews.map((review) => (
            <View key={review.id} style={styles.review}>
              <Body>{review.feedback}</Body>
              <Body muted>{review.adminName} · {formatDate(review.createdAt)}</Body>
            </View>
          ))}
        </Card>
      ) : null}
    </ScrollView>
  )

  function changeSubtask(subtaskId: string, status: TaskStatus) {
    void run(async () => {
      await updateSubtask({ taskId, subtaskId, status }).unwrap()
    })
  }
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: theme.colors.background },
  content: { paddingHorizontal: theme.spacing(5), gap: theme.spacing(3) },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 },
  chip: {
    paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999,
    borderWidth: 1, borderColor: theme.colors.border,
  },
  chipSelected: { backgroundColor: theme.colors.primary, borderColor: theme.colors.primary },
  chipDisabled: { opacity: 0.5 },
  chipText: { color: theme.colors.foreground, fontWeight: '600' },
  chipTextSelected: { color: theme.colors.primaryForeground },
  metaRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: theme.spacing(3) },
  subtaskRow: { paddingVertical: 8 },
  subtaskText: { ...theme.text.body, color: theme.colors.foreground },
  subtaskDone: { color: theme.colors.muted, textDecorationLine: 'line-through' },
  addRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: theme.spacing(2) },
  grow: { flex: 1 },
  entryRow: {
    flexDirection: 'row', justifyContent: 'space-between',
    alignItems: 'center', paddingVertical: 6,
  },
  entryMinutes: { ...theme.text.bodyStrong, color: theme.colors.foreground },
  review: { paddingVertical: 8, gap: 4 },
})
