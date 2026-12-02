import { useState, type ReactNode } from 'react'
import {
  ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View,
  type TextInputProps, type ViewStyle,
} from 'react-native'
import { ArrowLeft, Eye, EyeOff } from 'lucide-react-native'
import { theme } from '@/lib/theme'

export const Screen = ({ children, style }: { children: ReactNode; style?: ViewStyle }) => (
  <View style={[styles.screen, style]}>{children}</View>
)

export const Card = ({ children, style }: { children: ReactNode; style?: ViewStyle }) => (
  <View style={[styles.card, style]}>{children}</View>
)

export const Heading = ({ children }: { children: ReactNode }) => (
  <Text style={styles.heading}>{children}</Text>
)

export const Body = ({ children, muted }: { children: ReactNode; muted?: boolean }) => (
  <Text style={[styles.body, muted && { color: theme.colors.muted }]}>{children}</Text>
)

export const Label = ({ children }: { children: ReactNode }) => (
  <Text style={styles.label}>{children}</Text>
)

export const Field = (props: TextInputProps) => (
  <TextInput
    {...props}
    style={[styles.input, props.style]}
    placeholderTextColor={theme.colors.muted}
  />
)

/**
 * A password field with a reveal toggle.
 *
 * Passwords are set by an administrator and there is no self-service reset
 * (PRD §13), so an employee who mistypes one has no cheap way to recover — the
 * toggle is what lets them check before submitting rather than guessing at a
 * row of dots.
 *
 * Starts hidden, and the toggle carries an accessibility label because the icon
 * alone says nothing to a screen reader.
 */
export const PasswordField = (props: TextInputProps) => {
  const [visible, setVisible] = useState(false)
  const Icon = visible ? EyeOff : Eye

  return (
    <View style={styles.passwordWrap}>
      <TextInput
        {...props}
        // The eye sits inside the field, so the text must stop before it.
        style={[styles.input, styles.passwordInput, props.style]}
        placeholderTextColor={theme.colors.muted}
        secureTextEntry={!visible}
      />
      <Pressable
        onPress={() => setVisible((shown) => !shown)}
        // A bare icon is a small target; this pads the touch area out to a
        // comfortable size without moving the icon itself.
        hitSlop={12}
        style={styles.passwordToggle}
        accessibilityRole="button"
        accessibilityLabel={visible ? 'Hide password' : 'Show password'}
      >
        <Icon size={20} color={theme.colors.muted} />
      </Pressable>
    </View>
  )
}

/**
 * The back control on any screen pushed over another.
 *
 * An arrow rather than "‹ Back to tasks": the label repeated the title of the
 * screen it returned to, which cost a line of vertical space on every detail
 * screen to say something the arrow already says.
 *
 * `accessibilityLabel` still names the destination, so dropping the visible
 * text does not drop the information for anyone using a screen reader.
 */
export const BackButton = ({ onPress, to }: { onPress: () => void; to: string }) => (
  <Pressable
    onPress={onPress}
    // Icon-only controls fail the 44pt minimum target on their own.
    hitSlop={12}
    style={styles.backButton}
    accessibilityRole="button"
    accessibilityLabel={`Back to ${to}`}
  >
    <ArrowLeft size={24} color={theme.colors.primary} />
  </Pressable>
)

export const Button = ({
  title, onPress, disabled, loading, variant = 'primary',
}: {
  title: string
  onPress: () => void
  disabled?: boolean
  loading?: boolean
  variant?: 'primary' | 'outline' | 'danger'
}) => (
  <Pressable
    onPress={onPress}
    disabled={disabled || loading}
    style={({ pressed }) => [
      styles.button,
      variant === 'outline' && styles.buttonOutline,
      variant === 'danger' && styles.buttonDanger,
      (disabled || loading) && styles.buttonDisabled,
      pressed && styles.buttonPressed,
    ]}
  >
    {loading ? (
      <ActivityIndicator color={variant === 'outline' ? theme.colors.primary : '#fff'} />
    ) : (
      <Text style={[styles.buttonText, variant === 'outline' && { color: theme.colors.primary }]}>
        {title}
      </Text>
    )}
  </Pressable>
)

/** Shows the server's message — it is written for users, unlike a status code. */
export const ErrorText = ({ message }: { message?: string | null }) =>
  message ? <Text style={styles.error}>{message}</Text> : null

export const Badge = ({
  label, tone = 'muted',
}: { label: string; tone?: 'muted' | 'success' | 'warning' | 'danger' }) => {
  const tones = {
    muted: { bg: '#f1f5f9', fg: theme.colors.muted },
    success: { bg: theme.colors.successBg, fg: theme.colors.success },
    warning: { bg: theme.colors.warningBg, fg: theme.colors.warning },
    danger: { bg: theme.colors.dangerBg, fg: theme.colors.danger },
  }[tone]
  return (
    <View style={[styles.badge, { backgroundColor: tones.bg }]}>
      <Text style={[styles.badgeText, { color: tones.fg }]}>{label}</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.colors.background, padding: theme.spacing(5) },
  card: {
    backgroundColor: theme.colors.card,
    borderRadius: theme.radius.lg,
    padding: theme.spacing(4),
    borderWidth: 1,
    borderColor: theme.colors.border,
  },
  heading: { ...theme.text.title, color: theme.colors.foreground },
  body: { ...theme.text.body, color: theme.colors.foreground },
  label: { ...theme.text.label, color: theme.colors.muted, marginBottom: 6 },
  // Nudged left so the arrow's own padding lines its stem up with the text
  // below it rather than sitting visibly indented.
  backButton: { alignSelf: 'flex-start', marginLeft: -4 },
  passwordWrap: { position: 'relative', justifyContent: 'center' },
  // Room for the icon, so a long password does not run underneath it.
  passwordInput: { paddingRight: 48 },
  passwordToggle: { position: 'absolute', right: 14 },
  input: {
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: theme.radius.md,
    paddingHorizontal: 14,
    paddingVertical: 12,
    // Deliberately 16 and not a scale step: iOS zooms the page when a focused
    // input is smaller, which yanks the layout around mid-typing.
    fontSize: 16,
    color: theme.colors.foreground,
    backgroundColor: theme.colors.card,
  },
  button: {
    backgroundColor: theme.colors.primary,
    borderRadius: theme.radius.md,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 50,
  },
  buttonOutline: { backgroundColor: 'transparent', borderWidth: 1, borderColor: theme.colors.border },
  buttonDanger: { backgroundColor: theme.colors.danger },
  buttonDisabled: { opacity: 0.5 },
  buttonPressed: { opacity: 0.85 },
  buttonText: { color: theme.colors.primaryForeground, ...theme.text.heading },
  error: { color: theme.colors.danger, ...theme.text.body, marginTop: 8 },
  badge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, alignSelf: 'flex-start' },
  badgeText: { ...theme.text.caption, fontWeight: '600' },
})
