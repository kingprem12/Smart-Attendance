import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useMarkReadMutation, useNotificationsQuery } from '@/features/notifications/notificationApi'
import { BackButton, Body, Button, Card, Heading } from '@/components'
import { theme, formatDate, formatTime } from '@/lib/theme'
import { useStatusBarStyle } from '@/components/ScreenHeader'

export const NotificationsScreen = ({ onBack }: { onBack: () => void }) => {
  // Pale background, so the clock and battery icons must stay dark.
  useStatusBarStyle('dark-content')

  const insets = useSafeAreaInsets()
  const { data, refetch, isFetching } = useNotificationsQuery({ page: 1 })
  const [markRead] = useMarkReadMutation()

  return (
    <ScrollView
      style={styles.flex}
      contentContainerStyle={[
        styles.content,
        { paddingTop: insets.top + theme.spacing(3), paddingBottom: insets.bottom + theme.spacing(6) },
      ]}
      refreshControl={<RefreshControl refreshing={isFetching} onRefresh={() => void refetch()} />}
    >
      <BackButton onPress={onBack} to="home" />
      <Heading>Notifications</Heading>

      {data && data.unreadCount > 0 ? (
        <Button
          title={`Mark all ${data.unreadCount} as read`}
          variant="outline"
          onPress={() => void markRead({ all: true })}
        />
      ) : null}

      {data?.data.length === 0 ? <Card><Body muted>Nothing here yet.</Body></Card> : null}

      {data?.data.map((notification) => (
        <Pressable
          key={notification.id}
          // Reading one is the act of opening it, so a tap is the only gesture
          // needed; already-read items do nothing.
          onPress={() => {
            if (!notification.readAt) void markRead({ ids: [notification.id] })
          }}
        >
          <Card style={notification.readAt ? undefined : styles.unread}>
            <View style={styles.header}>
              <Text style={styles.title}>{notification.title}</Text>
              {notification.readAt ? null : <View style={styles.dot} />}
            </View>
            <Body muted>{notification.body}</Body>
            <Body muted>
              {formatDate(notification.createdAt)} · {formatTime(notification.createdAt)}
            </Body>
          </Card>
        </Pressable>
      ))}
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: theme.colors.background },
  content: { paddingHorizontal: theme.spacing(5), gap: theme.spacing(3) },
  unread: { borderColor: theme.colors.primary },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  title: { ...theme.text.heading, color: theme.colors.foreground, flexShrink: 1 },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: theme.colors.primary },
})
