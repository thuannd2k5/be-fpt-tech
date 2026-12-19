import { validate } from 'class-validator';
import { SoftDeleteModel } from 'mongoose-delete';
import { IUser } from '../users/user.interface';
import { CreateEnrollmentDto } from './dto/create-enrollment.dto';
import { Enrollment, EnrollmentDocument } from './schemas/enrollment.schema';
import { Classroom, ClassroomDocument } from '../classrooms/schemas/classroom.schema';
import { Invoice, InvoiceDocument } from '../invoices/schemas/invoice.schema';
import { User, UserDocument } from '../users/schemas/user.schema';
import { Role, RoleDocument } from '../roles/schemas/role.schema';
import { Course, CourseDocument } from '../courses/schemas/course.schema';
import { EnrollmentsService } from './enrollments.service';
import { Connection } from 'mongoose';
import { SeatOffersService } from './seat-offers.service';

describe('enrollment registration date', () => {
  const validId = '507f1f77bcf86cd799439011';

  it('allows the client to omit register_date but validates it when supplied', async () => {
    const withoutDate = Object.assign(new CreateEnrollmentDto(), {
      student_id: validId,
      class_id: validId,
    });
    const invalidDate = Object.assign(new CreateEnrollmentDto(), {
      student_id: validId,
      class_id: validId,
      register_date: 'not-a-date',
    });

    await expect(validate(withoutDate)).resolves.toHaveLength(0);
    await expect(validate(invalidDate)).resolves.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ property: 'register_date' }),
      ]),
    );
  });

  it('sets the current date when creating an enrollment without register_date', async () => {
    const createEnrollment = jest.fn().mockImplementation(async (payload) => ({
      ...payload,
      _id: validId,
    }));
    const findClassroom = jest.fn().mockReturnValue({
      populate: jest.fn().mockReturnValue({
        lean: jest.fn().mockReturnValue({
          exec: jest.fn().mockResolvedValue({ course_id: { price: '2500000' } }),
        }),
      }),
    });
    const createInvoice = jest.fn().mockResolvedValue({});
    const service = new EnrollmentsService(
      { create: createEnrollment } as unknown as SoftDeleteModel<EnrollmentDocument>,
      { findById: findClassroom } as unknown as SoftDeleteModel<ClassroomDocument>,
      { create: createInvoice } as unknown as SoftDeleteModel<InvoiceDocument>,
      {} as SoftDeleteModel<UserDocument>,
      {} as SoftDeleteModel<RoleDocument>,
      {} as SoftDeleteModel<CourseDocument>,
      {} as Connection,
      {} as SeatOffersService,
    );
    const invokeCreateEnrollment = (
      service as unknown as {
        createEnrollment: (
          enrollment: CreateEnrollmentDto,
          user: IUser,
        ) => Promise<unknown>;
      }
    ).createEnrollment.bind(service);
    const before = Date.now();

    await invokeCreateEnrollment(
      { student_id: validId, class_id: validId },
      { _id: validId, email: 'student@example.com' } as IUser,
    );

    const savedEnrollment = createEnrollment.mock.calls[0][0] as {
      register_date: Date;
    };
    expect(savedEnrollment.register_date).toBeInstanceOf(Date);
    expect(savedEnrollment.register_date.getTime()).toBeGreaterThanOrEqual(before);
    expect(createInvoice).toHaveBeenCalledWith(
      expect.objectContaining({
        enrollment_id: validId,
        amount: 2500000,
        status: 'UNPAID',
      }),
    );
  });
});
