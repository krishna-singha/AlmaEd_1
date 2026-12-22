import type { Role } from '@prisma/client';
import {
  BookOpenIcon,
  CalendarIcon,
  ClockIcon,
  DocumentIcon,
  GraduationCapIcon,
  HomeIcon,
  MailIcon,
  SearchIcon,
  UsersIcon,
  VideoIcon,
  type IconComponent,
} from '@/components/ui/icons';

export interface NavItem {
  href: string;
  label: string;
  icon: IconComponent;
}

export interface NavSection {
  title?: string;
  items: NavItem[];
}

export const NAV_BY_ROLE: Record<Role, NavSection[]> = {
  ADMIN: [
    {
      items: [
        { href: '/admin', label: 'Home', icon: HomeIcon },
        { href: '/admin/search', label: 'Search', icon: SearchIcon },
      ],
    },
    {
      title: 'Schedule',
      items: [
        { href: '/admin/calendar', label: 'Calendar', icon: CalendarIcon },
        { href: '/admin/reschedules', label: 'Reschedules', icon: ClockIcon },
        { href: '/admin/availability', label: 'Availability', icon: ClockIcon },
        { href: '/admin/demos', label: 'Demo leads', icon: DocumentIcon },
      ],
    },
    {
      title: 'People',
      items: [
        { href: '/admin/students', label: 'Students', icon: GraduationCapIcon },
        { href: '/admin/teachers', label: 'Teachers', icon: UsersIcon },
        { href: '/admin/guardians', label: 'Guardians', icon: UsersIcon },
        { href: '/admin/onboarding', label: 'Onboarding', icon: UsersIcon },
        { href: '/admin/agreement', label: 'Agreements', icon: DocumentIcon },
      ],
    },
    {
      title: 'Teaching',
      items: [
        { href: '/admin/batches', label: 'Batches', icon: BookOpenIcon },
        { href: '/admin/courses', label: 'Courses', icon: BookOpenIcon },
        { href: '/admin/recordings', label: 'Recordings', icon: VideoIcon },
        { href: '/admin/ai-classes', label: 'AI Classes', icon: BookOpenIcon },
        { href: '/admin/class-reports', label: 'Class Reports', icon: DocumentIcon },
      ],
    },
    {
      title: 'Insights',
      items: [
        { href: '/admin/analytics', label: 'Analytics', icon: DocumentIcon },
        { href: '/admin/reports', label: 'AI Reports', icon: DocumentIcon },
        { href: '/admin/email', label: 'Email', icon: MailIcon },
        { href: '/admin/queues', label: 'Jobs & Queues', icon: ClockIcon },
        { href: '/admin/activity', label: 'Activity', icon: DocumentIcon },
      ],
    },
    {
      title: 'Account',
      items: [
        { href: '/profile', label: 'Profile', icon: UsersIcon },
        { href: '/settings', label: 'Settings', icon: DocumentIcon },
      ],
    },
  ],
  TEACHER: [
    {
      title: 'Schedule',
      items: [
        { href: '/teacher', label: 'Home', icon: HomeIcon },
        { href: '/teacher/classes', label: 'Attendance & Notes', icon: DocumentIcon },
        { href: '/teacher/calendar', label: 'Calendar', icon: CalendarIcon },
        { href: '/teacher/availability', label: 'Availability', icon: ClockIcon },
        { href: '/teacher/reschedule', label: 'Reschedule', icon: ClockIcon },
      ],
    },
    {
      title: 'Teaching',
      items: [
        { href: '/teacher/quizzes', label: 'Quizzes', icon: BookOpenIcon },
        { href: '/teacher/recordings', label: 'Recordings', icon: VideoIcon },
        { href: '/teacher/recordings/guide', label: 'Upload Guide', icon: DocumentIcon },
      ],
    },
    {
      title: 'Account',
      items: [
        { href: '/profile', label: 'Profile', icon: UsersIcon },
        { href: '/settings', label: 'Settings', icon: DocumentIcon },
      ],
    },
  ],
  STUDENT: [
    {
      title: 'Schedule',
      items: [
        { href: '/student', label: 'Home', icon: HomeIcon },
        { href: '/student/calendar', label: 'Calendar', icon: CalendarIcon },
        { href: '/student/availability', label: 'Availability', icon: ClockIcon },
        { href: '/student/reschedule', label: 'Reschedule', icon: ClockIcon },
      ],
    },
    {
      title: 'Learning',
      items: [
        { href: '/student/history', label: 'Attendance & History', icon: DocumentIcon },
        { href: '/student/courses', label: 'Courses', icon: BookOpenIcon },
        { href: '/student/quizzes', label: 'Quizzes', icon: DocumentIcon },
      ],
    },
    {
      title: 'AI Tutor',
      items: [
        { href: '/student/ai-class', label: 'AI Classroom', icon: BookOpenIcon },
        { href: '/student/ai-general', label: 'AI Study Helper', icon: DocumentIcon },
      ],
    },
    {
      title: 'Family',
      items: [
        { href: '/student/family', label: 'Family', icon: UsersIcon },
      ],
    },
    {
      title: 'Account',
      items: [
        { href: '/profile', label: 'Profile', icon: UsersIcon },
        { href: '/settings', label: 'Settings', icon: DocumentIcon },
      ],
    },
  ],
  GUARDIAN: [
    {
      title: 'Family',
      items: [
        { href: '/guardian', label: 'Home', icon: HomeIcon },
        { href: '/guardian/calendar', label: 'Calendar', icon: CalendarIcon },
        { href: '/guardian/reschedules', label: 'Reschedules', icon: ClockIcon },
      ],
    },
    {
      title: 'Progress & Privacy',
      items: [
        { href: '/guardian/reports', label: 'Reports', icon: DocumentIcon },
        { href: '/guardian/consents', label: 'Consents', icon: DocumentIcon },
      ],
    },
    {
      title: 'Account',
      items: [
        { href: '/profile', label: 'Profile', icon: UsersIcon },
        { href: '/settings', label: 'Settings', icon: DocumentIcon },
      ],
    },
  ],
};
