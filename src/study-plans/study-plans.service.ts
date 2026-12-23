import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { dateValue, todayInVietnam } from '../academic/academic-schedule';
import { EnrollmentGrade, EnrollmentGradeDocument } from '../academic/enrollment-grade.schema';
import { GeminiService } from '../ai/gemini.service';
import { Enrollment, EnrollmentDocument, EnrollmentStatus } from '../enrollments/schemas/enrollment.schema';
import { Quiz, QuizAttempt, QuizAttemptDocument, QuizDocument } from '../quizzes/quiz.schema';
import { SkillEvidence, SkillEvidenceDocument } from '../skills/skill-evidence.schema';
import { isStudent, requireScope } from '../users/role-scope';
import { IUser } from '../users/user.interface';
import { StudyPlan, StudyPlanDocument, StudyTask } from './study-plan.schema';

type Signal = { topic: string; reason: string; priority: number };
const keyOf = (topic: string) => topic.trim().normalize('NFC').toLocaleLowerCase('vi-VN');

function currentWeek() {
  const today = new Date(dateValue(todayInVietnam()));
  today.setUTCDate(today.getUTCDate() - (today.getUTCDay() + 6) % 7);
  return today.toISOString().slice(0, 10);
}

@Injectable()
export class StudyPlansService {
  constructor(
    @InjectModel(StudyPlan.name) private readonly plans: Model<StudyPlanDocument>,
    @InjectModel(Quiz.name) private readonly quizzes: Model<QuizDocument>,
    @InjectModel(QuizAttempt.name) private readonly attempts: Model<QuizAttemptDocument>,
    @InjectModel(SkillEvidence.name) private readonly skills: Model<SkillEvidenceDocument>,
    @InjectModel(Enrollment.name) private readonly enrollments: Model<EnrollmentDocument>,
    @InjectModel(EnrollmentGrade.name) private readonly grades: Model<EnrollmentGradeDocument>,
    private readonly ai: GeminiService,
  ) {}

  private async signals(studentId: string): Promise<Signal[]> {
    const [attempts, skills, enrollments] = await Promise.all([
      this.attempts.find({ student_id: studentId }).select('quiz_id correct').sort({ createdAt: -1 }).limit(30).lean().exec(),
      this.skills.find({ student_id: studentId, level: 'PRACTICING' }).select('topic').sort({ updatedAt: -1 }).limit(15).lean().exec(),
      this.enrollments.find({ student_id: studentId, status: { $in: [EnrollmentStatus.STUDYING, EnrollmentStatus.COMPLETED] } })
        .select('class_id').populate<{ class_id: { class_name?: string } }>('class_id', 'class_name').lean().exec(),
    ]);
    const [quizzes, grades] = await Promise.all([
      this.quizzes.find({ _id: { $in: attempts.map(item => item.quiz_id) }, published: true }).select('questions.topic').lean().exec(),
      this.grades.find({ enrollment_id: { $in: enrollments.map(item => item._id) }, published: true })
        .select('enrollment_id note final midterm').sort({ updatedAt: -1 }).limit(15).lean().exec(),
    ]);
    const names = new Map(enrollments.map(item => [String(item._id), item.class_id?.class_name]));
    const questions = new Map(quizzes.map(item => [String(item._id), item.questions]));
    const topics = new Map<string, { topic: string; wrong: number; total: number }>();
    for (const attempt of attempts) {
      const rows = questions.get(String(attempt.quiz_id)) || [];
      rows.forEach((row, index) => {
        if (!row.topic) return;
        const key = keyOf(row.topic);
        const stat = topics.get(key) || { topic: row.topic, wrong: 0, total: 0 };
        stat.total++;
        if (attempt.correct[index] === false) stat.wrong++;
        topics.set(key, stat);
      });
    }
    const signals: Signal[] = Array.from(topics.values(), ({ topic, wrong, total }) => ({
      topic, reason: wrong ? `Trả lời sai ${wrong}/${total} câu thuộc chủ đề này.` : `Đã trả lời đúng ${total} câu. Ôn lại để củng cố.`,
      priority: wrong ? 100 + 50 * wrong / total : 10,
    }));
    for (const skill of skills) {
      signals.push({ topic: skill.topic, reason: 'Giảng viên đánh dấu kỹ năng đang rèn luyện.', priority: 80 });
    }
    for (const grade of grades) {
      const name = names.get(String(grade.enrollment_id));
      if (!name || (!grade.note?.trim() && grade.final == null && grade.midterm == null)) continue;
      signals.push({
        topic: `Ôn lại bài của lớp ${name}`,
        reason: grade.note?.trim() ? `Nhận xét đã công bố: ${grade.note.trim().slice(0, 220)}` :
          `Điểm đã công bố: ${grade.final ?? grade.midterm}/10.`,
        priority: (grade.final ?? grade.midterm ?? 10) < 5 ? 70 : 20,
      });
    }
    signals.sort((a, b) => b.priority - a.priority);
    const seen = new Set<string>();
    return signals.filter(({ topic }) => {
      const key = keyOf(topic);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }).slice(0, 3);
  }

