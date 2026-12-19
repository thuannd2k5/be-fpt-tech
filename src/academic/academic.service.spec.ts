import { Model, Types } from 'mongoose';
import { ClassroomDocument, ClassroomStatus } from '../classrooms/schemas/classroom.schema';
import { EnrollmentDocument } from '../enrollments/schemas/enrollment.schema';
import { InvoiceDocument } from '../invoices/schemas/invoice.schema';
import { RoomDocument } from '../rooms/schemas/room.schema';
import { IUser } from '../users/user.interface';
import { AcademicService } from './academic.service';
import { AttendanceStatus, ClassSessionDocument } from './class-session.schema';
import { EnrollmentGradeDocument } from './enrollment-grade.schema';
import { ScheduleDocument } from '../schedules/schemas/schedule.schema';

const id = () => new Types.ObjectId();
const teacherId = id();
const classId = id();
const enrollmentId = id();
const user = (role: string, userId = id()) => ({ _id: String(userId), role: { name: role } }) as IUser;
const query = (value: unknown) => ({
  select: jest.fn().mockReturnThis(),
  lean: jest.fn().mockReturnThis(),
  exec: jest.fn().mockResolvedValue(value),
});

const classroom = {
  _id: classId, teacher_id: teacherId, room: 'A101', status: ClassroomStatus.OPEN,
  start_date: '2020-01-06', end_date: '2030-01-30', days_of_week: ['Monday'], start_time: '18:00', end_time: '20:00',
};

function setup() {
  const classes = { findById: jest.fn(() => query(classroom)) };
  const enrollments = { find: jest.fn(() => query([{ _id: enrollmentId }])), countDocuments: jest.fn(() => query(0)) };
  const invoices = { find: jest.fn(() => query([{ enrollment_id: enrollmentId }])) };
  const sessions = { find: jest.fn(() => query([])), findOne: jest.fn(() => query(null)), findOneAndUpdate: jest.fn() };
  const grades = { find: jest.fn(() => query([])) };
  const service = new AcademicService(
    classes as unknown as Model<ClassroomDocument>,
    enrollments as unknown as Model<EnrollmentDocument>,
    invoices as unknown as Model<InvoiceDocument>,
    {} as Model<RoomDocument>,
    sessions as unknown as Model<ClassSessionDocument>,
    grades as unknown as Model<EnrollmentGradeDocument>,
    {} as Model<ScheduleDocument>,
  );
  return { service, enrollments, invoices, sessions, grades };
}

describe('permissions for academic records', () => {
  const range = { from: '2030-01-07', to: '2030-01-07' };
  it('queries only published grades for the signed-in student’s paid enrollment', async () => {
    const { service, enrollments, grades } = setup();
    const student = user('STUDENT');
    const result = await service.classData(String(classId), range, student);
    expect(enrollments.find).toHaveBeenCalledWith(expect.objectContaining({ student_id: student._id, class_id: classId }));
    expect(grades.find).toHaveBeenCalledWith({ enrollment_id: enrollmentId, published: true });
    expect(result.sessions[0]).not.toHaveProperty('attendance');
  });

  it('rejects a student without a paid invoice before accessing academic records', async () => {
    const { service, invoices, grades, sessions } = setup();
    invoices.find.mockReturnValue(query([]));
    await expect(service.classData(String(classId), range, user('STUDENT'))).rejects.toThrow('không có quyền');
    expect(grades.find).not.toHaveBeenCalled();
    expect(sessions.find).not.toHaveBeenCalled();
  });

  it('rejects attendance writes from an unassigned teacher', async () => {
    const { service, sessions } = setup();
    await expect(service.saveAttendance(String(classId), '2020-01-06', {
      revision: 0, entries: [{ enrollment_id: String(enrollmentId), status: AttendanceStatus.PRESENT }],
    }, user('TEACHER'))).rejects.toThrow('không có quyền');
    expect(sessions.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('rejects attendance entries from outside the selected class', async () => {
    const { service, sessions } = setup();
    await expect(service.saveAttendance(String(classId), '2020-01-06', {
      revision: 0, entries: [{ enrollment_id: String(enrollmentId), status: AttendanceStatus.PRESENT }],
    }, user('TEACHER', teacherId))).rejects.toThrow('không thuộc lớp');
    expect(sessions.findOneAndUpdate).not.toHaveBeenCalled();
  });
});
