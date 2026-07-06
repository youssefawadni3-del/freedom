/**
 * Central navigation type definitions.
 *
 * Two root-level groups:
 *   Entry  — Welcome / Onboarding (pre-auth or first-launch)
 *   Main   — Bottom tabs, gated by `isOnboarded`
 *
 * Main tabs are role-driven — the param list is a union of every
 * possible tab screen so the navigator can render any subset.
 */

import type { NavigatorScreenParams } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type {
  BottomTabScreenProps,
  BottomTabNavigationOptions,
} from '@react-navigation/bottom-tabs';
import type { ComponentType } from 'react';

import type { IconName } from '../components/ui';

// ─── Roles ─────────────────────────────────────────────────────────────────────

export type UserRole = 'admin' | 'student';

// ─── Root Stack ────────────────────────────────────────────────────────────────

export type RootStackParamList = {
  // Entry Flow (conditional)
 Entry: NavigatorScreenParams<EntryStackParamList>;
  
  // Main Flow (conditional)
  Main: NavigatorScreenParams<DynamicTabParamList>;
};


// Entry screes //
export type EntryStackParamList = {
  Welcome: undefined;
  Roles: undefined;
  Onboarding: undefined;
  OnboardUser:undefined;
}
// ─── Dynamic Tab Screens (union of all role tabs) ──────────────────────────────

export type DynamicTabParamList = {
  AdminActivityNodes: undefined;
  AdminSchedule: undefined;
  StudentHome: undefined;
};

// ─── Tab config item type ──────────────────────────────────────────────────────

export type TabConfigItem<
  RouteName extends keyof DynamicTabParamList = keyof DynamicTabParamList,
> = {
  name: RouteName;
  label: string;
  iconName: IconName;
  component: ComponentType<object>;
};

// ─── Screen prop helpers ───────────────────────────────────────────────────────

export type RootStackScreenProps<T extends keyof RootStackParamList> =
  NativeStackScreenProps<RootStackParamList, T>;

export type MainTabScreenProps<T extends keyof DynamicTabParamList> =
  BottomTabScreenProps<DynamicTabParamList, T>;

// ─── Re-export useful navigation option type ───────────────────────────────────

export type { BottomTabNavigationOptions };

// ─── Global declaration for bare useNavigation() ───────────────────────────────

declare global {
  namespace ReactNavigation {
    interface RootParamList extends RootStackParamList {}
  }
}
