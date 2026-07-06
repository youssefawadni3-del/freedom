import AdminActivityNodes from '../screens/admin/AdminActivityNodes';
import AdminSchedule from '../screens/admin/AdminSchedule';
import StudentHome from '../screens/student/StudentHome';
import type { DynamicTabParamList, TabConfigItem, UserRole } from './types';

function createTab<RouteName extends keyof DynamicTabParamList>(
  name: RouteName,
  label: string,
  iconName: string,
  component: TabConfigItem<RouteName>['component'],
): TabConfigItem<RouteName> {
  return { name, label, iconName: iconName as TabConfigItem['iconName'], component };
}

export const tabsConfig = {
  admin: [
    createTab('AdminActivityNodes', 'Sujets', 'books', AdminActivityNodes),
    createTab('AdminSchedule', 'Meetings', 'schedule', AdminSchedule),
  ],
  student: [
    createTab('StudentHome', 'Home', 'star', StudentHome),
  ],
} satisfies Record<UserRole, TabConfigItem[]>;
