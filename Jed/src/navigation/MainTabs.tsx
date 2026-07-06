import {
  createBottomTabNavigator,
  type BottomTabNavigationOptions,
} from '@react-navigation/bottom-tabs';
import { Platform, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { darkTabColor } from '../constants/Colors';
import { Icon } from '../components/ui';
import type { IconName } from '../components/ui';
import { tabsConfig } from './tabsConfig';
import type { DynamicTabParamList, UserRole } from './types';

const Tab = createBottomTabNavigator<DynamicTabParamList>();
const defaultRole: UserRole = 'admin';

// ─── Tab bar icon ──────────────────────────────────────────────────────────────

function TabBarIcon({
  focused,
  iconName,
  size,
}: {
  focused: boolean;
  iconName: IconName;
  size: number;
}) {
  return (
    <Icon
      name={iconName}
      size={size}
      style={focused ? styles.activeTabIcon : styles.tabIcon}
    />
  );
}

// ─── Per-tab option factory ────────────────────────────────────────────────────

function createTabOptions(
  label: string,
  iconName: IconName,
): BottomTabNavigationOptions {
  return {
    tabBarLabel: label,
    tabBarIcon: ({ size, focused }) => (
      <TabBarIcon focused={focused} iconName={iconName} size={size} />
    ),
  };
}

const tabOptions = {
  AdminActivityNodes: createTabOptions('Sujets', 'books' as IconName),
  AdminSchedule: createTabOptions('Meetings', 'schedule' as IconName),
  StudentHome: createTabOptions('Home', 'star' as IconName),
} satisfies Record<keyof DynamicTabParamList, BottomTabNavigationOptions>;

// ─── Navigator ─────────────────────────────────────────────────────────────────

export default function MainTabs() {
  const role = defaultRole;
  const screens = tabsConfig[role];
  const insets = useSafeAreaInsets();
  
  return (
    <Tab.Navigator
      screenOptions={{
        headerShown: false,
        sceneStyle: styles.scene,
        tabBarActiveTintColor: '#ffffff',
        tabBarInactiveTintColor: 'rgba(255, 255, 255, 0.56)',
        tabBarLabelStyle: styles.tabLabel,
        tabBarStyle: {
          ...styles.tabBar,
          height: insets.bottom + 64,
          paddingBottom: insets.bottom + (Platform.OS === 'ios' ? 12 : 8),
        },
      }}>
      {screens.map(tab => (
        <Tab.Screen
          key={tab.name}
          name={tab.name}
          component={tab.component}
          options={tabOptions[tab.name]}
        />
      ))}
    </Tab.Navigator>
  );
}

// ─── Styles ────────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  activeTabIcon: {
    opacity: 1,
  },
  scene: {
    backgroundColor: '#ffffff',
  },
  tabBar: {
    backgroundColor: darkTabColor,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderTopWidth: 0,
    paddingTop: 6,
  },
  tabIcon: {
    opacity: 0.5,
  },
  tabLabel: {
    fontFamily: 'Nunito-Bold',
    fontSize: 12,
  },
});
