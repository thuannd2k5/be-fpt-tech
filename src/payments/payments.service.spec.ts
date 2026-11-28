import { ForbiddenException } from '@nestjs/common';
import { validate } from 'class-validator';
import { SoftDeleteModel } from 'mongoose-delete';
import mongoose from 'mongoose';
import { IUser } from '../users/user.interface';
import { EnrollmentDocument } from '../enrollments/schemas/enrollment.schema';
import { InvoiceDocument } from '../invoices/schemas/invoice.schema';
import { PaymentDocument } from './schemas/payment.schema';
import { CreatePaymentRequestDto } from './dto/create-payment-request.dto';
import { PaymentsService } from './payments.service';

const invoiceId = '507f1f77bcf86cd799439011';
const studentId = '507f191e810c19729de860ea';

type PaymentCreateInput = {
  invoice_id: string | mongoose.Types.ObjectId;
  payment_method: string;
  amount: number;
  approved_amount?: number;
  status?: string;
  payment_date: Date;
  createdBy: { _id: string; email: string };
};

function createPaymentMock() {
  return jest
    .fn<Promise<{ _id: string }>, [PaymentCreateInput]>()
    .mockResolvedValue({ _id: 'payment-id' });
}

function createService(
  invoice: unknown,
  createPayment = createPaymentMock(),
  payment: unknown = null,
  enrollmentStatus = 'WAITING_PAYMENT',
) {
  const invoiceUpdateOne = jest.fn().mockImplementation(() => ({
    exec: jest.fn().mockResolvedValue({ matchedCount: 1 }),
  }));
  const findOne = jest.fn().mockReturnValue({
    populate: jest.fn().mockReturnThis(),
    lean: jest.fn().mockReturnThis(),
    exec: jest.fn().mockResolvedValue(invoice),
  });
  const findPaymentOne = jest.fn().mockReturnValue({
    lean: jest.fn().mockReturnThis(),
    exec: jest.fn().mockResolvedValue(payment),
  });
  const updatePaymentOne = jest.fn().mockReturnValue({
    exec: jest.fn().mockResolvedValue({ matchedCount: 1 }),
  });
  const findEnrollmentOne = jest.fn().mockReturnValue({
    select: jest.fn().mockReturnThis(),
    lean: jest.fn().mockReturnThis(),
    exec: jest.fn().mockResolvedValue({ status: enrollmentStatus }),
  });
  const updateEnrollmentOne = jest.fn().mockReturnValue({
    exec: jest.fn().mockResolvedValue({ matchedCount: 1 }),
  });
  const service = new PaymentsService(
    {
      create: createPayment,
      findOne: findPaymentOne,
      updateOne: updatePaymentOne,
    } as unknown as SoftDeleteModel<PaymentDocument>,
    {
      findOne,
      updateOne: invoiceUpdateOne,
    } as unknown as SoftDeleteModel<InvoiceDocument>,
    {
      findOne: findEnrollmentOne,
      updateOne: updateEnrollmentOne,
    } as unknown as SoftDeleteModel<EnrollmentDocument>,
  );
  return {
    service,
    createPayment,
    findOne,
    updateOne: invoiceUpdateOne,
    updatePaymentOne,
    findEnrollmentOne,
    updateEnrollmentOne,
  };
}

