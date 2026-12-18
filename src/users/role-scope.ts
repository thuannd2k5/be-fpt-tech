import { ForbiddenException } from '@nestjs/common';
import { IUser } from './user.interface';

export function roleName(name?: string) {
  return (name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .trim().replace(/\s+/g, ' ').toUpperCase();
}

export const isAdmin = (user: IUser) =>
  ['ADMIN', 'SUPER ADMIN', 'QUAN TRI', 'QUAN TRI VIEN'].includes(roleName(user.role?.name));
export const isManager = (user: IUser) =>
  ['MANAGER', 'QUAN LY'].includes(roleName(user.role?.name));
export const isTeacher = (user: IUser) =>
  ['TEACHER', 'GIANG VIEN'].includes(roleName(user.role?.name));
export const isConsultant = (user: IUser) =>
  ['CONSULTANT', 'TU VAN', 'TU VAN VIEN'].includes(roleName(user.role?.name));
export const isAccountant = (user: IUser) =>
  ['ACCOUNTANT', 'KETOAN', 'KE TOAN'].includes(roleName(user.role?.name));
export const isStudent = (user: IUser) =>
  ['STUDENT', 'HOC VIEN'].includes(roleName(user.role?.name));
export const isLearner = (user: IUser) =>
  isStudent(user) || roleName(user.role?.name) === 'NORMAL USER';
export const needsTeacherReview = (user: { status?: string }) =>
  ['PENDING', 'REJECTED'].includes((user.status || '').toUpperCase());

export function requireScope(allowed: boolean | undefined, message = 'Tài khoản không có quyền thực hiện thao tác này.') {
  if (!allowed) throw new ForbiddenException(message);
}

export const hasGrant = (user: IUser, method: string, path: string) =>
  user.permissions?.some(grant => grant.method === method && grant.path === path);
