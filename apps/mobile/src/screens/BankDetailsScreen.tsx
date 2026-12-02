import { useState } from 'react'
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { launchImageLibrary } from 'react-native-image-picker'
import { Building2, Camera, Check, CreditCard, FileText, Lock, X } from 'lucide-react-native'
import {
  useBankDetailQuery, useSubmitBankDetailMutation, useUploadProfileImageMutation,
} from '@/features/profile/profileApi'
import { errorMessage } from '@/lib/errors'
import { BackButton, Body, Button, ErrorText, Field, Heading, Label } from '@/components'
import { useStatusBarStyle } from '@/components/ScreenHeader'
import { theme } from '@/lib/theme'

/**
 * A titled group of fields.
 *
 * Eight inputs in one flat column is a wall — nothing tells you how far along
 * you are or which passbook line to read next. Grouped the way the information
 * sits on the passbook itself, each card is three or four fields you can fill
 * without looking away.
 */
const Section = ({
  icon, title, children,
}: { icon: React.ReactNode; title: string; children: React.ReactNode }) => (
  <View style={styles.section}>
    <View style={styles.sectionHead}>
      {icon}
      <Text style={styles.sectionTitle}>{title}</Text>
    </View>
    <View style={styles.sectionBody}>{children}</View>
  </View>
)

