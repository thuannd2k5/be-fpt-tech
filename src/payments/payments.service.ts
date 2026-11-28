import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
} from '@nestjs/common';
import { CreatePaymentDto } from './dto/create-payment.dto';
import { UpdatePaymentDto } from './dto/update-payment.dto';
import { InjectModel } from '@nestjs/mongoose';
import { Payment, PaymentDocument } from './schemas/payment.schema';
import { SoftDeleteModel } from 'mongoose-delete';
import mongoose from 'mongoose';
import aqp from 'api-query-params';
import { IUser } from '../users/user.interface';
import { Invoice, InvoiceDocument } from '../invoices/schemas/invoice.schema';
import {
  Enrollment,
  EnrollmentDocument,
  EnrollmentStatus,
} from '../enrollments/schemas/enrollment.schema';
import { CreatePaymentRequestDto } from './dto/create-payment-request.dto';

type InvoiceSettlementInput = {
  _id: mongoose.Types.ObjectId;
  enrollment_id?: unknown;
  amount?: number;
  final_amount?: number;
  paid_amount?: number;
  status?: string;
};

@Injectable()
export class PaymentsService {
  constructor(
    @InjectModel(Payment.name)
    private paymentModel: SoftDeleteModel<PaymentDocument>,
    @InjectModel(Invoice.name)
    private invoiceModel: SoftDeleteModel<InvoiceDocument>,
    @InjectModel(Enrollment.name)
    private enrollmentModel: SoftDeleteModel<EnrollmentDocument>,
  ) {}

  private invoiceTotal(invoice: { amount?: number; final_amount?: number }) {
    return Number(invoice.final_amount ?? invoice.amount ?? 0);
  }

  private invoicePaidAmount(invoice: {
    amount?: number;
    final_amount?: number;
    paid_amount?: number;
    status?: string;
  }) {
    if (invoice.paid_amount !== undefined) return Number(invoice.paid_amount);
    return invoice.status?.toUpperCase() === 'PAID'
      ? this.invoiceTotal(invoice)
      : 0;
  }

  private isObjectIdLike(
    value: unknown,
  ): value is { toHexString: () => string } {
    return (
      typeof value === 'object' &&
      value !== null &&
      'toHexString' in value &&
      typeof value.toHexString === 'function'
    );
  }

  private enrollmentIdString(enrollmentId: unknown): string {
    if (typeof enrollmentId === 'string') return enrollmentId;
    if (this.isObjectIdLike(enrollmentId)) return enrollmentId.toHexString();
    throw new BadRequestException('Mã ghi danh của hóa đơn không hợp lệ.');
  }

  private async changeEnrollmentStatus(
    enrollmentId: unknown,
    status: EnrollmentStatus,
    user: IUser,
  ): Promise<{ previousStatus?: string; changed: boolean }> {
    const id = this.enrollmentIdString(enrollmentId);
    const enrollment = await this.enrollmentModel
      .findOne({ _id: id })
      .select('status')
      .lean()
      .exec();
    if (!enrollment) {
      throw new BadRequestException('Không tìm thấy ghi danh của hóa đơn.');
    }
    const previousStatus = enrollment.status;
    if (
      previousStatus === EnrollmentStatus.CANCELLED ||
      previousStatus === EnrollmentStatus.COMPLETED
    ) {
      throw new BadRequestException(
        'Không thể cập nhật thanh toán cho ghi danh đã hủy hoặc hoàn tất.',
      );
    }
    if (previousStatus === status) return { previousStatus, changed: false };

    const statusFilter =
      previousStatus === undefined
        ? { status: { $exists: false } }
        : { status: previousStatus };
    const result = await this.enrollmentModel
      .updateOne(
        { _id: id, ...statusFilter },
        {
          status,
          updatedBy: { _id: user._id, email: user.email },
        },
      )
      .exec();
    if (!result.matchedCount) {
      throw new BadRequestException(
        'Trạng thái ghi danh đã thay đổi. Vui lòng tải lại trước khi xử lý.',
      );
    }
    return { previousStatus, changed: true };
  }

