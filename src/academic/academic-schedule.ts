import { BadRequestException } from '@nestjs/common';
import { Classroom, ClassroomStatus } from '../classrooms/schemas/classroom.schema';
import { datePattern, timePattern } from './academic.dto';

const dayNames = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const dayLength = 86_400_000;
const vietnamDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' });

export const todayInVietnam = () => vietnamDate.format(new Date());

export function dateValue(value: string): number {
  const time = datePattern.test(value) ? Date.parse(value + 'T00:00:00Z') : NaN;
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value ? time : NaN;
}

export const weekdayOfDate = (date: string) => dayNames[new Date(dateValue(date)).getUTCDay()];

export function validateRange(from: string, to: string) {
  const days = (dateValue(to) - dateValue(from)) / dayLength;
  if (!Number.isFinite(days) || days < 0 || days > 61) {
    throw new BadRequestException('Khoảng thời gian phải hợp lệ và tối đa 62 ngày.');
  }
}

export type SessionSlot = {
  original_date: string;
  date: string;
  start_time: string;
  end_time: string;
  room: string;
  cancelled: boolean;
  note: string;
  revision: number;
};

export function recurringSession(classroom: Classroom, date: string): SessionSlot | undefined {
  if (
    classroom.status === ClassroomStatus.CANCELLED ||
    !classroom.start_date || !classroom.end_date ||
    date < classroom.start_date || date > classroom.end_date ||
    !timePattern.test(classroom.start_time) || !timePattern.test(classroom.end_time) ||
    classroom.start_time >= classroom.end_time ||
    !classroom.days_of_week?.some(day => day.trim().toLowerCase() === weekdayOfDate(date))
  ) return;
  return {
    original_date: date,
    date,
    start_time: classroom.start_time,
    end_time: classroom.end_time,
    room: classroom.room || '',
    cancelled: false,
    note: '',
    revision: 0,
  };
}

export function listSessions(classroom: Classroom, from: string, to: string, saved: SessionSlot[]) {
  const byOriginalDate = new Map(saved.map(session => [session.original_date, session]));
  const sessions: SessionSlot[] = [];
  for (let time = dateValue(from); time <= dateValue(to); time += dayLength) {
    const date = new Date(time).toISOString().slice(0, 10);
    if (byOriginalDate.has(date)) continue;
    const session = recurringSession(classroom, date);
    if (session) sessions.push(session);
  }
  for (const session of saved) {
    if (session.date >= from && session.date <= to) sessions.push(session);
  }
  return sessions.sort((a, b) => a.date.localeCompare(b.date) || a.start_time.localeCompare(b.start_time));
}
