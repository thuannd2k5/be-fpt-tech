import { Controller, Get, Post, Body, Patch, Param, Delete, Query } from '@nestjs/common';
import { UsersService } from './users.service';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { ResponseMessage, User } from '../decorator/customize';
import { IUser } from './user.interface';
import { SkipCheckPermission } from '../decorator/customize';
import { UpdateMyProfileDto } from './dto/update-my-profile.dto';

@Controller('users')
export class UsersController {
  constructor(private readonly usersService: UsersService) { }

  @Post()
  @ResponseMessage('Create new user')
  async create(@Body() createUserDto: CreateUserDto, @User() user: IUser) {
    const newUser = await this.usersService.create(createUserDto, user);
    return newUser;
  }

  @Get()
  @SkipCheckPermission()
  @ResponseMessage('Get all users')
  findAll(
    @Query('current') page: string,
    @Query('pageSize') limit: string,
    @Query() qs: string,
    @User() user: IUser,
  ) {
    return this.usersService.findAll(+page, +limit, qs, user);
  }

  @Get('contacts')
  @SkipCheckPermission()
  @ResponseMessage('Get contacts list')
  getContacts(
    @Query('current') page: string,
    @Query('pageSize') limit: string,
    @User() user: IUser,
    @Query('search') search?: string,
  ) {
    return this.usersService.findContacts(+page || 1, +limit || 1000, user, search);
  }

  @Patch('me')
  @SkipCheckPermission()
  @ResponseMessage('Update my profile')
  updateMyProfile(@Body() updateProfileDto: UpdateMyProfileDto, @User() user: IUser) {
    return this.usersService.updateMyProfile(user, updateProfileDto);
  }

  @Get('pending-teachers')
  @SkipCheckPermission()
  @ResponseMessage('Get list of pending teachers')
  getPendingTeachers(
    @Query('current') page: string,
    @Query('pageSize') limit: string,
    @User() user: IUser,
  ) {
    return this.usersService.getPendingTeachers(+page || 1, +limit || 10, user);
  }

  @Patch('approve-teacher/:id')
  @SkipCheckPermission()
  @ResponseMessage('Approve teacher')
  approveTeacher(@Param('id') id: string, @User() user: IUser) {
    return this.usersService.approveTeacher(id, user);
  }

  @Post('approve-teacher/:id')
  @SkipCheckPermission()
  @ResponseMessage('Approve teacher')
  approveTeacherPost(@Param('id') id: string, @User() user: IUser) {
    return this.usersService.approveTeacher(id, user);
  }

  @Patch('reject-teacher/:id')
  @SkipCheckPermission()
  @ResponseMessage('Reject teacher')
  rejectTeacher(@Param('id') id: string, @User() user: IUser) {
    return this.usersService.rejectTeacher(id, user);
  }

  @Post('reject-teacher/:id')
  @SkipCheckPermission()
  @ResponseMessage('Reject teacher')
  rejectTeacherPost(@Param('id') id: string, @User() user: IUser) {
    return this.usersService.rejectTeacher(id, user);
  }

  @Get(':id')
  @ResponseMessage('Get user by id')
  findOne(@Param('id') id: string) {
    return this.usersService.findOne(id);
  }

  @Patch(':id')
  @ResponseMessage('Update user')
  update(@Param('id') id: string, @Body() updateUserDto: UpdateUserDto, @User() user: IUser) {
    return this.usersService.update(id, updateUserDto, user);
  }

  @Delete(':id')
  @ResponseMessage('Delete user')
  remove(@Param('id') id: string, @User() user: IUser) {
    return this.usersService.remove(id, user);
  }
}