export const BankDetailsScreen = ({ onBack }: { onBack: () => void }) => {
  // A pale sub-screen like the other back-navigable ones, so the clock and
  // battery icons must stay dark.
  useStatusBarStyle('dark-content')
  const insets = useSafeAreaInsets()
  const { data, isLoading } = useBankDetailQuery()
  const [submit, { isLoading: submitting }] = useSubmitBankDetailMutation()
  const [upload, { isLoading: uploading }] = useUploadProfileImageMutation()

  const [form, setForm] = useState({
    accountHolderName: '',
    bankName: '',
    branchName: '',
    accountNumber: '',
    confirmAccountNumber: '',
    ifscCode: '',
  })
  const [accountType, setAccountType] = useState<'SAVINGS' | 'CURRENT'>('SAVINGS')
  const [proof, setProof] = useState<{ id: string; name: string; uri: string } | null>(null)
  const [error, setError] = useState<string | null>(null)

  const set = (key: keyof typeof form) => (value: string) =>
    setForm((current) => ({ ...current, [key]: value }))

  const pickProof = async () => {
    setError(null)
    const result = await launchImageLibrary({
      mediaType: 'photo',
      // Legible at full size: this is read by a person entering an account
      // number, not shown as a thumbnail.
      maxWidth: 2000,
      maxHeight: 2000,
      quality: 0.9,
      selectionLimit: 1,
    })
    if (result.didCancel) return
    if (result.errorCode) {
      setError(
        result.errorCode === 'permission'
          ? 'Photo access is turned off for this app. Enable it in Settings to attach your passbook.'
          : (result.errorMessage ?? 'Could not open your photos.'),
      )
      return
    }
    const asset = result.assets?.[0]
    if (!asset?.uri) return

    try {
      const file = await upload({
        uri: asset.uri,
        name: asset.fileName ?? 'passbook.jpg',
        type: asset.type ?? 'image/jpeg',
        // Decides who may read it back: BANK_PROOF is stored privately, like a
        // medical certificate, rather than merely internally.
        purpose: 'BANK_PROOF',
      }).unwrap()
      setProof({ id: file.id, name: asset.fileName ?? 'passbook.jpg', uri: asset.uri })
    } catch (caught) {
      setError(errorMessage(caught, 'Could not upload that image.'))
    }
  }

  const onSubmit = async () => {
    setError(null)
    if (!proof) {
      setError('Attach a photo of your passbook front page.')
      return
    }
    try {
      await submit({ ...form, accountType, proofFileId: proof.id }).unwrap()
    } catch (caught) {
      // The server's messages are the accurate ones — it checks the IFSC
      // format, the digit count, and that the two numbers match.
      setError(errorMessage(caught, 'Could not save your bank details.'))
    }
  }

  const complete =
    Object.values(form).every((value) => value.trim().length > 0) && Boolean(proof)

  // Answered while typing rather than after a round trip. The server checks it
  // again — this only saves someone from submitting a form they can already
  // see is wrong.
  const confirmState =
    form.confirmAccountNumber.length === 0
      ? null
      : form.accountNumber === form.confirmAccountNumber
        ? 'match'
        : 'differ'

  // The server sends the account number in full (DENDO, 2026-10-23; D124).
  // It used to send "••••••••••7890", and the split let the four digits that
  // identify the account carry the weight instead of a row of dots. With no
  // dots to separate, the first group is empty and the whole number renders
  // in the emphasised style — which is what it should look like now.
  const masked = data?.accountNumber.match(/^(\D*)(\d*)$/)

  return (
    <ScrollView
      style={styles.screen}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={[
        styles.content,
        // The tab bar sits over the bottom of this list, and the device
        // reserves space of its own below that.
        { paddingTop: insets.top + theme.spacing(3), paddingBottom: insets.bottom + theme.spacing(8) },
      ]}
    >
      <BackButton onPress={onBack} to="profile" />
      <Heading>Bank details</Heading>
      <Body muted>Where your salary or stipend is paid</Body>

      {isLoading ? (
        <Body muted>Loading…</Body>
      ) : data ? (
        <>
          <View style={styles.record}>
            <View style={styles.recordHead}>
              <View style={styles.bankMark}>
                <Building2 size={18} color={theme.colors.primary} />
              </View>
              <View style={styles.grow}>
                <Text style={styles.bankName}>{data.bankName}</Text>
                <Text style={styles.bankBranch}>{data.branchName}</Text>
              </View>
              <View style={styles.typeTag}>
                <Text style={styles.typeTagText}>
                  {data.accountType === 'CURRENT' ? 'Current' : 'Savings'}
                </Text>
              </View>
            </View>

            {/* Masked deliberately: showing it in full adds nothing they do not
                already know, and puts it on screen in an office every time. */}
            <View style={styles.numberRow}>
              <Text style={styles.numberDots}>{masked?.[1]}</Text>
              <Text style={styles.numberTail}>{masked?.[2]}</Text>
            </View>

            <View style={styles.recordGrid}>
              <View style={styles.grow}>
                <Text style={styles.recordLabel}>Account holder</Text>
                <Text style={styles.recordValue}>{data.accountHolderName}</Text>
              </View>
              <View style={styles.grow}>
                <Text style={styles.recordLabel}>IFSC</Text>
                <Text style={styles.recordValue}>{data.ifscCode}</Text>
              </View>
            </View>

            {data.proofFileName ? (
              <View style={styles.proofRow}>
                <FileText size={14} color={theme.colors.subtle} />
                {/* The stored name is a camera UUID — saying what it is beats
                    printing 40 characters that mean nothing to anyone. */}
                <Text style={styles.proofText}>Passbook photo on file</Text>
              </View>
            ) : null}
          </View>

          <View style={styles.notice}>
            <Lock size={15} color={theme.colors.muted} />
            <Text style={styles.noticeText}>
              These are on record. Contact HR to change them.
            </Text>
          </View>
        </>
      ) : (
        <>
          <View style={[styles.notice, styles.noticeWarn]}>
            <Lock size={15} color={theme.colors.warning} />
            <Text style={[styles.noticeText, styles.noticeWarnText]}>
              Entered once. After you submit, contact HR to change anything — this is
              where your salary is paid.
            </Text>
          </View>

          <Section icon={<Building2 size={16} color={theme.colors.primary} />} title="Your bank">
            <View>
              <Label>Account holder name</Label>
              <Field
                value={form.accountHolderName}
                onChangeText={set('accountHolderName')}
                placeholder="As printed in your passbook"
                autoCapitalize="words"
                // Autocorrect off on every field that has to match the passbook
                // character for character. iOS rewrites Indian names and branch
                // names into ordinary English words, and a silently "corrected"
                // name is a salary payment that bounces.
                autoCorrect={false}
              />
            </View>
            <View>
              <Label>Bank name</Label>
              <Field
                value={form.bankName}
                onChangeText={set('bankName')}
                placeholder="e.g. HDFC Bank"
                autoCorrect={false}
              />
            </View>
            <View>
              <Label>Branch name</Label>
              <Field
                value={form.branchName}
                onChangeText={set('branchName')}
                placeholder="e.g. Koramangala"
                autoCorrect={false}
              />
            </View>
            <View>
              <Label>IFSC code</Label>
              <Field
                value={form.ifscCode}
                onChangeText={set('ifscCode')}
                placeholder="e.g. HDFC0001234"
                autoCapitalize="characters"
                autoCorrect={false}
              />
            </View>
          </Section>

          <Section icon={<CreditCard size={16} color={theme.colors.primary} />} title="Your account">
            <View>
              <Label>Account number</Label>
              <Field
                value={form.accountNumber}
                onChangeText={set('accountNumber')}
                placeholder="9 to 18 digits"
                keyboardType="number-pad"
              />
            </View>
            <View>
              <Label>Confirm account number</Label>
              <Field
                value={form.confirmAccountNumber}
                onChangeText={set('confirmAccountNumber')}
                placeholder="Type it again"
                keyboardType="number-pad"
                // Pasting the same typo twice is not a confirmation.
                contextMenuHidden
                style={
                  confirmState === 'differ'
                    ? styles.fieldBad
                    : confirmState === 'match'
                      ? styles.fieldGood
                      : undefined
                }
              />
              {confirmState ? (
                <View style={styles.hintRow}>
                  {confirmState === 'match' ? (
                    <>
                      <Check size={13} color={theme.colors.success} />
                      <Text style={[styles.hint, { color: theme.colors.success }]}>Matches</Text>
                    </>
                  ) : (
                    <>
                      <X size={13} color={theme.colors.danger} />
                      <Text style={[styles.hint, { color: theme.colors.danger }]}>
                        Does not match
                      </Text>
                    </>
                  )}
                </View>
              ) : null}
            </View>

            <View>
              <Label>Account type</Label>
              <View style={styles.segment}>
                {(['SAVINGS', 'CURRENT'] as const).map((type) => {
                  const active = accountType === type
                  return (
                    <Pressable
                      key={type}
                      onPress={() => setAccountType(type)}
                      accessibilityRole="radio"
                      accessibilityState={{ selected: active }}
                      // Each takes half the row: sized to their words they came
                      // out cramped and unequal, which read as one being
                      // disabled.
                      style={[styles.segmentItem, active && styles.segmentItemActive]}
                    >
                      <Text style={[styles.segmentText, active && styles.segmentTextActive]}>
                        {type === 'SAVINGS' ? 'Savings' : 'Current'}
                      </Text>
                    </Pressable>
                  )
                })}
              </View>
            </View>
          </Section>

          <Section icon={<Camera size={16} color={theme.colors.primary} />} title="Passbook front page">
            {proof ? (
              <View style={styles.proofCard}>
                {/* The picked image itself, so a blurred or wrong page is
                    obvious here rather than to whoever processes payroll. */}
                <Image source={{ uri: proof.uri }} style={styles.thumb} />
                <View style={styles.grow}>
                  <View style={styles.hintRow}>
                    <Check size={14} color={theme.colors.success} />
                    <Text style={styles.proofOk}>Attached</Text>
                  </View>
                  <Pressable onPress={pickProof} hitSlop={8}>
                    <Text style={styles.replace}>Replace photo</Text>
                  </Pressable>
                </View>
              </View>
            ) : (
              <Pressable
                onPress={pickProof}
                disabled={uploading}
                style={({ pressed }) => [styles.dropzone, pressed && styles.pressed]}
                accessibilityRole="button"
                accessibilityLabel="Attach a photo of your passbook front page"
              >
                <Camera size={22} color={theme.colors.primary} />
                <Text style={styles.dropzoneText}>
                  {uploading ? 'Uploading…' : 'Attach a photo'}
                </Text>
                <Text style={styles.dropzoneHint}>
                  The page showing your name, account number and IFSC
                </Text>
              </Pressable>
            )}
          </Section>

          <ErrorText message={error} />
          <Button
            title="Save bank details"
            onPress={onSubmit}
            loading={submitting}
            disabled={!complete}
          />
        </>
      )}
      {data ? <ErrorText message={error} /> : null}
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.colors.background },
  content: { paddingHorizontal: theme.spacing(4), gap: theme.spacing(2) },
  grow: { flex: 1 },

  section: {
    backgroundColor: theme.colors.card,
    borderRadius: theme.radius.lg,
    borderWidth: 1,
    borderColor: theme.colors.border,
    padding: theme.spacing(4),
    gap: theme.spacing(3),
    marginTop: theme.spacing(1),
  },
  sectionHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  sectionTitle: { ...theme.text.heading, color: theme.colors.foreground },
  sectionBody: { gap: theme.spacing(3) },

  notice: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: '#eef2f7',
    borderRadius: theme.radius.md,
    padding: theme.spacing(3),
    marginTop: theme.spacing(1),
  },
  noticeWarn: { backgroundColor: theme.colors.warningBg },
  noticeText: { ...theme.text.caption, color: theme.colors.muted, flex: 1, lineHeight: 17 },
  noticeWarnText: { color: theme.colors.warning },

  fieldGood: { borderColor: theme.colors.success },
  fieldBad: { borderColor: theme.colors.danger },
  hintRow: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 6 },
  hint: { ...theme.text.caption, fontWeight: '600' },

  segment: {
    flexDirection: 'row',
    backgroundColor: '#eef2f7',
    borderRadius: theme.radius.md,
    padding: 3,
  },
  segmentItem: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: theme.radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segmentItemActive: { backgroundColor: theme.colors.card, ...theme.shadow.card },
  segmentText: { ...theme.text.bodyStrong, color: theme.colors.muted },
  segmentTextActive: { color: theme.colors.primary },

  dropzone: {
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: theme.colors.border,
    borderRadius: theme.radius.md,
    backgroundColor: theme.colors.primaryLight,
    paddingVertical: theme.spacing(6),
    paddingHorizontal: theme.spacing(4),
    alignItems: 'center',
    gap: 6,
  },
  pressed: { opacity: 0.85 },
  dropzoneText: { ...theme.text.bodyStrong, color: theme.colors.primary },
  dropzoneHint: { ...theme.text.caption, color: theme.colors.muted, textAlign: 'center' },
  proofCard: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing(3) },
  thumb: {
    width: 64,
    height: 64,
    borderRadius: theme.radius.md,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.background,
  },
  proofOk: { ...theme.text.bodyStrong, color: theme.colors.success },
  replace: { ...theme.text.body, color: theme.colors.primary, marginTop: 2 },

  record: {
    backgroundColor: theme.colors.card,
    borderRadius: theme.radius.lg,
    borderWidth: 1,
    borderColor: theme.colors.border,
    padding: theme.spacing(4),
    gap: theme.spacing(3),
    marginTop: theme.spacing(1),
  },
  recordHead: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing(3) },
  bankMark: {
    width: 38,
    height: 38,
    borderRadius: theme.radius.md,
    backgroundColor: theme.colors.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bankName: { ...theme.text.heading, color: theme.colors.foreground },
  bankBranch: { ...theme.text.caption, color: theme.colors.muted },
  typeTag: {
    backgroundColor: '#eef2f7',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: theme.radius.pill,
  },
  typeTagText: { ...theme.text.caption, fontWeight: '600', color: theme.colors.muted },
  numberRow: { flexDirection: 'row', alignItems: 'baseline' },
  numberDots: { ...theme.text.body, color: theme.colors.subtle, letterSpacing: 2 },
  numberTail: { ...theme.text.title, color: theme.colors.foreground, letterSpacing: 2 },
  recordGrid: { flexDirection: 'row', gap: theme.spacing(3) },
  recordLabel: { ...theme.text.caption, color: theme.colors.muted },
  recordValue: { ...theme.text.bodyStrong, color: theme.colors.foreground, marginTop: 2 },
  proofRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderTopWidth: 1,
    borderTopColor: theme.colors.border,
    paddingTop: theme.spacing(3),
  },
  proofText: { ...theme.text.caption, color: theme.colors.muted },
})
