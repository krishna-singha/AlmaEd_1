import { serve } from 'inngest/next';
import {
  collectMeetNotes,
  dailyMaintenance,
  inngest,
  outboxSweep,
  processEmailDeliveries,
  processPushDeliveries,
  provisionMeetLink,
  publishStagedRecording,
  sweepStagedRecordings,
  syncClassGoogleCalendars,
  syncGoogleCalendarsCron,
} from '@/modules/platform/inngest';

export const { GET, POST, PUT } = serve({
  client: inngest,
  functions: [
    outboxSweep,
    processEmailDeliveries,
    processPushDeliveries,
    provisionMeetLink,
    collectMeetNotes,
    dailyMaintenance,
    publishStagedRecording,
    sweepStagedRecordings,
    syncGoogleCalendarsCron,
    syncClassGoogleCalendars,
  ],
});
