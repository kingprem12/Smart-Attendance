import { useState } from 'react'
import {
  KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View,
} from 'react-native'
import { useLoginMutation } from '@/features/auth/authApi'
import type { ApiError } from '@/app/api'
import { Body, Button, ErrorText, Field, Heading, Label, PasswordField } from '@/components'
import { theme } from '@/lib/theme'
import { useStatusBarStyle } from '@/components/ScreenHeader'
import { config, PRODUCTION_API_BASE_URL } from '@/lib/config'

export const LoginScreen = ({ onSignedIn }: { onSignedIn: () => void }) => {
  // Pale background, so the clock and battery icons must stay dark.
  useStatusBarStyle('dark-content')

  const [login, { isLoading }] = useLoginMutation()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)

  const submit = async () => {
    setError(null)
    try {
      await login({ email: email.trim(), password }).unwrap()
      onSignedIn()
    } catch (caught) {
      const apiError = (caught as { data?: ApiError }).data
      // The server distinguishes wrong credentials from a deactivated account
      // without revealing whether the address exists, so its message is shown.
      setError(apiError?.message ?? 'Could not sign in. Check your connection and try again.')
    }
  }

  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
        <View style={styles.header}>
          <Heading>Dendo People</Heading>
          <Body muted>Sign in to your employee account</Body>
        </View>

        <View style={styles.form}>
          <View>
            <Label>Email</Label>
            <Field
              value={email}
              onChangeText={setEmail}
              placeholder="you@dendo.local"
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="email-address"
              textContentType="username"
              returnKeyType="next"
            />
          </View>

          <View>
            <Label>Password</Label>
            {/* PasswordField owns secureTextEntry so the reveal toggle can
                drive it. */}
            <PasswordField
              value={password}
              onChangeText={setPassword}
              placeholder="Your password"
              textContentType="password"
              returnKeyType="go"
              onSubmitEditing={submit}
            />
          </View>

          <ErrorText message={error} />

          <Button
            title="Sign in"
            onPress={submit}
            loading={isLoading}
            disabled={!email || !password}
          />

          {/* Employees cannot change or reset their own credentials (PRD §6.3),
              so there is deliberately no "forgot password" link to lead them
              somewhere that does not exist. */}
          <Text style={styles.note}>
            Your password is set by an administrator. Contact HR if you cannot sign in.
          </Text>

          {/* The server this build talks to, shown only when that is not the
              usual one.
              A sign-in failure looks identical whether the password is wrong,
              the phone has no data, or the app is pointed somewhere
              unreachable — and a tester cannot tell us which. Showing the
              address turns "it says network error" into a fact we can check.
              That is worth it for a LAN or staging build and worth nothing in
              a shipped one, where the address is already the only one it can
              be: it just puts infrastructure on screen for every employee. */}
          {config.apiBaseUrl !== PRODUCTION_API_BASE_URL && (
            <Text style={styles.endpoint} selectable>{config.apiBaseUrl}</Text>
          )}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: theme.colors.background },
  container: { flexGrow: 1, justifyContent: 'center', padding: theme.spacing(6) },
  header: { marginBottom: theme.spacing(8), alignItems: 'center', gap: 6 },
  form: { gap: theme.spacing(4) },
  endpoint: {
    ...theme.text.caption,
    color: theme.colors.subtle,
    textAlign: 'center',
    marginTop: theme.spacing(2),
  },
  note: {
    ...theme.text.caption,
    color: theme.colors.muted,
    textAlign: 'center',
    marginTop: theme.spacing(2),
  },
})