  private async restoreEnrollmentStatus(
    enrollmentId: unknown,
    currentStatus: EnrollmentStatus,
    previousStatus: string | undefined,
    user: IUser,
  ) {
    const id = this.enrollmentIdString(enrollmentId);
    const filter = { _id: id, status: currentStatus };
    const updatedBy = { _id: user._id, email: user.email };
    const rollback =
      previousStatus === undefined
        ? await this.enrollmentModel
            .updateOne(filter, { $unset: { status: 1 }, $set: { updatedBy } })
            .exec()
        : await this.enrollmentModel
            .updateOne(filter, { status: previousStatus, updatedBy })
            .exec();
    if (!rollback.matchedCount) {
      throw new Error('Enrollment status changed before rollback.');
    }
  }

  private async settleInvoice(
    invoice: InvoiceSettlementInput,
    amount: number,
    user: IUser,
  ) {
    const total = this.invoiceTotal(invoice);
    const paidAmount = this.invoicePaidAmount(invoice);
    const outstanding = Math.max(total - paidAmount, 0);
    if (!Number.isFinite(amount) || amount <= 0 || amount > outstanding) {
      throw new BadRequestException(
        'Số tiền xác nhận phải lớn hơn 0 và không vượt quá công nợ còn lại.',
      );
    }

    const nextPaidAmount = paidAmount + amount;
    const nextStatus = nextPaidAmount >= total ? 'PAID' : 'PARTIAL';
    const enrollmentStatus =
      nextStatus === 'PAID'
        ? EnrollmentStatus.STUDYING
        : EnrollmentStatus.PARTIAL;
    const enrollmentChange = invoice.enrollment_id
      ? await this.changeEnrollmentStatus(
          invoice.enrollment_id,
          enrollmentStatus,
          user,
        )
      : undefined;

    try {
      const invoiceUpdate = await this.invoiceModel
        .updateOne(
          {
            _id: invoice._id,
            status: invoice.status,
            paid_amount:
              invoice.paid_amount === undefined
                ? { $exists: false }
                : invoice.paid_amount,
          },
          {
            paid_amount: nextPaidAmount,
            status: nextStatus,
            updatedBy: { _id: user._id, email: user.email },
          },
        )
        .exec();
      if (!invoiceUpdate.matchedCount) {
        throw new BadRequestException(
          'Hóa đơn đã thay đổi. Vui lòng tải lại trước khi ghi nhận thanh toán.',
        );
      }
    } catch (error) {
      if (enrollmentChange?.changed && invoice.enrollment_id) {
        try {
          await this.restoreEnrollmentStatus(
            invoice.enrollment_id,
            enrollmentStatus,
            enrollmentChange.previousStatus,
            user,
          );
        } catch {
          throw new InternalServerErrorException(
            'Không thể cập nhật hóa đơn và không khôi phục được trạng thái ghi danh. Vui lòng kiểm tra hồ sơ học viên.',
          );
        }
      }
      throw error;
    }
    return { paidAmount: nextPaidAmount, status: nextStatus };
  }

