import { useMemo, useState } from 'react'
import {
  Modal, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View,
} from 'react-native'
import { ListTodo } from 'lucide-react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import {
  useAddSubtaskMutation, useAddTimeEntryMutation, useCreateTaskMutation, useMyTasksQuery,
  type Task, type TaskStatus,
} from '@/features/tasks/taskApi'
import { useDashboardQuery } from '@/features/attendance/attendanceApi'
import { DATE_PLACEHOLDER, HOURS_PLACEHOLDER, hoursToMinutes, toIsoDate } from '@/lib/dates'
import { Badge, Body, Button, Card, ErrorText, Field, Heading, Label } from '@/components'
import { DateField } from '@/components/DateTimeFields'
import { ScreenHeader } from '@/components/ScreenHeader'
import { theme, formatDate } from '@/lib/theme'
import { errorMessage } from '@/lib/errors'
import { TaskDonut, type TaskSlice } from '@/components/charts'

export const STATUS_LABEL: Record<TaskStatus, string> = {
  TODO: 'To do',
  IN_PROGRESS: 'In progress',
  BLOCKED: 'Blocked',
  COMPLETED: 'Completed',
}

export const STATUS_TONE: Record<TaskStatus, 'muted' | 'success' | 'warning' | 'danger'> = {
  TODO: 'muted',
  IN_PROGRESS: 'warning',
  BLOCKED: 'danger',
  COMPLETED: 'success',
}

export const hoursLabel = (minutes: number) =>
  minutes === 0 ? 'No time logged' : `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m logged`

/** A single entry's duration, without the "logged" suffix the summary uses. */
export const entryHours = (minutes: number) =>
  `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`

const NewTaskSheet = ({ visible, onClose }: { visible: boolean; onClose: () => void }) => {
  const insets = useSafeAreaInsets()
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [dueDate, setDueDate] = useState('')
  const [subtasks, setSubtasks] = useState<string[]>([])
  const [subtaskDraft, setSubtaskDraft] = useState('')
  const [hours, setHours] = useState('')
  const [error, setError] = useState<string | null>(null)

  const [createTask, { isLoading }] = useCreateTaskMutation()
  const [addSubtask] = useAddSubtaskMutation()
  const [addTimeEntry] = useAddTimeEntryMutation()
  // Time is attributed to the server's business date, not the device's
  // calendar day — they differ on an overnight shift.
  const { data: dashboard } = useDashboardQuery()

  const close = () => {
    setTitle('')
    setDescription('')
    setDueDate('')
    setSubtasks([])
    setSubtaskDraft('')
    setHours('')
    setError(null)
    onClose()
  }

  const addDraftSubtask = () => {
    const text = subtaskDraft.trim()
    if (!text) return
    setSubtasks((current) => [...current, text])
    setSubtaskDraft('')
  }

  const submit = async () => {
    setError(null)

    let due: string | undefined
    if (dueDate.trim()) {
      const iso = toIsoDate(dueDate)
      if (!iso) { setError('Enter the due date as DD-MM-YYYY.'); return }
      due = iso
    }

    let minutes: number | null = null
    if (hours.trim()) {
      minutes = hoursToMinutes(hours)
      if (minutes === null) { setError('Enter the hours worked as a number, for example 1.5.'); return }
    }

    try {
      const task = await createTask({
        title: title.trim(),
        description: description.trim() || undefined,
        dueDate: due,
      }).unwrap()

      // The task is created first because subtasks and time entries hang off
      // its id. A failure part-way leaves a real task with less on it, which
      // the employee can finish by opening it — better than losing the lot.
      for (const subtask of subtasks) {
        await addSubtask({ taskId: task.id, title: subtask }).unwrap()
      }
      if (minutes !== null && dashboard) {
        await addTimeEntry({ taskId: task.id, workDate: dashboard.workDate, minutes }).unwrap()
      }
      close()
    } catch (caught) {
      setError(errorMessage(caught, 'Could not create the task.'))
    }
  }

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={close}>
      <ScrollView
        style={styles.flex}
        contentContainerStyle={[styles.sheet, { paddingTop: insets.top + theme.spacing(3) }]}
        keyboardShouldPersistTaps="handled"
      >
        <Heading>New task</Heading>

        <View>
          <Label>Title</Label>
          <Field value={title} onChangeText={setTitle} placeholder="What are you working on?" />
        </View>

        <View>
          <Label>Description</Label>
          <Field
            value={description}
            onChangeText={setDescription}
            placeholder="Optional detail"
            multiline
            style={styles.multiline}
          />
        </View>

        {/* Stacked rather than side by side: the date field now carries a
            calendar button, and at half width on a small phone the input was
            too narrow to show DD-MM-YYYY. */}
        <View>
          <Label>Due date</Label>
          <DateField
            value={dueDate}
            onChange={setDueDate}
            placeholder={`${DATE_PLACEHOLDER} (optional)`}
          />
        </View>

        <View>
          <Label>Hours worked</Label>
          {/* A duration, not a time of day — so no AM/PM picker here. Both
              shapes people write are accepted, and the hint says so. */}
          <Field
            value={hours}
            onChangeText={setHours}
            placeholder={HOURS_PLACEHOLDER}
            keyboardType="decimal-pad"
          />
          <Text style={styles.hoursHint}>Hours worked, e.g. 1.5 or 1:30</Text>
        </View>
        {dashboard ? (
          <Body muted>Hours are logged against {formatDate(dashboard.workDate)}. Add more later as you go.</Body>
        ) : null}

        <View>
          <Label>Subtasks</Label>
          {subtasks.map((subtask, index) => (
            <View key={`${subtask}-${index}`} style={styles.subtaskRow}>
              <Body>• {subtask}</Body>
              <Text
                style={styles.removeLink}
                onPress={() => setSubtasks((current) => current.filter((_, i) => i !== index))}
              >
                Remove
              </Text>
            </View>
          ))}
          <View style={styles.row}>
            <Field
              value={subtaskDraft}
              onChangeText={setSubtaskDraft}
              placeholder="Break the work into steps"
              style={styles.grow}
              onSubmitEditing={addDraftSubtask}
              returnKeyType="done"
            />
            <Button
              title="Add"
              variant="outline"
              onPress={addDraftSubtask}
              disabled={!subtaskDraft.trim()}
            />
          </View>
        </View>

        <ErrorText message={error} />
        <Button title="Create task" onPress={submit} loading={isLoading} disabled={!title.trim()} />
        <Button title="Cancel" variant="outline" onPress={close} />
      </ScrollView>
    </Modal>
  )
}

