import { ConflictException, ForbiddenException } from '@nestjs/common';
import { validate } from 'class-validator';
import { Model } from 'mongoose';
import { IUser } from '../users/user.interface';
import { ReceivingAccount, ReceivingAccountService, SaveReceivingAccountDto } from './receiving-account';

const input = { bankId: '970405', accountNumber: '0000123456', accountName: 'TRUNG TAM TEST', revision: 0 };
const accountant = {
  _id: '507f191e810c19729de860ea', role: { name: 'Kế toán' },
  permissions: [{ method: 'PATCH', path: '/api/v1/payments/:id' }],
} as IUser;
const student = { ...accountant, role: { ...accountant.role, name: 'STUDENT' } };

function setup() {
  const exec = jest.fn().mockResolvedValue(null);
  const query = { sort: jest.fn().mockReturnThis(), lean: jest.fn().mockReturnThis(), exec };
  const create = jest.fn().mockImplementation(async row => row);
  const model = { findOne: () => query, create } as unknown as Model<ReceivingAccount>;
  return { service: new ReceivingAccountService(model), create, exec };
}

describe('tuition receiving account', () => {
  it('checks bank, numeric account, recipient and revision', async () => {
    const errors = changes => validate(Object.assign(new SaveReceivingAccountDto(), input, changes));
    expect(await errors({})).toHaveLength(0);
    for (const changes of [{ bankId: '111111' }, { accountNumber: '13a4' }, { accountNumber: 1234 },
      { accountName: '   ' }, { revision: -1 }, { revision: 0.5 }]) {
      expect((await errors(changes)).length).toBeGreaterThan(0);
    }
  });

  it('requires both role and payment edit permission', async () => {
    const { service, create } = setup();
    await expect(service.save(input, student)).rejects.toThrow(ForbiddenException);
    await expect(service.save(input, { ...accountant, permissions: [] })).rejects.toThrow(ForbiddenException);
    await expect(service.get({ ...student, role: { ...student.role, name: 'TEACHER' } })).rejects.toThrow(ForbiddenException);
    expect(create).not.toHaveBeenCalled();
  });

  it('returns the latest public recipient and keeps operator data private', async () => {
    const { service, create, exec } = setup();
    expect(await service.get(student)).toEqual({ revision: 0, account: null });
    const result = await service.save(input, accountant);
    expect(result.banks?.['970405']).toBe('Agribank');
    const row = create.mock.calls[0][0];
    expect(row).toMatchObject({ _id: 1, changedBy: accountant._id });
    exec.mockResolvedValue(row);
    expect(await service.get(student)).toEqual({
      revision: 1, account: { bankName: 'Agribank', bankId: '970405', accountNumber: '0000123456', accountName: input.accountName },
    });
    await expect(service.save(input, accountant)).rejects.toThrow(ConflictException);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('reports simultaneous updates as a conflict', async () => {
    const { service, create } = setup();
    create.mockRejectedValue({ code: 11000 });
    await expect(service.save(input, accountant)).rejects.toThrow(ConflictException);
  });
});
