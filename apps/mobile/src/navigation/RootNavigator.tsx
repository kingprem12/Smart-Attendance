import { useEffect, useState } from 'react'
import { ActivityIndicator, StyleSheet, View } from 'react-native'
import { CalendarClock, CheckSquare, Flag, Home, User } from 'lucide-react-native'
import { NavigationContainer } from '@react-navigation/native'
import { createNativeStackNavigator } from '@react-navigation/native-stack'
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs'
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context'
import { tokenStore } from '@/app/tokens'
import { usePushRegistration } from '@/features/notifications/usePushRegistration'
import { ForegroundNotificationBanner } from '@/features/notifications/ForegroundNotificationBanner'
import { LoginScreen } from '@/screens/LoginScreen'
import { DashboardScreen } from '@/screens/DashboardScreen'
import { AttendanceScreen } from '@/screens/AttendanceScreen'
import { LeaveScreen } from '@/screens/LeaveScreen'
import { ProfileScreen } from '@/screens/ProfileScreen'
import { BankDetailsScreen } from '@/screens/BankDetailsScreen'
import { TasksScreen } from '@/screens/TasksScreen'
import { TaskDetailScreen } from '@/screens/TaskDetailScreen'
import { NotificationsScreen } from '@/screens/NotificationsScreen'
import { QueriesScreen } from '@/screens/QueriesScreen'
import { QueryDetailScreen } from '@/screens/QueryDetailScreen'
import { theme } from '@/lib/theme'

const Stack = createNativeStackNavigator()
const Tab = createBottomTabNavigator()

/**
 * Real icons rather than the text glyphs this shipped with: a character like
 * ◴ renders differently on every OS version and carries no meaning to a
 * screen reader.
 */
const ICONS = {
  Home,
  Attendance: CalendarClock,
  Leave: Flag,
  Tasks: CheckSquare,
  Profile: User,
} as const

// Tasks is the only tab with a second level, so it keeps its own local
// selection rather than pulling a nested navigator in for one screen.
const TasksTab = () => {
  const [openTaskId, setOpenTaskId] = useState<string | null>(null)
  return openTaskId ? (
    <TaskDetailScreen taskId={openTaskId} onBack={() => setOpenTaskId(null)} />
  ) : (
    <TasksScreen onOpenTask={(task) => setOpenTaskId(task.id)} />
  )
}

// Home and Profile each open one deeper screen — notifications and queries.
// Same local-selection pattern as TasksTab, for the same reason.
const HomeTab = () => {
  const [showNotifications, setShowNotifications] = useState(false)
  return showNotifications ? (
    <NotificationsScreen onBack={() => setShowNotifications(false)} />
  ) : (
    <DashboardScreen onOpenNotifications={() => setShowNotifications(true)} />
  )
}

const ProfileTab = ({ onSignedOut }: { onSignedOut: () => void }) => {
  const [view, setView] = useState<
    | { screen: 'profile' }
    | { screen: 'queries' }
    | { screen: 'query'; id: string }
    | { screen: 'bank' }
  >({
    screen: 'profile',
  })
  if (view.screen === 'query') {
    return <QueryDetailScreen queryId={view.id} onBack={() => setView({ screen: 'queries' })} />
  }
  if (view.screen === 'queries') {
    return (
      <QueriesScreen
        onBack={() => setView({ screen: 'profile' })}
        onOpenQuery={(id) => setView({ screen: 'query', id })}
      />
    )
  }
  if (view.screen === 'bank') {
    return <BankDetailsScreen onBack={() => setView({ screen: 'profile' })} />
  }
  return (
    <ProfileScreen
      onSignedOut={onSignedOut}
      onOpenQueries={() => setView({ screen: 'queries' })}
      onOpenBankDetails={() => setView({ screen: 'bank' })}
    />
  )
}

/** Icon, label and padding — everything above whatever the system reserves. */
const TAB_BAR_CONTENT_HEIGHT = 54

const MainTabs = ({ onSignedOut }: { onSignedOut: () => void }) => {
  // The bar was a flat 88pt, which happened to clear an iPhone's 34pt home
  // indicator and did not clear Android's navigation bar — the labels sat
  // underneath the system buttons. Height is now the bar's own content plus
  // whatever the device reserves at the bottom, so it fits a gesture bar, a
  // three-button bar, and a phone with neither.
  const insets = useSafeAreaInsets()
  return (
  <Tab.Navigator
    screenOptions={({ route }) => ({
      headerShown: false,
      tabBarActiveTintColor: theme.colors.primary,
      tabBarInactiveTintColor: theme.colors.muted,
      tabBarStyle: {
        backgroundColor: theme.colors.card,
        borderTopColor: theme.colors.border,
        height: TAB_BAR_CONTENT_HEIGHT + insets.bottom,
        paddingTop: 8,
        paddingBottom: insets.bottom,
      },
      tabBarIcon: ({ color, focused }) => {
        const Icon = ICONS[route.name as keyof typeof ICONS] ?? Home
        // A slightly heavier stroke on the active tab reads as selected even
        // before the colour is noticed.
        return <Icon color={color} size={22} strokeWidth={focused ? 2.4 : 1.8} />
      },
      tabBarLabelStyle: { fontSize: 11, fontWeight: '600' },
    })}
  >
    <Tab.Screen name="Home" component={HomeTab} />
    <Tab.Screen name="Attendance" component={AttendanceScreen} />
    <Tab.Screen name="Leave" component={LeaveScreen} />
    <Tab.Screen name="Tasks" component={TasksTab} />
    <Tab.Screen name="Profile">
      {() => <ProfileTab onSignedOut={onSignedOut} />}
    </Tab.Screen>
  </Tab.Navigator>
  )
}

export const RootNavigator = () => {
  // Undefined while the Keychain is read, so the login screen does not flash
  // for someone who is already signed in.
  const [signedIn, setSignedIn] = useState<boolean | undefined>(undefined)

  useEffect(() => {
    tokenStore.load().then((tokens) => setSignedIn(Boolean(tokens)))
    // A session can also end while the app is open — a refresh token that has
    // expired, or an employee terminated since they last opened it. Without
    // this the app stayed on the tab bar with every query failing, which looks
    // like a broken dashboard rather than a finished session.
    return tokenStore.subscribe(setSignedIn)
  }, [])

  // Asked for once somebody is signed in, not on the login screen — a
  // permission prompt before the employee has seen anything worth being
  // notified about is how people learn to tap Deny.
  usePushRegistration(signedIn === true)

  if (signedIn === undefined) {
    return (
      <View style={styles.splash}>
        <ActivityIndicator size="large" color={theme.colors.primary} />
      </View>
    )
  }

  return (
    <SafeAreaProvider>
      {/* Inside the provider so it can clear the status bar, and outside the
          navigator so a push arriving on any screen is seen. Only while signed
          in: there is nothing to notify a stranger about. */}
      {signedIn ? <ForegroundNotificationBanner /> : null}
      <NavigationContainer>
        <Stack.Navigator screenOptions={{ headerShown: false }}>
          {signedIn ? (
            <Stack.Screen name="Main">
              {() => <MainTabs onSignedOut={() => setSignedIn(false)} />}
            </Stack.Screen>
          ) : (
            <Stack.Screen name="Login">
              {() => <LoginScreen onSignedIn={() => setSignedIn(true)} />}
            </Stack.Screen>
          )}
        </Stack.Navigator>
      </NavigationContainer>
    </SafeAreaProvider>
  )
}

const styles = StyleSheet.create({
  splash: {
    flex: 1, alignItems: 'center', justifyContent: 'center',
    backgroundColor: theme.colors.background,
  },
})