export const TasksScreen = ({ onOpenTask }: { onOpenTask: (task: Task) => void }) => {
  const insets = useSafeAreaInsets()
  const [creating, setCreating] = useState(false)
  /**
   * Which page has been asked for, not which is shown — the query accumulates,
   * so the list holds every page up to this one.
   *
   * Resets to 1 on its own whenever a task is opened, because this screen is
   * unmounted while the detail screen is up. That is what keeps an edited task
   * from showing its old status in a list loaded three pages deep.
   */
  const [page, setPage] = useState(1)
  const { data, refetch, isFetching } = useMyTasksQuery({ page })

  const loaded = data?.data.length ?? 0
  const hasMore = data ? page < data.meta.totalPages : false

  /**
   * Task status split, computed from the same rows the list renders — so the
   * chart cannot drift from what is shown beneath it.
   */
  const slices = useMemo<TaskSlice[]>(() => {
    const tasks = data?.data ?? []
    const count = (status: TaskStatus) => tasks.filter((t) => t.status === status).length
    return [
      { label: 'Completed', value: count('COMPLETED'), colour: theme.colors.accent },
      { label: 'In progress', value: count('IN_PROGRESS'), colour: theme.colors.primary },
      { label: 'To do', value: count('TODO'), colour: theme.colors.border },
      { label: 'Blocked', value: count('BLOCKED'), colour: theme.colors.danger },
    ]
  }, [data])

  const totalHours = (data?.data ?? []).reduce((sum, t) => sum + t.totalMinutes, 0)

  return (
    <>
      <ScrollView
        style={styles.flex}
        // The header applies the safe-area inset itself, so iOS must not add
        // its own on top: "automatic" pushed the gradient down the screen and
        // left the pale background showing above it.
        contentInsetAdjustmentBehavior="never"
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + theme.spacing(8) }]}
        refreshControl={
          <RefreshControl
            refreshing={isFetching}
            // Going back to page 1 replaces the accumulated list rather than
            // adding to it, which is what someone pulling to refresh means.
            onRefresh={() => { if (page === 1) void refetch(); else setPage(1) }}
          />
        }
      >
        <ScreenHeader subtitle="YOUR WORK" title="Tasks" />

        <View style={styles.body}>
        {data?.data.length ? (
          <Card>
            <Label>This is where your effort went</Label>
            <View style={styles.chart}>
              <TaskDonut data={slices} total={data.data.length} />
            </View>
            {/* Says what it actually counted. The figure covers the rows that
                have been loaded, and claiming "all tasks" while twenty more sit
                unloaded is how nobody noticed the list was truncated. */}
            <Body muted>
              {hoursLabel(totalHours)} across{' '}
              {hasMore ? `${loaded} of ${data.meta.total} tasks` : 'all tasks'}.
            </Body>
          </Card>
        ) : null}

        <Button title="New task" onPress={() => setCreating(true)} />

        {/* An empty screen should say what to do next, not only that there is
            nothing here — this is the first thing a new employee sees. */}
        {data?.data.length === 0 ? (
          <Card style={styles.empty}>
            <View style={styles.emptyIcon}>
              <ListTodo size={26} color={theme.colors.primary} />
            </View>
            <Text style={styles.emptyTitle}>No tasks yet</Text>
            <Text style={styles.emptyBody}>
              Tasks are how your work is recorded — including anything assigned to you
              verbally. Add one as you start it, and the hours add up here.
            </Text>
          </Card>
        ) : null}

        {data?.data.map((task) => (
          <Pressable key={task.id} onPress={() => onOpenTask(task)}>
            <Card>
              <View style={styles.header}>
                <Text style={styles.title}>{task.title}</Text>
                <Badge label={STATUS_LABEL[task.status]} tone={STATUS_TONE[task.status]} />
              </View>
              {task.dueDate ? <Body muted>Due {formatDate(task.dueDate)}</Body> : null}
              <Body muted>{hoursLabel(task.totalMinutes)}</Body>
              {task.subtasks.length ? (
                <Body muted>
                  {task.subtasks.filter((s) => s.status === 'COMPLETED').length} of{' '}
                  {task.subtasks.length} subtasks done
                </Body>
              ) : null}
              {/* A locked task is one the nightly job closed; the detail screen
                  explains why nothing can be edited. */}
              {task.isLocked ? <Badge label="locked" tone="muted" /> : null}
              {task.reviews.length ? (
                <Badge label={`${task.reviews.length} review(s)`} tone="success" />
              ) : null}
            </Card>
          </Pressable>
        ))}

        {data && hasMore ? (
          <Button
            title={`Load more (${data.meta.total - loaded} left)`}
            variant="outline"
            loading={isFetching}
            onPress={() => setPage((current) => current + 1)}
          />
        ) : null}
        </View>
      </ScrollView>

      {/* Back to page 1 on close: a new task is the newest row, so it is on
          page 1, and the list would otherwise refetch whichever page was last
          asked for and never show it. */}
      <NewTaskSheet visible={creating} onClose={() => { setCreating(false); setPage(1) }} />
    </>
  )
}

