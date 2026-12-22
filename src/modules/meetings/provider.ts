export interface CreateMeetingInput {
  classId: string;
  topic: string;
  startTime: Date;
  durationMinutes: number;
  attendeeEmails: string[];
}

export interface CreatedMeeting {
  calendarEventId: string;
  meetCode: string;
  joinUrl: string;
}

export interface MeetingProvider {
  createMeeting(input: CreateMeetingInput): Promise<CreatedMeeting>;
  fetchGeminiNotesText(calendarEventId: string): Promise<{ docId: string; text: string } | null>;
}
