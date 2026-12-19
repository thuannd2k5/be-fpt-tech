import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { ClassSession, ClassSessionDocument, AttendanceStatus } from '../academic/class-session.schema';
import { todayInVietnam } from '../academic/academic-schedule';
import { EnrollmentGrade, EnrollmentGradeDocument } from '../academic/enrollment-grade.schema';
import { GeminiService } from '../ai/gemini.service';
import { Classroom, ClassroomDocument } from '../classrooms/schemas/classroom.schema';
import { Enrollment, EnrollmentDocument, EnrollmentStatus } from '../enrollments/schemas/enrollment.schema';
import { Notification, NotificationDocument } from '../notifications/schemas/notification.schema';
import { isTeacher, requireScope } from '../users/role-scope';
import { IUser } from '../users/user.interface';

@Injectable()
export class LearnerSupportService {
  constructor(
    @InjectModel(Classroom.name) private readonly classes: Model<ClassroomDocument>,
    @InjectModel(Enrollment.name) private readonly enrollments: Model<EnrollmentDocument>,
    @InjectModel(EnrollmentGrade.name) private readonly grades: Model<EnrollmentGradeDocument>,
    @InjectModel(ClassSession.name) private readonly sessions: Model<ClassSessionDocument>,
    @InjectModel(Notification.name) private readonly notifications: Model<NotificationDocument>,
    private readonly ai: GeminiService,
  ) {}

  private async ownClass(id: string, user: IUser) {
    requireScope(isTeacher(user));
    if (!Types.ObjectId.isValid(id)) throw new NotFoundException('Không tìm thấy lớp phụ trách.');
    const result = await this.classes.findOne({ _id: id, teacher_id: user._id, status: { $ne: 'CANCELLED' } }).select('_id').lean().exec();
    if (!result) throw new NotFoundException('Không tìm thấy lớp phụ trách.');
    return result._id;
  }

  async alerts(id: string, user: IUser) {
    const classId = await this.ownClass(id, user);
    const [enrollments, grades, sessions] = await Promise.all([
      this.enrollments.find({ class_id: classId, status: EnrollmentStatus.STUDYING })
        .populate<{ student_id: { _id: Types.ObjectId; name: string } }>('student_id', 'name').lean().exec(),
      this.grades.find({ class_id: classId, published: true }).select('enrollment_id midterm final').lean().exec(),
      this.sessions.find({ class_id: classId, cancelled: false, date: { $lte: todayInVietnam() }, 'attendance.0': { $exists: true } })
        .select('date attendance').sort({ date: -1, start_time: -1 }).limit(2).lean().exec(),
    ]);
    const gradeByEnrollment = new Map(grades.map(grade => [String(grade.enrollment_id), grade]));
    return enrollments.flatMap(row => {
      const id = String(row._id);
      const grade = gradeByEnrollment.get(id);
      const reasons: string[] = [];
      if (sessions.length === 2 && sessions.every(session => session.attendance.some(item =>
        String(item.enrollment_id) === id && item.status === AttendanceStatus.ABSENT))) {
        reasons.push(`Vắng hai buổi đã điểm danh gần nhất (${sessions.map(session => session.date).reverse().join(', ')})`);
      }
      if (grade?.final != null && grade.final < 5) reasons.push(`Điểm cuối kỳ ${grade.final}/10`);
      if (grade?.midterm != null && grade.final != null && grade.midterm - grade.final >= 2) {
        reasons.push(`Điểm giảm từ ${grade.midterm} xuống ${grade.final}/10`);
      }
      return reasons.length ? [{ enrollment_id: id, student_name: row.student_id?.name || 'Học viên', reasons }] : [];
    });
  }

  async draft(id: string, enrollmentId: string, user: IUser) {
    const entry = (await this.alerts(id, user)).find(item => item.enrollment_id === enrollmentId);
    if (!entry) throw new NotFoundException('Không có cảnh báo hiện tại cho học viên.');
    const fallback = 'Chào em, thầy/cô muốn trao đổi để hỗ trợ em theo kịp lớp. Em hãy phản hồi khi có thể để mình cùng tìm phương án phù hợp nhé.';
    try {
      const output = await this.ai.generateJson(String(user._id),
        'Viết một lời nhắn động viên bằng tiếng Việt, xưng thầy/cô và em. Không quy kết, không chẩn đoán, không thêm thông tin. Tối đa 300 ký tự.',
        { reasons: entry.reasons },
        { type: 'object', properties: { message: { type: 'string' } }, required: ['message'] },
      ) as { message?: unknown };
      if (typeof output?.message === 'string' && output.message.trim() && output.message.length <= 500) {
        return { message: output.message.trim(), source: 'ai' };
      }
    } catch {
      return { message: fallback, source: 'template' };
    }
    return { message: fallback, source: 'template' };
  }

  async remind(id: string, enrollmentId: string, content: string, user: IUser) {
    const classId = await this.ownClass(id, user);
    if (!Types.ObjectId.isValid(enrollmentId)) throw new NotFoundException('Không tìm thấy học viên.');
    const message = content.trim();
    if (!message) throw new BadRequestException('Nhập lời nhắn cho học viên.');
    const enrollment = await this.enrollments.findOne({ _id: enrollmentId, class_id: classId, status: EnrollmentStatus.STUDYING })
      .select('student_id').lean().exec();
    if (!enrollment) throw new NotFoundException('Học viên không còn thuộc lớp đang dạy.');
    const sent = await this.notifications.create({
      title: 'Giảng viên muốn hỗ trợ bạn', content: message, type: 'IN_APP',
      receiver_id: enrollment.student_id, sender_id: user._id, createdBy: { _id: user._id, email: user.email },
    });
    return { _id: sent._id };
  }
}