const styles = StyleSheet.create({
  hoursHint: { ...theme.text.caption, color: theme.colors.muted, marginTop: 4 },
  flex: { flex: 1, backgroundColor: theme.colors.background },
  content: { flexGrow: 1 },
  body: { paddingHorizontal: theme.spacing(5), gap: theme.spacing(3), marginTop: theme.spacing(4) },
  empty: { alignItems: 'center', paddingVertical: theme.spacing(8), gap: theme.spacing(2) },
  emptyIcon: {
    width: 56, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center',
    backgroundColor: theme.colors.primaryLight, marginBottom: theme.spacing(2),
  },
  emptyTitle: { ...theme.text.heading, color: theme.colors.foreground },
  emptyBody: { ...theme.text.body, color: theme.colors.muted, textAlign: 'center', lineHeight: 21 },
  sheet: {
    paddingHorizontal: theme.spacing(5),
    paddingBottom: theme.spacing(8),
    gap: theme.spacing(3),
    backgroundColor: theme.colors.background,
    flexGrow: 1,
  },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 },
  title: { ...theme.text.heading, color: theme.colors.foreground, flexShrink: 1 },
  multiline: { height: 96, textAlignVertical: 'top' },
  chart: { marginTop: theme.spacing(3) },
  row: { flexDirection: 'row', alignItems: 'flex-end', gap: theme.spacing(3) },
  grow: { flex: 1 },
  subtaskRow: {
    flexDirection: 'row', justifyContent: 'space-between',
    alignItems: 'center', paddingVertical: 6, gap: 12,
  },
  removeLink: { color: theme.colors.danger, fontWeight: '600' },
})