  async requestForSelf(
    createPaymentRequestDto: CreatePaymentRequestDto,
    user: IUser,
  ) {
    if (!mongoose.Types.ObjectId.isValid(createPaymentRequestDto.invoice_id)) {
      throw new BadRequestException('Mã hóa đơn không hợp lệ.');
    }

    const invoice = await this.invoiceModel
      .findOne({ _id: createPaymentRequestDto.invoice_id })
      .populate({ path: 'enrollment_id', select: 'student_id status' })
      .lean()
      .exec();
    const enrollment = invoice?.enrollment_id as unknown as
      | {
          _id?: mongoose.Types.ObjectId;
          student_id?: string | mongoose.Types.ObjectId;
          status?: string;
        }
      | undefined;
    if (
      !invoice ||
      !enrollment?._id ||
      String(enrollment.student_id) !== String(user._id)
    ) {
      throw new ForbiddenException(
        'Không tìm thấy hóa đơn thuộc tài khoản của bạn.',
      );
    }
    if (['CANCELLED', 'COMPLETED'].includes(enrollment.status || '')) {
      throw new BadRequestException(
        'Không thể gửi yêu cầu thanh toán cho ghi danh đã hủy hoặc hoàn tất.',
      );
    }

    const currentStatus = invoice.status || 'UNPAID';
    if (
      !['UNPAID', 'PENDING', 'WAITING_PAYMENT', 'PARTIAL'].includes(
        currentStatus.toUpperCase(),
      )
    ) {
      throw new BadRequestException(
        'Hóa đơn không ở trạng thái có thể gửi yêu cầu thanh toán.',
      );
    }
    const outstanding =
      this.invoiceTotal(invoice) - this.invoicePaidAmount(invoice);
    const amount = Number(createPaymentRequestDto.amount ?? outstanding);
    if (!Number.isFinite(amount) || amount <= 0 || amount > outstanding) {
      throw new BadRequestException(
        'Số tiền yêu cầu phải lớn hơn 0 và không vượt quá công nợ còn lại.',
      );
    }

    const updatedInvoice = await this.invoiceModel
      .updateOne(
        { _id: invoice._id, status: invoice.status },
        {
          status: 'WAITING_CONFIRMATION',
          updatedBy: { _id: user._id, email: user.email },
        },
      )
      .exec();
    if (!updatedInvoice.matchedCount) {
      throw new BadRequestException(
        'Hóa đơn đã thay đổi. Vui lòng tải lại danh sách.',
      );
    }

    let enrollmentChange:
      { previousStatus?: string; changed: boolean } | undefined;
    try {
      enrollmentChange = await this.changeEnrollmentStatus(
        enrollment._id,
        EnrollmentStatus.WAITING_CONFIRMATION,
        user,
      );
      return await this.paymentModel.create({
        invoice_id: invoice._id,
        payment_method: createPaymentRequestDto.payment_method,
        amount,
        status: 'WAITING_CONFIRMATION',
        payment_date: new Date(),
        createdBy: { _id: user._id, email: user.email },
      });
    } catch (error) {
      let rollbackFailed = false;
      try {
        const rollback = await this.invoiceModel
          .updateOne(
            { _id: invoice._id, status: 'WAITING_CONFIRMATION' },
            {
              status: currentStatus,
              updatedBy: { _id: user._id, email: user.email },
            },
          )
          .exec();
        if (!rollback.matchedCount) {
          throw new Error('Invoice status changed before rollback.');
        }
      } catch {
        rollbackFailed = true;
      }
      if (enrollmentChange?.changed) {
        try {
          await this.restoreEnrollmentStatus(
            enrollment._id,
            EnrollmentStatus.WAITING_CONFIRMATION,
            enrollmentChange.previousStatus,
            user,
          );
        } catch {
          rollbackFailed = true;
        }
      }
      if (rollbackFailed) {
        throw new InternalServerErrorException(
          'Không thể tạo yêu cầu thanh toán và không khôi phục được trạng thái hóa đơn hoặc ghi danh. Vui lòng liên hệ kế toán.',
        );
      }
      throw error;
    }
  }

  async create(createPaymentDto: CreatePaymentDto, user: IUser) {
    const invoice = await this.invoiceModel
      .findOne({ _id: createPaymentDto.invoice_id })
      .lean()
      .exec();
    if (!invoice) {
      throw new BadRequestException(
        'Không tìm thấy hóa đơn cần lập phiếu thu.',
      );
    }
    const currentStatus = invoice.status || 'UNPAID';
    if (
      !['UNPAID', 'PENDING', 'WAITING_PAYMENT', 'PARTIAL'].includes(
        currentStatus.toUpperCase(),
      )
    ) {
      throw new BadRequestException(
        'Hóa đơn không ở trạng thái có thể ghi nhận thêm thanh toán.',
      );
    }
    const outstanding =
      this.invoiceTotal(invoice) - this.invoicePaidAmount(invoice);
    const amount = Number(createPaymentDto.amount ?? outstanding);
    if (!Number.isFinite(amount) || amount <= 0 || amount > outstanding) {
      throw new BadRequestException(
        'Số tiền thu phải lớn hơn 0 và không vượt quá công nợ còn lại.',
      );
    }

    const payment = await this.paymentModel.create({
      ...createPaymentDto,
      amount,
      approved_amount: amount,
      status: 'APPROVED',
      createdBy: { _id: user._id, email: user.email },
    });
    try {
      await this.settleInvoice(invoice, amount, user);
    } catch (error) {
      try {
        await this.paymentModel.delete({ _id: payment._id });
      } catch {
        throw new InternalServerErrorException(
          'Không thể cập nhật hóa đơn hoặc thu hồi phiếu thu vừa tạo. Vui lòng kiểm tra chứng từ trước khi thử lại.',
        );
      }
      throw error;
    }
    return payment;
  }

