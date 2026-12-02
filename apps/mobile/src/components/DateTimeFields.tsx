import { useEffect, useRef, useState } from 'react'
import {
  Modal, Pressable, ScrollView, StyleSheet, Text, View,
  type ScrollViewInstance,
} from 'react-native'
import { CalendarDays, ChevronLeft, ChevronRight, Clock } from 'lucide-react-native'
import { Button, Field } from '@/components'
import { theme } from '@/lib/theme'
import {
  HOUR_OPTIONS, MINUTE_OPTIONS, WEEKDAY_INITIALS, cursorFromDate, isSameDay, joinTime,
  monthLabel, monthWeeks, shiftMonth, splitTime, type MonthCursor,
} from '@/lib/calendar'
import {
  DATE_PLACEHOLDER, TIME_PLACEHOLDER, dateToDisplayDate, displayDateToDate,
  formatDateInput, formatTimeInput, to12HourLabel,
} from '@/lib/dates'

/**
 * Date and time inputs that can be typed *or* picked.
 *
 * Typing stays because it is faster for a date the employee already knows, and
 * because it is the path the suites drive. The picker is for the dates people
 * would otherwise count out on a wall calendar.
 *
 * Both are drawn in JavaScript rather than with
 * `@react-native-community/datetimepicker`. That module was tried first and its
 * Fabric component would not link against React Native 0.87's prebuilt core —
 * `Undefined symbols: facebook::react::Props`. Building core from source to get
 * those symbols traded the link error for a modulemap conflict in
 * React-RuntimeHermes. This is the same trap `react-native-linear-gradient` set
 * earlier in this app, and the same answer: draw it ourselves.
 *
 * The consolation is real — a JS picker is coverable by the Jest suites, which
 * a native wheel never was.
 *
 * Both fields hold the same strings as before, DD-MM-YYYY and 24-hour HH:MM,
 * so nothing downstream knows a picker exists.
 */

const PickerTrigger = ({
  onPress, label, children,
}: { onPress: () => void; label: string; children: React.ReactNode }) => (
  <Pressable
    onPress={onPress}
    // An icon on its own does not reach the 44pt minimum target.
    hitSlop={12}
    style={styles.trigger}
    accessibilityRole="button"
    accessibilityLabel={label}
  >
    {children}
  </Pressable>
)

const SheetShell = ({
  visible, onClose, title, children, onConfirm, confirmLabel,
}: {
  visible: boolean
  onClose: () => void
  title: string
  children: React.ReactNode
  onConfirm?: () => void
  confirmLabel?: string
}) => (
  <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
    {/* Tapping the scrim closes, which is what people expect of a sheet. The
        panel stops the tap so a press inside it does not dismiss. */}
    <Pressable style={styles.scrim} onPress={onClose} accessibilityLabel="Close">
      <Pressable style={styles.panel} onPress={() => {}}>
        <Text style={styles.panelTitle}>{title}</Text>
        {children}
        <View style={styles.panelActions}>
          <Button title="Cancel" variant="outline" onPress={onClose} />
          {onConfirm ? <Button title={confirmLabel ?? 'Done'} onPress={onConfirm} /> : null}
        </View>
      </Pressable>
    </Pressable>
  </Modal>
)

// ------------------------------------------------------------------ date ---

