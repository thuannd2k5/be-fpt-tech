import { Classroom, ClassroomStatus } from '../classrooms/schemas/classroom.schema';
import { listSessions, recurringSession, validateRange } from './academic-schedule';

const classroom = {
  status: ClassroomStatus.OPEN,
  room: 'A101',
  days_of_week: ['Monday', 'Wednesday'],
  start_date: '2030-01-07',
  end_date: '2030-01-23',
  start_time: '18:00',
  end_time: '20:00',
} as Classroom;

describe('class session dates', () => {
  it('validates calendar dates and bounds a requested range', () => {
    expect(() => validateRange('2030-02-29', '2030-03-08')).toThrow();
    expect(() => validateRange('2030-01-01', '2030-04-01')).toThrow();
    expect(() => validateRange('2030-01-01', '2030-03-03')).not.toThrow();
  });

  it('generates only teaching days within the class dates', () => {
    const sessions = listSessions(classroom, '2030-01-01', '2030-01-13', []);
    expect(sessions.map(item => item.date)).toEqual(['2030-01-07', '2030-01-09']);
    expect(recurringSession({ ...classroom, days_of_week: undefined }, '2030-01-07')).toBeUndefined();
  });

  it('moves a session across weeks without keeping a duplicate at its original date', () => {
    const moved = { ...recurringSession(classroom, '2030-01-07')!, date: '2030-01-15', room: 'B204', revision: 1 };
    expect(listSessions(classroom, '2030-01-07', '2030-01-13', [moved]).map(item => item.date)).toEqual(['2030-01-09']);
    const nextWeek = listSessions(classroom, '2030-01-14', '2030-01-20', [moved]);
    expect(nextWeek).toEqual(expect.arrayContaining([moved]));
    expect(nextWeek.filter(item => item.original_date === '2030-01-07')).toHaveLength(1);
  });

  it('keeps the explicit cancellation available to show to the class', () => {
    const cancelled = { ...recurringSession(classroom, '2030-01-07')!, cancelled: true, note: 'Nghỉ', revision: 1 };
    expect(listSessions(classroom, '2030-01-07', '2030-01-07', [cancelled])).toEqual([cancelled]);
  });
});