describe('student payment requests', () => {
  it('validates payment request method and invoice id', async () => {
    const dto = Object.assign(new CreatePaymentRequestDto(), {
      invoice_id: invoiceId,
      payment_method: 'VNPAY',
      amount: 0,
    });

    const errors = await validate(dto);

    expect(errors.map((error) => error.property)).toContain('payment_method');
    expect(errors.map((error) => error.property)).toContain('amount');
  });

  it('marks an owned payable invoice as awaiting confirmation and creates a request record', async () => {
    const invoice = {
      _id: new mongoose.Types.ObjectId(invoiceId),
      amount: 1000,
      final_amount: 1000,
      paid_amount: 0,
      status: 'UNPAID',
      enrollment_id: {
        _id: new mongoose.Types.ObjectId('507f1f77bcf86cd799439014'),
        student_id: new mongoose.Types.ObjectId(studentId),
        status: 'WAITING_PAYMENT',
      },
    };
    const { service, createPayment, updateOne, updateEnrollmentOne } =
      createService(invoice);
    const user = { _id: studentId, email: 'student@example.com' } as IUser;

    await expect(
      service.requestForSelf(
        {
          invoice_id: invoiceId,
          payment_method: 'BANK_TRANSFER',
          amount: 1000,
        },
        user,
      ),
    ).resolves.toEqual({ _id: 'payment-id' });

    expect(updateOne).toHaveBeenCalledWith(
      { _id: invoice._id, status: 'UNPAID' },
      expect.objectContaining({ status: 'WAITING_CONFIRMATION' }),
    );
    expect(updateEnrollmentOne).toHaveBeenCalledWith(
      { _id: '507f1f77bcf86cd799439014', status: 'WAITING_PAYMENT' },
      expect.objectContaining({ status: 'WAITING_CONFIRMATION' }),
    );
    expect(createPayment).toHaveBeenCalledWith(
      expect.objectContaining({
        invoice_id: invoice._id,
        payment_method: 'BANK_TRANSFER',
        amount: 1000,
        status: 'WAITING_CONFIRMATION',
      }),
    );
    expect(createPayment.mock.calls[0][0].payment_date).toBeInstanceOf(Date);
  });

  it('does not expose or update another student’s invoice', async () => {
    const invoice = {
      _id: new mongoose.Types.ObjectId(invoiceId),
      amount: 1000,
      status: 'UNPAID',
      enrollment_id: {
        _id: new mongoose.Types.ObjectId('507f1f77bcf86cd799439014'),
        student_id: new mongoose.Types.ObjectId('507f1f77bcf86cd799439012'),
        status: 'WAITING_PAYMENT',
      },
    };
    const { service, createPayment, updateOne } = createService(invoice);

    await expect(
      service.requestForSelf(
        { invoice_id: invoiceId, payment_method: 'CASH' },
        { _id: studentId, email: 'student@example.com' } as IUser,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(updateOne).not.toHaveBeenCalled();
    expect(createPayment).not.toHaveBeenCalled();
  });

  it('does not create another request for an invoice already awaiting confirmation', async () => {
    const invoice = {
      _id: new mongoose.Types.ObjectId(invoiceId),
      amount: 1000,
      status: 'WAITING_CONFIRMATION',
      enrollment_id: {
        _id: new mongoose.Types.ObjectId('507f1f77bcf86cd799439014'),
        student_id: new mongoose.Types.ObjectId(studentId),
        status: 'WAITING_PAYMENT',
      },
    };
    const { service, createPayment, updateOne } = createService(invoice);

    await expect(
      service.requestForSelf(
        { invoice_id: invoiceId, payment_method: 'CASH' },
        { _id: studentId, email: 'student@example.com' } as IUser,
      ),
    ).rejects.toThrow(
      'Hóa đơn không ở trạng thái có thể gửi yêu cầu thanh toán.',
    );

    expect(updateOne).not.toHaveBeenCalled();
    expect(createPayment).not.toHaveBeenCalled();
  });

  it('restores the original invoice status if request creation fails', async () => {
    const invoice = {
      _id: new mongoose.Types.ObjectId(invoiceId),
      amount: 1000,
      status: 'UNPAID',
      enrollment_id: {
        _id: new mongoose.Types.ObjectId('507f1f77bcf86cd799439014'),
        student_id: new mongoose.Types.ObjectId(studentId),
        status: 'WAITING_PAYMENT',
      },
    };
    const createPayment = createPaymentMock().mockRejectedValue(
      new Error('Payment storage failed'),
    );
    const { service, updateOne, updateEnrollmentOne } = createService(
      invoice,
      createPayment,
    );

    await expect(
      service.requestForSelf(
        { invoice_id: invoiceId, payment_method: 'CASH', amount: 1000 },
        { _id: studentId, email: 'student@example.com' } as IUser,
      ),
    ).rejects.toThrow('Payment storage failed');

    expect(updateOne).toHaveBeenNthCalledWith(
      2,
      { _id: invoice._id, status: 'WAITING_CONFIRMATION' },
      expect.objectContaining({ status: 'UNPAID' }),
    );
    expect(updateEnrollmentOne).toHaveBeenNthCalledWith(
      2,
      {
        _id: '507f1f77bcf86cd799439014',
        status: 'WAITING_CONFIRMATION',
      },
      expect.objectContaining({ status: 'WAITING_PAYMENT' }),
    );
  });

  it('records a partial in-person receipt and updates the invoice balance', async () => {
    const invoice = {
      _id: new mongoose.Types.ObjectId(invoiceId),
      amount: 1000,
      final_amount: 1000,
      paid_amount: 0,
      status: 'UNPAID',
    };
    const { service, createPayment, updateOne } = createService(invoice);

    await service.create(
      {
        invoice_id: invoiceId,
        amount: 400,
        payment_method: 'CASH',
        payment_date: new Date(),
      },
      { _id: studentId, email: 'accountant@example.com' } as IUser,
    );

    expect(createPayment).toHaveBeenCalledWith(
      expect.objectContaining({
        invoice_id: invoiceId,
        amount: 400,
        approved_amount: 400,
        status: 'APPROVED',
      }),
    );
    expect(updateOne).toHaveBeenCalledWith(
      { _id: invoice._id, status: 'UNPAID', paid_amount: 0 },
      expect.objectContaining({ paid_amount: 400, status: 'PARTIAL' }),
    );
  });

  it('approves a verified partial amount and leaves the remaining balance payable', async () => {
    const invoice = {
      _id: new mongoose.Types.ObjectId(invoiceId),
      amount: 1000,
      final_amount: 1000,
      paid_amount: 0,
      status: 'WAITING_CONFIRMATION',
    };
    const payment = {
      _id: new mongoose.Types.ObjectId('507f1f77bcf86cd799439013'),
      invoice_id: invoice._id,
      amount: 600,
      status: 'WAITING_CONFIRMATION',
    };
    const { service, updateOne, updatePaymentOne } = createService(
      invoice,
      createPaymentMock(),
      payment,
    );

    await service.approvePayment(String(payment._id), 350, {
      _id: studentId,
      email: 'accountant@example.com',
    } as IUser);

    expect(updatePaymentOne).toHaveBeenCalledWith(
      { _id: payment._id, status: 'WAITING_CONFIRMATION' },
      expect.objectContaining({ status: 'APPROVED', approved_amount: 350 }),
    );
    expect(updateOne).toHaveBeenCalledWith(
      { _id: invoice._id, status: 'WAITING_CONFIRMATION', paid_amount: 0 },
      expect.objectContaining({ status: 'PARTIAL', paid_amount: 350 }),
    );
  });

  it('marks a fully paid enrollment as studying after the accountant approves it', async () => {
    const enrollmentId = new mongoose.Types.ObjectId(
      '507f1f77bcf86cd799439014',
    );
    const invoice = {
      _id: new mongoose.Types.ObjectId(invoiceId),
      enrollment_id: enrollmentId,
      amount: 1000,
      final_amount: 1000,
      paid_amount: 0,
      status: 'WAITING_CONFIRMATION',
    };
    const payment = {
      _id: new mongoose.Types.ObjectId('507f1f77bcf86cd799439013'),
      invoice_id: invoice._id,
      amount: 1000,
      status: 'WAITING_CONFIRMATION',
    };
    const { service, updateOne, updateEnrollmentOne } = createService(
      invoice,
      createPaymentMock(),
      payment,
    );

    await service.approvePayment(String(payment._id), 1000, {
      _id: studentId,
      email: 'accountant@example.com',
    } as IUser);

    expect(updateOne).toHaveBeenCalledWith(
      { _id: invoice._id, status: 'WAITING_CONFIRMATION', paid_amount: 0 },
      expect.objectContaining({ status: 'PAID', paid_amount: 1000 }),
    );
    expect(updateEnrollmentOne).toHaveBeenCalledWith(
      { _id: String(enrollmentId), status: 'WAITING_PAYMENT' },
      expect.objectContaining({ status: 'STUDYING' }),
    );
  });

  it('rejects a pending request and restores the partial invoice state', async () => {
    const invoice = {
      _id: new mongoose.Types.ObjectId(invoiceId),
      enrollment_id: new mongoose.Types.ObjectId('507f1f77bcf86cd799439014'),
      amount: 1000,
      final_amount: 1000,
      paid_amount: 250,
      status: 'WAITING_CONFIRMATION',
    };
    const payment = {
      _id: new mongoose.Types.ObjectId('507f1f77bcf86cd799439013'),
      invoice_id: invoice._id,
      amount: 300,
      status: 'WAITING_CONFIRMATION',
    };
    const { service, updateOne, updatePaymentOne, updateEnrollmentOne } =
      createService(
        invoice,
        createPaymentMock(),
        payment,
        'WAITING_CONFIRMATION',
      );

    await service.rejectPayment(String(payment._id), {
      _id: studentId,
      email: 'accountant@example.com',
    } as IUser);

    expect(updatePaymentOne).toHaveBeenCalledWith(
      { _id: payment._id, status: 'WAITING_CONFIRMATION' },
      expect.objectContaining({ status: 'REJECTED' }),
    );
    expect(updateOne).toHaveBeenCalledWith(
      {
        _id: invoice._id,
        status: 'WAITING_CONFIRMATION',
        paid_amount: 250,
      },
      expect.objectContaining({ status: 'PARTIAL' }),
    );
    expect(updateEnrollmentOne).toHaveBeenCalledWith(
      {
        _id: '507f1f77bcf86cd799439014',
        status: 'WAITING_CONFIRMATION',
      },
      expect.objectContaining({ status: 'PARTIAL' }),
    );
  });

  it('rejects approval amounts above the outstanding balance', async () => {
    const invoice = {
      _id: new mongoose.Types.ObjectId(invoiceId),
      amount: 1000,
      final_amount: 1000,
      paid_amount: 800,
      status: 'WAITING_CONFIRMATION',
    };
    const payment = {
      _id: new mongoose.Types.ObjectId('507f1f77bcf86cd799439013'),
      invoice_id: invoice._id,
      amount: 300,
      status: 'WAITING_CONFIRMATION',
    };
    const { service, updateOne, updatePaymentOne } = createService(
      invoice,
      createPaymentMock(),
      payment,
    );

    await expect(
      service.approvePayment(String(payment._id), 250, {
        _id: studentId,
        email: 'accountant@example.com',
      } as IUser),
    ).rejects.toThrow('không vượt quá công nợ còn lại');

    expect(updatePaymentOne).not.toHaveBeenCalled();
    expect(updateOne).not.toHaveBeenCalled();
  });
});
