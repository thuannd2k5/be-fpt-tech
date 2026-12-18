import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Response } from 'express';
import { RolesService } from '../roles/roles.service';
import { IUser } from '../users/user.interface';
import { UsersService } from '../users/users.service';
import { AuthService } from './auth.service';
import { JwtStrategy } from './passport/jwt.strategy';

describe('account deactivation', () => {
  it('rejects inactive users before checking their password', async () => {
    const findOneByUsername = jest.fn().mockResolvedValue({
      status: 'INACTIVE',
      password: 'hashed-password',
    });
    const isValidPassword = jest.fn();
    const usersService = {
      findOneByUsername,
      isValidPassword,
    } as unknown as UsersService;
    const authService = new AuthService(
      usersService,
      {} as JwtService,
      {} as ConfigService,
      {} as RolesService,
    );

    await expect(
      authService.validateUser('user@example.com', 'password'),
    ).resolves.toBeNull();
    expect(isValidPassword).not.toHaveBeenCalled();
  });

  it('does not refresh tokens for an inactive account', async () => {
    const findUserByToken = jest.fn().mockResolvedValue({
      status: 'INACTIVE',
    });
    const updateUserToken = jest.fn();
    const usersService = {
      findUserByToken,
      updateUserToken,
    } as unknown as UsersService;
    const jwtService = {
      verify: jest.fn(),
      sign: jest.fn(),
    } as unknown as JwtService;
    const configService = {
      get: jest.fn().mockReturnValue('secret'),
    } as unknown as ConfigService;
    const authService = new AuthService(
      usersService,
      jwtService,
      configService,
      {} as RolesService,
    );

    await expect(
      authService.processNewToken(
        'refresh-token',
        {} as Response,
      ),
    ).rejects.toThrow('Invalid refresh token');
    expect(updateUserToken).not.toHaveBeenCalled();
  });

  it('rejects access tokens belonging to an inactive account', async () => {
    const usersService = {
      findOne: jest.fn().mockResolvedValue({
        _id: 'user-id',
        status: 'INACTIVE',
      }),
    } as unknown as UsersService;
    const findRole = jest.fn();
    const rolesService = {
      findOne: findRole,
    } as unknown as RolesService;
    const configService = {
      get: jest.fn().mockReturnValue('secret'),
    } as unknown as ConfigService;
    const jwtStrategy = new JwtStrategy(
      configService,
      rolesService,
      usersService,
    );

    await expect(
      jwtStrategy.validate({ _id: 'user-id' } as IUser),
    ).resolves.toBeNull();
    expect(findRole).not.toHaveBeenCalled();
  });

  it('does not accept existing access tokens after password reset increments the account version', async () => {
    const usersService = {
      findOne: jest.fn().mockResolvedValue({ _id: 'user-id', status: 'ACTIVE', sessionVersion: 1 }),
    } as unknown as UsersService;
    const findRole = jest.fn();
    const jwtStrategy = new JwtStrategy(
      { get: jest.fn().mockReturnValue('secret') } as unknown as ConfigService,
      { findOne: findRole } as unknown as RolesService,
      usersService,
    );
    await expect(jwtStrategy.validate({ _id: 'user-id' } as IUser)).resolves.toBeNull();
    expect(findRole).not.toHaveBeenCalled();
  });
});