export const DateField = ({
  value, onChange, placeholder = DATE_PLACEHOLDER,
}: { value: string; onChange: (next: string) => void; placeholder?: string }) => {
  const [open, setOpen] = useState(false)
  const selected = displayDateToDate(value)
  const [cursor, setCursor] = useState<MonthCursor>(() =>
    cursorFromDate(selected ?? new Date()),
  )

  const openPicker = () => {
    // Reopen on the month the field currently shows, not wherever the cursor
    // was left by the last visit.
    setCursor(cursorFromDate(displayDateToDate(value) ?? new Date()))
    setOpen(true)
  }

  const pick = (day: number) => {
    onChange(dateToDisplayDate(new Date(cursor.year, cursor.month, day)))
    setOpen(false)
  }

  const today = new Date()

  return (
    <View>
      <View style={styles.row}>
        <Field
          value={value}
          onChangeText={(text) => onChange(formatDateInput(text))}
          placeholder={placeholder}
          keyboardType="number-pad"
          autoCapitalize="none"
          style={styles.input}
        />
        <PickerTrigger onPress={openPicker} label="Choose a date from the calendar">
          <CalendarDays size={20} color={theme.colors.primary} />
        </PickerTrigger>
      </View>

      <SheetShell visible={open} onClose={() => setOpen(false)} title="Choose a date">
        <View style={styles.monthBar}>
          <Pressable
            onPress={() => setCursor((c) => shiftMonth(c, -1))}
            hitSlop={12}
            accessibilityRole="button"
            accessibilityLabel="Previous month"
          >
            <ChevronLeft size={22} color={theme.colors.primary} />
          </Pressable>
          <Text style={styles.monthLabel}>{monthLabel(cursor)}</Text>
          <Pressable
            onPress={() => setCursor((c) => shiftMonth(c, 1))}
            hitSlop={12}
            accessibilityRole="button"
            accessibilityLabel="Next month"
          >
            <ChevronRight size={22} color={theme.colors.primary} />
          </Pressable>
        </View>

        <View style={styles.weekRow}>
          {WEEKDAY_INITIALS.map((initial, index) => (
            <Text key={index} style={styles.weekday}>{initial}</Text>
          ))}
        </View>

        {/* Rendered as fixed rows of seven rather than one wrapping list: see
            monthWeeks, where percentage widths cost the calendar its Saturday
            column on a real device. */}
        {monthWeeks(cursor).map((week, weekIndex) => (
          <View key={weekIndex} style={styles.week}>
            {week.map((day, dayIndex) => {
              if (day === null) return <View key={`pad-${dayIndex}`} style={styles.cell} />
              const date = new Date(cursor.year, cursor.month, day)
              const isSelected = selected ? isSameDay(date, selected) : false
              const isToday = isSameDay(date, today)
              return (
                <Pressable
                  key={day}
                  onPress={() => pick(day)}
                  style={styles.cell}
                  accessibilityRole="button"
                  accessibilityLabel={`${day} ${monthLabel(cursor)}`}
                  accessibilityState={{ selected: isSelected }}
                >
                  <View style={[styles.cellInner, isSelected && styles.cellSelected]}>
                    <Text
                      style={[
                        styles.cellText,
                        isSelected && styles.cellTextSelected,
                        // Today is marked only when it is not the selection, so
                        // the two states never fight over the same cell.
                        !isSelected && isToday && styles.cellTextToday,
                      ]}
                    >
                      {day}
                    </Text>
                  </View>
                </Pressable>
              )
            })}
          </View>
        ))}
      </SheetShell>
    </View>
  )
}

// ------------------------------------------------------------------ time ---

/** Fixed, so the scroll offset of a given option can be computed exactly. */
const OPTION_HEIGHT = 44

