import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { randomUUID } from 'node:crypto';
import { Model, Types } from 'mongoose';
import { Classroom, ClassroomDocument } from '../classrooms/schemas/classroom.schema';
import { Enrollment, EnrollmentDocument, EnrollmentStatus } from '../enrollments/schemas/enrollment.schema';
import { User, UserDocument } from '../users/schemas/user.schema';
import { isStudent, isTeacher, requireScope } from '../users/role-scope';
import { IUser } from '../users/user.interface';
import { SkillEvidence, SkillEvidenceDocument, SkillLevel, SkillShare, SkillShareDocument } from './skill-evidence.schema';

const active = [EnrollmentStatus.STUDYING, EnrollmentStatus.COMPLETED];
const publicFields = 'class_id topic level evidence';

@Injectable()
export class SkillsService {
  constructor(
    @InjectModel(Classroom.name) private readonly classes: Model<ClassroomDocument>,
    @InjectModel(Enrollment.name) private readonly enrollments: Model<EnrollmentDocument>,
    @InjectModel(User.name) private readonly users: Model<UserDocument>,
    @InjectModel(SkillEvidence.name) private readonly evidence: Model<SkillEvidenceDocument>,
    @InjectModel(SkillShare.name) private readonly shares: Model<SkillShareDocument>,
  ) {}

  private async ownClass(id: string, user: IUser) {
    requireScope(isTeacher(user));
    if (!Types.ObjectId.isValid(id) || !await this.classes.exists({ _id: id, teacher_id: user._id, status: { $ne: 'CANCELLED' } })) {
      throw new NotFoundException('Không tìm thấy lớp phụ trách.');
    }
  }

  async roster(classId: string, user: IUser) {
    await this.ownClass(classId, user);
    const [learners, evidence] = await Promise.all([
      this.enrollments.find({ class_id: classId, status: { $in: active } })
        .select('student_id').populate('student_id', 'name').lean().exec(),
      this.evidence.find({ class_id: classId }).select('student_id topic level evidence').sort({ updatedAt: -1 }).lean().exec(),
    ]);
    return { learners, evidence };
  }

  async write(classId: string, studentId: string, input: { topic: string; level: SkillLevel; evidence: string }, user: IUser) {
    await this.ownClass(classId, user);
    if (!Types.ObjectId.isValid(studentId) || !await this.enrollments.exists({ class_id: classId, student_id: studentId, status: { $in: active } })) {
      throw new NotFoundException('Không tìm thấy học viên trong lớp.');
    }
    const topic = input.topic.trim().replace(/\s+/g, ' ');
    const evidence = input.evidence.trim();
    if (!topic || !evidence) throw new BadRequestException('Nhập tên kỹ năng và minh chứng.');
    const key = { class_id: classId, student_id: studentId, topic_key: topic.normalize('NFC').toLocaleLowerCase('vi-VN') };
    try {
      return await this.evidence.findOneAndUpdate(
        key, { $set: { topic, level: input.level, evidence, teacher_id: user._id } }, { new: true, upsert: true },
      ).lean().exec();
    } catch (err) {
      if (err?.code !== 11000) throw err;
      return this.evidence.findOneAndUpdate(key, { $set: { topic, level: input.level, evidence, teacher_id: user._id } }, { new: true }).lean().exec();
    }
  }

  private profile(studentId: string | Types.ObjectId, onlyAchieved = false) {
    return this.evidence.find({ student_id: studentId, ...(onlyAchieved ? { level: { $in: ['ACHIEVED', 'ADVANCED'] } } : {}) })
      .select(publicFields).populate('class_id', 'class_name').sort({ updatedAt: -1, _id: -1 }).limit(100).lean().exec();
  }

  async mine(user: IUser) {
    requireScope(isStudent(user));
    const [skills, share] = await Promise.all([
      this.profile(user._id), this.shares.findOne({ student_id: user._id, enabled: true }).select('token').lean().exec(),
    ]);
    return { skills, share: share?.token || null };
  }

  async share(enabled: boolean, user: IUser) {
    requireScope(isStudent(user));
    const filter = { student_id: user._id };
    if (!enabled) {
      await this.shares.updateOne(filter, { $set: { enabled: false } }).exec();
      return { token: null };
    }
    const current = await this.shares.findOne(filter).lean().exec();
    if (current?.enabled) return { token: current.token };
    const token = randomUUID();
    try {
      const updated = await this.shares.findOneAndUpdate(
        { ...filter, enabled: { $ne: true } }, { $set: { enabled: true, token } }, { new: true, upsert: true },
      ).lean().exec();
      return { token: updated.token };
    } catch (err) {
      if (err?.code !== 11000) throw err;
      const existing = await this.shares.findOne({ ...filter, enabled: true }).select('token').lean().exec();
      return { token: existing?.token || null };
    }
  }

  async shared(token: string) {
    if (!/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/.test(token)) throw new NotFoundException('Liên kết không khả dụng.');
    const record = await this.shares.findOne({ token, enabled: true }).lean().exec();
    if (!record) throw new NotFoundException('Liên kết không khả dụng.');
    const [student, skills] = await Promise.all([
      this.users.findOne({ _id: record.student_id, status: { $ne: 'INACTIVE' } }).select('name').lean().exec(),
      this.profile(record.student_id, true),
    ]);
    if (!student) throw new NotFoundException('Liên kết không khả dụng.');
    return { name: student.name, skills: skills.map(({ topic, level, evidence }) => ({ topic, level, evidence })) };
  }
}
