// PLACEHOLDER — a real icon library/design system isn't wired up yet.
// This exists only to satisfy imports (MainTabs.tsx, navigation/types.ts)
// with something that renders and typechecks; swap for the real icon
// set (react-native-svg, a font icon set, etc.) when that's decided.
import { Text, type StyleProp, type TextStyle } from 'react-native';

export type IconName = 'books' | 'schedule' | 'star';

const PLACEHOLDER_GLYPH: Record<IconName, string> = {
  books: '\u{1F4DA}',
  schedule: '\u{1F4C5}',
  star: '\u{2B50}',
};

export function Icon({
  name,
  size = 24,
  style,
}: {
  name: IconName;
  size?: number;
  style?: StyleProp<TextStyle>;
}) {
  return <Text style={[{ fontSize: size }, style]}>{PLACEHOLDER_GLYPH[name]}</Text>;
}
