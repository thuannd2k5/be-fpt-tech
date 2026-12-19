import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { Connection, Model } from 'mongoose';
import { Enrollment, EnrollmentDocument, EnrollmentStatus } from '../enrollments/schemas/enrollment.schema';
import { Invoice, InvoiceDocument } from '../invoices/schemas/invoice.schema';
import { IUser } from '../users/user.interface';
import { hasGrant, isAccountant, isAdmin, requireScope } from '../users/role-scope';
import { RecordRefundDto } from './dto/record-refund.dto';
import { Refund, RefundDocument } from './schemas/refund.schema';

export function refundedBalance(paid: number, amount: number) {
  const paidCents = Math.round(paid * 100);
  const refundCents = Math.round(amount * 100);
  if (!Number.isSafeInteger(paidCents) || !Number.isSafeInteger(refundCents) || refundCents <= 0 || refundCents > paidCents) {
    throw new BadRequestException('Số tiền hoàn phải lớn hơn 0 và không vượt số tiền đã thu còn lại.');
  }
  return (paidCents - refundCents) / 100;
}

@Injectable()
export class RefundsService {
  constructor(
    @InjectConnection() private connection: Connection,
    @InjectModel(Refund.name) private refunds: Model<RefundDocument>,
    @InjectModel(Invoice.name) private invoices: Model<InvoiceDocument>,
    @InjectModel(Enrollment.name) private enrollments: Model<EnrollmentDocument>,
  ) {}

  async record(input: RecordRefundDto, user: IUser) {
    requireScope(isAdmin(user) || (isAccountant(user) && hasGrant(user, 'PATCH', '/api/v1/payments/:id')));
    const reference = input.reference.trim();
    const reason = input.reason.trim();
    if (!reference || !reason) throw new BadRequestException('Nhập mã đối soát và lý do hoàn tiền.');
    const identity = { invoice_id: input.invoice_id, reference_key: reference.toLowerCase() };
    return this.connection.transaction(async session => {
      const existing = await this.refunds.findOne(identity).session(session).lean().exec();
      if (existing) {
        if (existing.amount !== input.amount || existing.method !== input.method || existing.reason !== reason) {
          throw new ConflictException('Mã đối soát này đã được dùng cho một khoản hoàn khác.');
        }
        return existing;
      }
      const invoice = await this.invoices.findById(input.invoice_id).session(session).lean().exec();
      if (!invoice) throw new NotFoundException('Không tìm thấy hóa đơn.');
      const status = invoice.status?.toUpperCase();
      if (status !== 'PAID' && status !== 'PARTIAL') {
        throw new ConflictException('Chỉ hoàn khoản đã thu khi hóa đơn không có giao dịch chờ duyệt.');
      }
      const paid = invoice.paid_amount ?? (status === 'PAID' ? Number(invoice.final_amount ?? invoice.amount) : 0);
      const remaining = refundedBalance(paid, input.amount);
      const stillPaid = remaining >= Number(invoice.final_amount ?? invoice.amount);
      const enrollment = await this.enrollments.findById(invoice.enrollment_id).session(session).lean().exec();
      if (!enrollment) throw new NotFoundException('Không tìm thấy ghi danh của hóa đơn.');
      const metadata = { _id: user._id, email: user.email };
      await this.invoices.updateOne(
        { _id: invoice._id },
        { $set: { paid_amount: remaining, status: stillPaid ? 'PAID' : remaining ? 'PARTIAL' : 'UNPAID', updatedBy: metadata } },
        { session },
      ).exec();
      if (![EnrollmentStatus.CANCELLED, EnrollmentStatus.COMPLETED].includes(enrollment.status)) {
        await this.enrollments.updateOne(
          { _id: enrollment._id },
          { $set: { status: stillPaid ? EnrollmentStatus.STUDYING : remaining ? EnrollmentStatus.PARTIAL : EnrollmentStatus.WAITING_PAYMENT, updatedBy: metadata } },
          { session },
        ).exec();
      }
      const [refund] = await this.refunds.create([{
        ...identity, student_id: enrollment.student_id, recorded_by: user._id,
        reference, reason, amount: input.amount, method: input.method,
      }], { session });
      return { _id: refund._id, invoice_id: refund.invoice_id, amount: refund.amount, reference, reason, method: refund.method };
    });
  }

  listMine(page: number, user: IUser) {
    return this.list(page, { student_id: user._id });
  }

  listStaff(page: number, user: IUser) {
    requireScope(isAdmin(user) || (isAccountant(user) && hasGrant(user, 'GET', '/api/v1/payments')));
    return this.list(page, {});
  }

  private async list(page: number, filter: { student_id?: string }) {
    const current = Number.isSafeInteger(page) && page > 0 && page < 10000 ? page : 1;
    const pageSize = 100;
    const [total, result] = await Promise.all([
      this.refunds.countDocuments(filter).exec(),
      this.refunds.find(filter).select('invoice_id amount reference reason method createdAt')
        .sort({ createdAt: -1, _id: -1 }).skip((current - 1) * pageSize).limit(pageSize).lean().exec(),
    ]);
    return { meta: { total, current, pageSize, pages: Math.ceil(total / pageSize) }, result };
  }
}
