import { useCallback, useState, type ReactNode } from 'react'
import { StatusBar, StyleSheet, Text, View } from 'react-native'
import { useFocusEffect } from '@react-navigation/native'
import Svg, { Defs, LinearGradient as SvgGradient, Rect, Stop } from 'react-native-svg'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { theme } from '@/lib/theme'

/**
 * Sets the status bar style while a screen is focused.
 *
 * Deliberately without a cleanup that restores the previous value: React
 * Navigation runs the outgoing screen's blur *after* the incoming screen's
 * focus, so a screen resetting the bar on its way out overwrote the setting of
 * the screen arriving — moving between two gradient tabs left dark icons on
 * blue. Each screen therefore states what it wants, and the last one focused
 * wins, which is the one on display.
 */
export const useStatusBarStyle = (style: 'light-content' | 'dark-content') => {
  useFocusEffect(
    useCallback(() => {
      StatusBar.setBarStyle(style)
    }, [style]),
  )
}

/**
 * The branded header every screen opens on.
 *
 * The gradient runs through the mark's own blues into its lighter shoulder, so
 * the app reads as Dendo rather than as a default React Native screen. Shared
 * rather than repeated per screen: five copies of a gradient drift apart, and
 * the status-bar handling below has to be identical everywhere or it breaks on
 * whichever screen was forgotten.
 *
 * `overlap` is the height the following card should rise into the gradient by.
 * The caller applies the matching negative margin — the header cannot, since it
 * does not own what comes after it.
 */
export const ScreenHeader = ({
  title, subtitle, right, children, overlap = 0,
}: {
  title?: string
  subtitle?: string
  right?: ReactNode
  children?: ReactNode
  overlap?: number
}) => {
  const insets = useSafeAreaInsets()
  // SVG needs a real pixel size: a percentage resolves against a viewport that
  // does not exist yet, which painted only part of the header.
  const [size, setSize] = useState({ width: 0, height: 0 })

  useStatusBarStyle('light-content')

  return (
    <View
      onLayout={(event) => setSize(event.nativeEvent.layout)}
      style={[
        styles.header,
        { paddingTop: insets.top + theme.spacing(4), paddingBottom: theme.spacing(5) + overlap },
      ]}
    >
      {/*
        Drawn with react-native-svg rather than react-native-linear-gradient.
        That library is a legacy Paper component with no codegen config, and
        this app runs the New Architecture: on iOS it was laid out with the
        wrong bounds, so the header painted a small inset block and the white
        text landed outside it, invisible against the pale background. Android
        happened to survive it through the interop layer.
      */}
      {size.width > 0 ? (
      <Svg style={StyleSheet.absoluteFill} width={size.width} height={size.height}>
        <Defs>
          <SvgGradient id="brandHeader" x1="0" y1="0" x2="1" y2="1">
            <Stop offset="0" stopColor={theme.colors.primaryDark} />
            <Stop offset="0.55" stopColor={theme.colors.primary} />
            <Stop offset="1" stopColor="#3f86c4" />
          </SvgGradient>
        </Defs>
        <Rect x={0} y={0} width={size.width} height={size.height} fill="url(#brandHeader)" />
      </Svg>
      ) : null}
      <View style={styles.row}>
        <View style={styles.text}>
          {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
          {title ? <Text style={styles.title} numberOfLines={1}>{title}</Text> : null}
          {children}
        </View>
        {right}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  header: {
    paddingHorizontal: theme.spacing(5),
    // The gradient is drawn over this. Keeping a solid brand colour underneath
    // means white text is never left on a pale background if the gradient
    // fails to paint — which is exactly how this broke on iOS.
    backgroundColor: theme.colors.primary,
    // Clips the gradient to the rounded corners below.
    overflow: 'hidden',
    borderBottomLeftRadius: 28,
    borderBottomRightRadius: 28,
  },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: theme.spacing(3) },
  text: { flex: 1 },
  subtitle: { ...theme.text.label, color: 'rgba(255,255,255,0.75)' },
  title: {
    fontSize: 30, fontWeight: '700', letterSpacing: -0.6, color: '#ffffff', marginTop: 2,
  },
})