const OptionColumn = ({
  options, selected, onSelect, label, visible, format = String,
}: {
  options: number[]
  selected: number
  onSelect: (value: number) => void
  label: string
  visible: boolean
  format?: (value: number) => string
}) => {
  const scroller = useRef<ScrollViewInstance>(null)

  /**
   * Bring the current value into view when the sheet opens.
   *
   * Without this the hour column opens at 1 while 9 is selected, several rows
   * below the fold: the employee sees no highlight anywhere and cannot tell
   * what confirming would give them.
   */
  useEffect(() => {
    if (!visible) return
    const index = options.indexOf(selected)
    if (index < 0) return
    // Left one row of context above the selection where there is one.
    const offset = Math.max(0, (index - 1) * OPTION_HEIGHT)
    // The ScrollView has to have been laid out before it can be scrolled.
    const timer = setTimeout(() => scroller.current?.scrollTo({ y: offset, animated: false }), 0)
    return () => clearTimeout(timer)
    // Deliberately only on open: re-running on `selected` would yank the list
    // out from under a finger mid-scroll.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible])

  return (
    <View style={styles.column}>
      <Text style={styles.columnLabel}>{label}</Text>
      <ScrollView
        ref={scroller}
        style={styles.columnScroll}
        showsVerticalScrollIndicator={false}
      >
        {options.map((option) => (
          <Pressable
            key={option}
            onPress={() => onSelect(option)}
            style={[styles.option, option === selected && styles.optionSelected]}
            accessibilityRole="button"
            accessibilityState={{ selected: option === selected }}
          >
            <Text style={[styles.optionText, option === selected && styles.optionTextSelected]}>
              {format(option)}
            </Text>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  )
}

export const TimeField = ({
  value, onChange, placeholder = TIME_PLACEHOLDER,
}: { value: string; onChange: (next: string) => void; placeholder?: string }) => {
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState(() => splitTime(value))

  const openPicker = () => {
    setDraft(splitTime(value))
    setOpen(true)
  }

  const confirm = () => {
    onChange(joinTime(draft.hour12, draft.minute, draft.isPm))
    setOpen(false)
  }

  const label = to12HourLabel(value)

  return (
    <View>
      <View style={styles.row}>
        <Field
          value={value}
          onChangeText={(text) => onChange(formatTimeInput(text))}
          placeholder={placeholder}
          keyboardType="number-pad"
          style={styles.input}
        />
        <PickerTrigger onPress={openPicker} label="Choose a time">
          <Clock size={20} color={theme.colors.primary} />
        </PickerTrigger>
      </View>

      {/* The field holds 24-hour time because that is what the API stores, and
          17:30 is the figure people misread. Echoing 5:30 PM back is the
          confirmation that the time entered is the time meant. */}
      {label ? <Text style={styles.hint}>{label}</Text> : null}

      <SheetShell
        visible={open}
        onClose={() => setOpen(false)}
        title="Choose a time"
        onConfirm={confirm}
      >
        <View style={styles.columns}>
          <OptionColumn
            label="Hour"
            options={HOUR_OPTIONS}
            selected={draft.hour12}
            visible={open}
            onSelect={(hour12) => setDraft((d) => ({ ...d, hour12 }))}
          />
          <OptionColumn
            label="Minute"
            options={MINUTE_OPTIONS}
            selected={draft.minute}
            visible={open}
            onSelect={(minute) => setDraft((d) => ({ ...d, minute }))}
            format={(minute) => String(minute).padStart(2, '0')}
          />
          <View style={styles.column}>
            <Text style={styles.columnLabel}>AM/PM</Text>
            {[false, true].map((isPm) => (
              <Pressable
                key={String(isPm)}
                onPress={() => setDraft((d) => ({ ...d, isPm }))}
                style={[styles.option, draft.isPm === isPm && styles.optionSelected]}
                accessibilityRole="button"
                accessibilityState={{ selected: draft.isPm === isPm }}
              >
                <Text
                  style={[styles.optionText, draft.isPm === isPm && styles.optionTextSelected]}
                >
                  {isPm ? 'PM' : 'AM'}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>

        <Text style={styles.preview}>
          {to12HourLabel(joinTime(draft.hour12, draft.minute, draft.isPm))}
        </Text>
      </SheetShell>
    </View>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  input: { flex: 1 },
  trigger: {
    width: 44, height: 44, alignItems: 'center', justifyContent: 'center',
    borderWidth: 1, borderColor: theme.colors.border,
    borderRadius: theme.radius.md, backgroundColor: theme.colors.card,
  },
  hint: { ...theme.text.caption, color: theme.colors.muted, marginTop: 4 },

  scrim: {
    flex: 1, backgroundColor: 'rgba(15, 23, 42, 0.45)',
    alignItems: 'center', justifyContent: 'center', padding: theme.spacing(5),
  },
  panel: {
    width: '100%', maxWidth: 360, backgroundColor: theme.colors.card,
    borderRadius: theme.radius.lg, padding: theme.spacing(5), gap: theme.spacing(3),
  },
  panelTitle: { ...theme.text.bodyStrong, color: theme.colors.foreground },
  panelActions: {
    flexDirection: 'row', justifyContent: 'flex-end',
    gap: theme.spacing(2), marginTop: theme.spacing(2),
  },

  monthBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  monthLabel: { ...theme.text.bodyStrong, color: theme.colors.foreground },
  weekRow: { flexDirection: 'row' },
  // `flex: 1` in a seven-child row, matching the cells below, so a heading
  // always sits over its own column.
  weekday: { flex: 1, textAlign: 'center', ...theme.text.caption, color: theme.colors.muted },
  week: { flexDirection: 'row' },
  cell: { flex: 1, aspectRatio: 1, alignItems: 'center', justifyContent: 'center' },
  // The selected highlight is drawn on an inner square: a circle on the cell
  // itself would stretch with the column.
  cellInner: {
    width: '86%', aspectRatio: 1, borderRadius: 999,
    alignItems: 'center', justifyContent: 'center',
  },
  cellSelected: { backgroundColor: theme.colors.primary },
  cellText: { ...theme.text.body, color: theme.colors.foreground },
  cellTextSelected: { color: '#fff', fontWeight: '600' },
  cellTextToday: { color: theme.colors.primary, fontWeight: '600' },

  columns: { flexDirection: 'row', gap: theme.spacing(3) },
  column: { flex: 1 },
  columnLabel: {
    ...theme.text.caption, color: theme.colors.muted,
    textAlign: 'center', marginBottom: 4,
  },
  // Tall enough to show several options, short enough to leave the confirm
  // button on screen on a small handset.
  columnScroll: { maxHeight: OPTION_HEIGHT * 4 },
  option: {
    height: OPTION_HEIGHT, justifyContent: 'center',
    borderRadius: theme.radius.md, alignItems: 'center',
  },
  optionSelected: { backgroundColor: theme.colors.primary },
  optionText: { ...theme.text.body, color: theme.colors.foreground },
  optionTextSelected: { color: '#fff', fontWeight: '600' },
  preview: {
    ...theme.text.bodyStrong, color: theme.colors.primary,
    textAlign: 'center', marginTop: theme.spacing(2),
  },
})
