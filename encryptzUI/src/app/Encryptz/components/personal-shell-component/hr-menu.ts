import { PersonalMenuItem } from './personal-shell-component';

/** A line of the side menu of HR & Payroll; the first of a group carries the group's name. */
export interface HrMenuItem extends PersonalMenuItem {
  section?: string;
}

/**
 * The side menu of HR & Payroll. Recruitment has the pages of Job Consultancy (its jobs show on
 * Job Portal as "Direct employer"). The other entries have no page yet: no route, shown greyed.
 */
export const HR_MENU: HrMenuItem[] = [
  { section: 'Recruitment', label: 'Recruitment dashboard', icon: 'dashboard', route: '/hr/dashboard' },
  { label: 'Job postings', icon: 'work_outline', route: '/hr/postings' },
  { label: 'Candidates', icon: 'groups', route: '/hr/candidates' },
  { label: 'Messages', icon: 'chat_bubble_outline', route: '/hr/messages' },
  { section: 'HR', label: 'Employees', icon: 'badge' },
  { label: 'Departments', icon: 'account_tree' },
  { label: 'Attendance', icon: 'event_available' },
  { label: 'Leave', icon: 'beach_access' },
  { section: 'Payroll', label: 'Payroll run', icon: 'payments' },
  { label: 'Payslips', icon: 'receipt_long' },
  { section: 'More', label: 'HR Reports', icon: 'bar_chart' },
  { label: 'HR Settings', icon: 'settings' },
];