  async read(user: IUser) {
    requireScope(isStudent(user));
    const week = currentWeek();
    const plan = await this.plans.findOne({ student_id: user._id, week }).select('week source tasks').lean().exec();
    return { week, plan, insufficient: false };
  }

  async create(user: IUser) {
    requireScope(isStudent(user));
    const week = currentWeek();
    const key = { student_id: user._id, week };
    const existing = await this.plans.findOne(key).select('week source tasks').lean().exec();
    if (existing && (existing.source === 'ai' || existing.tasks.every(task => task.done))) {
      return { week, plan: existing, insufficient: false };
    }
    const signals = existing
      ? existing.tasks.filter(task => !task.done).map(task => ({ topic: task.topic, reason: task.reason, priority: 1 }))
      : await this.signals(user._id);
    if (!signals.length) return { week, plan: null, insufficient: true };

    const tasks: StudyTask[] = signals.map((signal, index) => ({
      day: 1 + 2 * index, topic: signal.topic, reason: signal.reason, minutes: 20, done: false,
      activity: 'Xem lại bài giảng và các câu đã làm, tự giải một ví dụ, sau đó ghi lại phần còn vướng.',
    }));
    let source: StudyPlan['source'] = 'template';
    try {
      const output = await this.ai.generateJson(String(user._id),
        'Viết hoạt động ôn tập cụ thể bằng tiếng Việt. Viết đúng một hoạt động cho mỗi topic, giữ nguyên topic. Không bịa điểm, tài liệu, đường dẫn hoặc lịch học. Mỗi activity tối đa 300 ký tự và thời lượng 10–45 phút.',
        { topics: signals.map(signal => ({ topic: signal.topic, priority: signal.priority })) },
        { type: 'object', required: ['activities'], properties: {
          activities: { type: 'array', items: { type: 'object', required: ['topic', 'activity', 'minutes'], properties: {
            topic: { type: 'string' }, activity: { type: 'string' }, minutes: { type: 'integer' },
          } } },
        } },
      ) as { activities?: { topic?: string; activity?: string; minutes?: number }[] };
      if (Array.isArray(output?.activities) && output.activities.length === tasks.length) {
        const choices = tasks.map(task => output.activities.find(item => item?.topic === task.topic));
        if (choices.every(item => typeof item?.activity === 'string' && item.activity.trim() && item.activity.length <= 300 &&
            Number.isInteger(item.minutes) && item.minutes >= 10 && item.minutes <= 45)) {
          tasks.forEach((task, index) => {
            task.activity = choices[index].activity.trim();
            task.minutes = choices[index].minutes;
          });
          source = 'ai';
        }
      }
    } catch {
      // The local learning activities are available while AI is offline.
    }
    if (existing) {
      if (source === 'template') return { week, plan: existing, insufficient: false };
      const updates: Record<string, string | number> = { source };
      existing.tasks.forEach((task, index) => {
        const suggestion = tasks.find(item => item.topic === task.topic);
        if (!task.done && suggestion) {
          updates[`tasks.${index}.activity`] = suggestion.activity;
          updates[`tasks.${index}.minutes`] = suggestion.minutes;
        }
      });
      await this.plans.updateOne({ ...key, source: 'template', tasks: existing.tasks }, { $set: updates });
      return this.read(user);
    }
    try {
      const plan = await this.plans.findOneAndUpdate(key, { $setOnInsert: { tasks, source } }, { new: true, upsert: true })
        .select('week source tasks').lean().exec();
      return { week, plan, insufficient: false };
    } catch (err) {
      if (err?.code !== 11000) throw err;
      return this.read(user);
    }
  }

  async mark(index: number, done: boolean, week: string, user: IUser) {
    requireScope(isStudent(user));
    if (index < 0 || index > 2 || week !== currentWeek()) throw new NotFoundException('Kế hoạch tuần này đã thay đổi.');
    const plan = await this.plans.findOneAndUpdate(
      { student_id: user._id, week, [`tasks.${index}`]: { $exists: true } },
      { $set: { [`tasks.${index}.done`]: done } }, { new: true },
    ).select('week source tasks').lean().exec();
    if (!plan) throw new NotFoundException('Không tìm thấy mục ôn tập.');
    return { week, plan, insufficient: false };
  }
}