  private async findReviewablePayment(id: string) {
    if (!mongoose.Types.ObjectId.isValid(id)) {
      throw new BadRequestException('Mã phiếu thu không hợp lệ.');
    }
    const payment = await this.paymentModel.findOne({ _id: id }).lean().exec();
    if (!payment?.invoice_id) {
      throw new BadRequestException('Không tìm thấy yêu cầu thanh toán.');
    }
    const invoice = await this.invoiceModel
      .findOne({ _id: payment.invoice_id })
      .lean()
      .exec();
    if (!invoice || invoice.status?.toUpperCase() !== 'WAITING_CONFIRMATION') {
      throw new BadRequestException(
        'Hóa đơn không còn ở trạng thái chờ kế toán duyệt.',
      );
    }
    if (
      payment.status &&
      payment.status.toUpperCase() !== 'WAITING_CONFIRMATION'
    ) {
      throw new BadRequestException('Yêu cầu này đã được kế toán xử lý.');
    }
    return { payment, invoice };
  }

  private async markPaymentReviewed(
    paymentId: mongoose.Types.ObjectId,
    previousStatus: string | undefined,
    status: 'APPROVED' | 'REJECTED',
    user: IUser,
    approvedAmount?: number,
  ) {
    const result = await this.paymentModel
      .updateOne(
        {
          _id: paymentId,
          status: previousStatus ?? { $exists: false },
        },
        {
          status,
          ...(approvedAmount !== undefined
            ? { approved_amount: approvedAmount }
            : {}),
          updatedBy: { _id: user._id, email: user.email },
        },
      )
      .exec();
    if (!result.matchedCount) {
      throw new BadRequestException(
        'Yêu cầu đã được xử lý bởi người khác. Vui lòng tải lại danh sách.',
      );
    }
  }

  async approvePayment(
    id: string,
    approvedAmount: number | undefined,
    user: IUser,
  ): Promise<unknown> {
    const { payment, invoice } = await this.findReviewablePayment(id);
    const outstanding =
      this.invoiceTotal(invoice) - this.invoicePaidAmount(invoice);
    const amount = Number(approvedAmount ?? payment.amount ?? outstanding);
    if (!Number.isFinite(amount) || amount <= 0 || amount > outstanding) {
      throw new BadRequestException(
        'Số tiền xác nhận phải lớn hơn 0 và không vượt quá công nợ còn lại.',
      );
    }

    await this.markPaymentReviewed(
      payment._id,
      payment.status,
      'APPROVED',
      user,
      amount,
    );
    try {
      await this.settleInvoice(invoice, amount, user);
    } catch (error) {
      try {
        const rollback = await this.paymentModel
          .updateOne(
            { _id: payment._id, status: 'APPROVED' },
            {
              status: 'WAITING_CONFIRMATION',
              updatedBy: { _id: user._id, email: user.email },
            },
          )
          .exec();
        if (!rollback.matchedCount) {
          throw new Error('Payment status changed before rollback.');
        }
      } catch {
        throw new InternalServerErrorException(
          'Không thể cập nhật hóa đơn hoặc khôi phục yêu cầu thanh toán. Vui lòng kiểm tra chứng từ.',
        );
      }
      throw error;
    }
    return { ...payment, status: 'APPROVED', approved_amount: amount };
  }

  async rejectPayment(id: string, user: IUser): Promise<unknown> {
    const { payment, invoice } = await this.findReviewablePayment(id);
    await this.markPaymentReviewed(
      payment._id,
      payment.status,
      'REJECTED',
      user,
    );
    const paidAmount = this.invoicePaidAmount(invoice);
    const restoredStatus = paidAmount > 0 ? 'PARTIAL' : 'UNPAID';
    const restoredEnrollmentStatus =
      paidAmount > 0
        ? EnrollmentStatus.PARTIAL
        : EnrollmentStatus.WAITING_PAYMENT;
    let enrollmentChange:
      { previousStatus?: string; changed: boolean } | undefined;
    try {
      if (invoice.enrollment_id) {
        enrollmentChange = await this.changeEnrollmentStatus(
          invoice.enrollment_id,
          restoredEnrollmentStatus,
          user,
        );
      }
      const invoiceUpdate = await this.invoiceModel
        .updateOne(
          {
            _id: invoice._id,
            status: 'WAITING_CONFIRMATION',
            paid_amount:
              invoice.paid_amount === undefined
                ? { $exists: false }
                : invoice.paid_amount,
          },
          {
            status: restoredStatus,
            updatedBy: { _id: user._id, email: user.email },
          },
        )
        .exec();
      if (!invoiceUpdate.matchedCount) {
        throw new BadRequestException(
          'Hóa đơn đã thay đổi. Vui lòng tải lại trước khi từ chối yêu cầu.',
        );
      }
    } catch (error) {
      let rollbackFailed = false;
      try {
        if (enrollmentChange?.changed && invoice.enrollment_id) {
          await this.restoreEnrollmentStatus(
            invoice.enrollment_id,
            restoredEnrollmentStatus,
            enrollmentChange.previousStatus,
            user,
          );
        }
      } catch {
        rollbackFailed = true;
      }
      try {
        const rollback = await this.paymentModel
          .updateOne(
            { _id: payment._id, status: 'REJECTED' },
            {
              status: 'WAITING_CONFIRMATION',
              updatedBy: { _id: user._id, email: user.email },
            },
          )
          .exec();
        if (!rollback.matchedCount) {
          throw new Error('Payment status changed before rollback.');
        }
      } catch {
        rollbackFailed = true;
      }
      if (rollbackFailed) {
        throw new InternalServerErrorException(
          'Không thể cập nhật hóa đơn hoặc khôi phục ghi danh/yêu cầu thanh toán. Vui lòng kiểm tra chứng từ.',
        );
      }
      throw error;
    }
    return { ...payment, status: 'REJECTED' };
  }

