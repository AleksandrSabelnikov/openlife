import { Pressable, StyleSheet, Text } from 'react-native'

export function Button({
  title,
  label,
  onPress,
  disabled,
  primary = false,
}: {
  title: string
  label?: string
  onPress: () => void
  disabled?: boolean
  primary?: boolean
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label ?? title}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        s.button,
        primary && s.primary,
        { opacity: disabled ? 0.4 : pressed ? 0.65 : 1 },
      ]}
    >
      <Text style={[s.buttonText, primary && { color: 'white' }]}>{title}</Text>
    </Pressable>
  )
}

export const s = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#fff' },
  page: {
    padding: 20,
    gap: 18,
    flexGrow: 1,
    paddingBottom: 48,
    width: '100%',
    maxWidth: 690,
    alignSelf: 'center',
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap' },
  split: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  brand: { fontSize: 18, fontWeight: '700', letterSpacing: -0.8, color: '#161616' },
  title: { fontSize: 34, fontWeight: '600', letterSpacing: -1.6, color: '#161616' },
  heading: { fontSize: 19, fontWeight: '600', letterSpacing: -0.6, color: '#181818', flexShrink: 1 },
  body: { fontSize: 16, lineHeight: 23, color: '#191919' },
  hint: { fontSize: 14, lineHeight: 20, color: '#616161' },
  time: { fontSize: 13, color: '#666', fontVariant: ['tabular-nums'] },
  input: {
    borderWidth: 1,
    borderColor: '#d8d8d8',
    borderRadius: 14,
    padding: 15,
    color: '#151515',
    fontSize: 16,
  },
  button: {
    backgroundColor: '#f1f1f1',
    paddingHorizontal: 17,
    minHeight: 46,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: 24,
  },
  buttonText: { fontSize: 15, fontWeight: '600', color: '#151515' },
  primary: { backgroundColor: '#161616' },
  panel: { borderRadius: 23, padding: 18, gap: 14, backgroundColor: '#f6f6f6' },
  item: { borderTopColor: '#e7e7e7', borderTopWidth: 1, paddingTop: 17, gap: 10 },
  error: { color: '#9c311f', lineHeight: 21, fontSize: 15 },
})
