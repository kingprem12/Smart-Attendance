import { useCallback, useEffect, useState } from 'react'
import { ActivityIndicator, Alert, Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { launchImageLibrary } from 'react-native-image-picker'
import { ChevronRight } from 'lucide-react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useLogoutMutation, useMeQuery } from '@/features/auth/authApi'
import {
  useUpdateProfileMutation, useUploadProfileImageMutation,
} from '@/features/profile/profileApi'
import { Badge, Body, Button, Card, ErrorText, Field, Label } from '@/components'
import { errorMessage } from '@/lib/errors'
import { ScreenHeader } from '@/components/ScreenHeader'
import { theme, formatDate } from '@/lib/theme'

/**
 * The eight ABO/Rh types, matching the server's enum and the database CHECK.
 * A picker rather than a text field on purpose: this is read in an emergency,
 * and "o+ve" typed at 7am is worse than a blank.
 */
const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'] as const

const Row = ({ label, value }: { label: string; value: string | null | undefined }) => (
  <View style={styles.row}>
    <Body muted>{label}</Body>
    <Text style={styles.value}>{value || '—'}</Text>
  </View>
)

export const ProfileScreen = ({
  onSignedOut, onOpenQueries, onOpenBankDetails,
}: { onSignedOut: () => void; onOpenQueries: () => void; onOpenBankDetails: () => void }) => {
  const insets = useSafeAreaInsets()
  const { data: me } = useMeQuery()
  const [logout, { isLoading }] = useLogoutMutation()
  const [uploadImage, { isLoading: uploading }] = useUploadProfileImageMutation()
  const [updateProfile, { isLoading: saving }] = useUpdateProfileMutation()
  const [error, setError] = useState<string | null>(null)

  const busy = uploading || saving

  const pickPhoto = async () => {
    setError(null)
    // The library asks the OS for photo access itself; a cancelled picker is a
    // normal outcome, not a failure to report.
    const result = await launchImageLibrary({
      mediaType: 'photo',
      // Resized before upload: a modern phone photo is several megabytes, and
      // this is displayed at avatar size. The server caps uploads at 15 MB.
      maxWidth: 1024,
      maxHeight: 1024,
      quality: 0.8,
      selectionLimit: 1,
    })
    if (result.didCancel) return
    if (result.errorCode) {
      setError(
        result.errorCode === 'permission'
          ? 'Photo access is turned off for this app. Enable it in Settings to change your picture.'
          : (result.errorMessage ?? 'Could not open your photos.'),
      )
      return
    }

    const asset = result.assets?.[0]
    if (!asset?.uri) return

    try {
      const file = await uploadImage({
        uri: asset.uri,
        name: asset.fileName ?? 'profile.jpg',
        type: asset.type ?? 'image/jpeg',
      }).unwrap()
      // Two steps on purpose: the upload stores the file, and the profile
      // update is what claims it. The server re-checks that the file is an
      // image and belongs to this employee.
      await updateProfile({ profileImageId: file.id }).unwrap()
    } catch (caught) {
      setError(errorMessage(caught, 'Could not update your picture.'))
    }
  }

  const removePhoto = () =>
    Alert.alert('Remove your picture?', 'Your profile will show your initials instead.', [
      { text: 'Keep', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: () => {
          setError(null)
          updateProfile({ profileImageId: null })
            .unwrap()
            .catch((caught) => setError(errorMessage(caught, 'Could not remove your picture.')))
        },
      },
    ])

  const initials = me ? `${me.firstName[0] ?? ''}${me.lastName[0] ?? ''}`.toUpperCase() : ''

  const [savingBloodGroup, setSavingBloodGroup] = useState(false)

  const chooseBloodGroup = (group: string) => {
    setError(null)
    setSavingBloodGroup(true)
    // Tapping the selected group again clears it, so a mistake is correctable
    // without a separate control.
    updateProfile({ bloodGroup: me?.bloodGroup === group ? null : group })
      .unwrap()
      .catch((caught) => setError(errorMessage(caught, 'Could not save your blood group.')))
      .finally(() => setSavingBloodGroup(false))
  }

  const [editingEmergency, setEditingEmergency] = useState(false)
  const [emergencyName, setEmergencyName] = useState('')
  const [emergencyRelation, setEmergencyRelation] = useState('')
  const [emergencyMobile, setEmergencyMobile] = useState('')

  /**
   * Seeded from the server once the profile arrives, and again whenever the
   * form is opened, so a stale draft never overwrites a newer value.
   *
   * Wrapped rather than declared inline so the effect below can depend on it
   * honestly: an exhaustive-deps suppression here would hide a genuine stale
   * closure over `me` the next time this is edited.
   */
  const resetEmergencyFields = useCallback(() => {
    setEmergencyName(me?.emergencyName ?? '')
    setEmergencyRelation(me?.emergencyRelation ?? '')
    setEmergencyMobile(me?.emergencyMobile ?? '')
  }, [me?.emergencyName, me?.emergencyRelation, me?.emergencyMobile])

  useEffect(() => { resetEmergencyFields() }, [resetEmergencyFields, editingEmergency])

  const saveEmergency = async () => {
    setError(null)
    try {
      await updateProfile({
        emergencyName: emergencyName.trim(),
        emergencyRelation: emergencyRelation.trim(),
        emergencyMobile: emergencyMobile.trim(),
      }).unwrap()
      setEditingEmergency(false)
    } catch (caught) {
      setError(errorMessage(caught, 'Could not save your emergency contact.'))
    }
  }

  return (
    <ScrollView
      style={styles.flex}
      // The header applies the safe-area inset itself, so iOS must not add
      // its own on top: "automatic" pushed the gradient down the screen and
      // left the pale background showing above it.
      contentInsetAdjustmentBehavior="never"
      contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + theme.spacing(8) }]}
    >
      {/* The avatar sits in the gradient rather than on grey above it: a
          profile screen should open on the person, not on a form. */}
      <ScreenHeader overlap={theme.spacing(6)}>
        <View style={styles.avatarBlock}>
        <Pressable onPress={pickPhoto} disabled={busy} style={styles.avatarPress}>
          {me?.profileImageUrl ? (
            <Image source={{ uri: me.profileImageUrl }} style={styles.avatar} />
          ) : (
            <View style={[styles.avatar, styles.avatarFallback]}>
              <Text style={styles.initials}>{initials}</Text>
            </View>
          )}
          {busy ? (
            <View style={[styles.avatar, styles.avatarBusy]}>
              <ActivityIndicator color="#fff" />
            </View>
          ) : null}
        </Pressable>

        <Text style={styles.heroName}>
          {me ? `${me.firstName} ${me.lastName}` : 'Profile'}
        </Text>
        {me ? <Text style={styles.heroCode}>{me.employeeCode}</Text> : null}
        </View>
      </ScreenHeader>

      <View style={styles.body}>
        <View style={styles.photoActions}>
          <Text style={styles.link} onPress={busy ? undefined : pickPhoto}>
            {me?.profileImageUrl ? 'Change picture' : 'Add a picture'}
          </Text>
          {me?.profileImageUrl ? (
            <Text style={[styles.link, styles.linkDanger]} onPress={busy ? undefined : removePhoto}>
              Remove
            </Text>
          ) : null}
        </View>

        <ErrorText message={error} />

      <Card>
        <Row label="Department" value={me?.currentDepartment?.name} />
        <Row label="Designation" value={me?.designation} />
        <Row label="Joined" value={me ? formatDate(me.joiningDate) : null} />
        <View style={styles.row}>
          <Body muted>Type</Body>
          {/* "Employee" alone read as the opposite of "Intern", when both are
              employees; the full-time case now says which it is. */}
          <Badge label={me?.type === 'INTERN' ? 'Intern' : 'Fulltime - Employee'} />
        </View>
      </Card>

      <Card>
        <Body>Contact</Body>
        <Row label="Email" value={me?.email} />
        <Row label="Mobile" value={me?.mobileNumber} />
        {/* Email and password are admin-controlled (PRD §6.3, §6.4), so the app
            offers no way to change them and says who can. */}
        <Body muted>
          Your login email and password are managed by HR and cannot be changed here.
        </Body>
      </Card>

      {/* Employee-owned for the same reason as the emergency contact below:
          HR does not collect it at onboarding, and it is read in an emergency
          by someone who is not the employee. */}
      <Card>
        <View style={styles.sectionHeader}>
          <Body>Blood group</Body>
          {savingBloodGroup ? <Body muted>Saving…</Body> : null}
        </View>
        <View style={styles.groupRow}>
          {BLOOD_GROUPS.map((group) => {
            const selected = me?.bloodGroup === group
            return (
              <Pressable
                key={group}
                onPress={() => chooseBloodGroup(group)}
                disabled={savingBloodGroup}
                style={[styles.groupChip, selected && styles.groupChipActive]}
              >
                <Text style={[styles.groupText, selected && styles.groupTextActive]}>{group}</Text>
              </Pressable>
            )
          })}
        </View>
        {me?.bloodGroup ? (
          <Body muted>Tap it again to clear.</Body>
        ) : (
          <Body muted>Nobody has recorded this yet. It shows to HR in an emergency.</Body>
        )}
      </Card>

      {/* Employee-owned (PRD §13): HR does not collect these at onboarding,
          so the employee is the only person who can supply them — and the one
          most likely to keep them current. Admins can read them, not set them. */}
      <Card>
        <View style={styles.sectionHeader}>
          <Body>Emergency contact</Body>
          {!editingEmergency ? (
            <Text style={styles.link} onPress={() => setEditingEmergency(true)}>
              {me?.emergencyName ? 'Edit' : 'Add'}
            </Text>
          ) : null}
        </View>

        {editingEmergency ? (
          <View style={styles.editBlock}>
            <View>
              <Label>Name</Label>
              <Field value={emergencyName} onChangeText={setEmergencyName} placeholder="Who should we call?" />
            </View>
            <View>
              <Label>Relationship</Label>
              <Field value={emergencyRelation} onChangeText={setEmergencyRelation} placeholder="Spouse, parent, friend" />
            </View>
            <View>
              <Label>Mobile</Label>
              <Field
                value={emergencyMobile}
                onChangeText={setEmergencyMobile}
                placeholder="Contact number"
                keyboardType="phone-pad"
              />
            </View>
            <Button title="Save" loading={saving} onPress={saveEmergency} />
            <Button
              title="Cancel"
              variant="outline"
              onPress={() => {
                setEditingEmergency(false)
                setError(null)
                resetEmergencyFields()
              }}
            />
          </View>
        ) : (
          <>
            <Row label="Name" value={me?.emergencyName} />
            <Row label="Relationship" value={me?.emergencyRelation} />
            <Row label="Mobile" value={me?.emergencyMobile} />
            {!me?.emergencyName ? (
              <Body muted>
                Adding one means HR knows who to contact if something happens at work.
              </Body>
            ) : null}
          </>
        )}
      </Card>

      <Pressable onPress={onOpenBankDetails}>
        <Card style={styles.linkRow}>
          <View style={styles.grow}>
            <Body>Bank details</Body>
            <Body muted>Where your salary or stipend is paid</Body>
          </View>
          <ChevronRight size={20} color={theme.colors.subtle} />
        </Card>
      </Pressable>

      <Pressable onPress={onOpenQueries}>
        <Card style={styles.linkRow}>
          <View style={styles.grow}>
            <Body>Queries</Body>
            <Body muted>Raise something with HR or your department admin</Body>
          </View>
          <ChevronRight size={20} color={theme.colors.subtle} />
        </Card>
      </Pressable>

      <Button
        title="Sign out"
        variant="outline"
        loading={isLoading}
        onPress={async () => {
          try {
            await logout().unwrap()
          } finally {
            onSignedOut()
          }
        }}
      />
      </View>
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  groupRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: theme.spacing(2), marginBottom: 6 },
  groupChip: {
    paddingHorizontal: 14, paddingVertical: 8, borderRadius: theme.radius.pill,
    borderWidth: 1, borderColor: theme.colors.border, minWidth: 52, alignItems: 'center',
  },
  groupChipActive: { backgroundColor: theme.colors.primary, borderColor: theme.colors.primary },
  groupText: { ...theme.text.bodyStrong, color: theme.colors.foreground },
  groupTextActive: { color: theme.colors.primaryForeground },
  sectionHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  editBlock: { gap: theme.spacing(3), marginTop: theme.spacing(2) },
  avatarBlock: { alignItems: 'center', gap: 8 },
  avatarPress: { marginBottom: 4 },
  avatar: { width: 96, height: 96, borderRadius: 48 },
  avatarFallback: {
    backgroundColor: theme.colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarBusy: { position: 'absolute', backgroundColor: 'rgba(0,0,0,0.45)', alignItems: 'center', justifyContent: 'center' },
  initials: { color: theme.colors.primaryForeground, ...theme.text.figure },
  photoActions: { justifyContent: 'center', flexDirection: 'row', gap: 16 },
  link: { color: theme.colors.primary, ...theme.text.bodyStrong },
  linkDanger: { color: theme.colors.danger },
  linkRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  grow: { flex: 1 },
  flex: { flex: 1, backgroundColor: theme.colors.background },
  content: { flexGrow: 1 },
  body: { paddingHorizontal: theme.spacing(5), gap: theme.spacing(4), marginTop: theme.spacing(4) },
  heroName: { fontSize: 22, fontWeight: '700', color: '#ffffff', marginTop: theme.spacing(3) },
  heroCode: { ...theme.text.caption, color: 'rgba(255,255,255,0.75)', marginTop: 2 },
  row: {
    flexDirection: 'row', justifyContent: 'space-between',
    alignItems: 'center', paddingVertical: 8, gap: 12,
  },
  value: { ...theme.text.body, color: theme.colors.foreground, flexShrink: 1, textAlign: 'right' },
})