  async findAll(currentPage: number, limit: number, qs: string) {
    const { filter, sort, population, projection } = aqp(qs);
    delete filter.current;
    delete filter.pageSize;
    const defaultLimit = +limit || 10;
    const current = +currentPage || 1;
    const totalItems = await this.paymentModel.countDocuments(filter);
    const result = await this.paymentModel
      .find(filter)
      .select(projection)
      .skip((current - 1) * defaultLimit)
      .limit(defaultLimit)
      .sort(sort as any)
      .populate(population)
      .exec();
    return {
      meta: {
        current,
        pageSize: defaultLimit,
        pages: Math.ceil(totalItems / defaultLimit),
        total: totalItems,
      },
      result,
    };
  }

  async findOne(id: string) {
    if (!mongoose.Types.ObjectId.isValid(id)) return 'not found payment';
    return await this.paymentModel.findOne({ _id: id }).populate('invoice_id');
  }

  async findMine(user: IUser) {
    const enrollments = await this.enrollmentModel
      .find({ student_id: user._id })
      .select('_id')
      .lean()
      .exec();
    const invoices = await this.invoiceModel
      .find({ enrollment_id: { $in: enrollments.map((item) => item._id) } })
      .select('_id')
      .lean()
      .exec();
    return this.paymentModel
      .find({ invoice_id: { $in: invoices.map((item) => item._id) } })
      .populate({
        path: 'invoice_id',
        populate: {
          path: 'enrollment_id',
          populate: {
            path: 'class_id',
            populate: { path: 'course_id', select: 'name' },
          },
        },
      })
      .sort({ payment_date: -1 })
      .exec();
  }

  async update(
    updatePaymentDto: UpdatePaymentDto,
    user: IUser,
  ): Promise<unknown> {
    if (updatePaymentDto.status === 'APPROVED') {
      return this.approvePayment(
        updatePaymentDto._id,
        updatePaymentDto.approved_amount,
        user,
      );
    }
    if (updatePaymentDto.status === 'REJECTED') {
      return this.rejectPayment(updatePaymentDto._id, user);
    }
    if (
      updatePaymentDto.status ||
      updatePaymentDto.amount !== undefined ||
      updatePaymentDto.approved_amount !== undefined ||
      updatePaymentDto.invoice_id !== undefined
    ) {
      throw new BadRequestException(
        'Không thể thay đổi hóa đơn hoặc số tiền của phiếu thu đã tạo.',
      );
    }
    return await this.paymentModel.updateOne(
      { _id: updatePaymentDto._id },
      {
        ...(updatePaymentDto.payment_method
          ? { payment_method: updatePaymentDto.payment_method }
          : {}),
        ...(updatePaymentDto.payment_date
          ? { payment_date: updatePaymentDto.payment_date }
          : {}),
        updatedBy: { _id: user._id, email: user.email },
      },
    );
  }

  async remove(id: string, user: IUser) {
    if (!mongoose.Types.ObjectId.isValid(id)) return 'not found payment';
    await this.paymentModel.updateOne(
      { _id: id },
      {
        deletedBy: { _id: user._id, email: user.email },
      },
    );
    return await this.paymentModel.delete({ _id: id });
  }
}
