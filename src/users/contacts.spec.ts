import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { IUser } from './user.interface';
import { UsersService } from './users.service';

describe('Contact search', () => {
  const viewer = { _id: 'viewer', status: 'ACTIVE' } as IUser;
  const query = {
    select: jest.fn().mockReturnThis(),
    populate: jest.fn().mockReturnThis(),
    sort: jest.fn().mockReturnThis(),
    skip: jest.fn().mockReturnThis(),
    limit: jest.fn().mockReturnThis(),
    exec: jest.fn().mockResolvedValue([]),
  };
  const users = {
    find: jest.fn().mockReturnValue(query),
    countDocuments: jest.fn().mockResolvedValue(26),
  };
  const service = new UsersService(users as never, {} as never, {} as never, {} as never);

  it('filters both count and page by literal, case-insensitive name or email', async () => {
    const { meta } = await service.findContacts(2, 25, viewer, '  an.+  ');
    const filter = users.find.mock.calls[0][0];
    expect(users.countDocuments).toHaveBeenCalledWith(filter);
    const search = filter.$and[1].$or;
    expect(search[0].name.test('An.+ Nguyen')).toBe(true);
    expect(search[1].email.test('AN.+@domain.vn')).toBe(true);
    expect(search[0].name.test('Anh')).toBe(false);
    expect(query.skip).toHaveBeenCalledWith(25);
    expect(meta.pages).toBe(2);
  });

  it('keeps recipient restrictions when the search is cleared', async () => {
    await service.findContacts(1, 25, viewer, ' ');
    expect(users.find).toHaveBeenLastCalledWith({
      _id: { $ne: viewer._id },
      status: { $nin: ['INACTIVE', 'PENDING', 'REJECTED'] },
    });
  });

  it('rejects oversized queries and unapproved accounts', async () => {
    await expect(service.findContacts(1, 25, viewer, 'x'.repeat(101))).rejects.toThrow(BadRequestException);
    await expect(service.findContacts(1, 25, { ...viewer, status: 'PENDING' })).rejects.toThrow(ForbiddenException);
  });
});
