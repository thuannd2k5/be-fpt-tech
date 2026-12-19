import { Controller, Get, Post, Body, Patch, Param, Delete, Query } from '@nestjs/common';
import { EnrollmentsService } from './enrollments.service';
import { CreateEnrollmentDto } from './dto/create-enrollment.dto';
import { UpdateEnrollmentDto } from './dto/update-enrollment.dto';
import { ResponseMessage, SkipCheckPermission, User } from '../decorator/customize';
import { IUser } from '../users/user.interface';
import { SeatOffersService } from './seat-offers.service';

@Controller('enrollments')
export class EnrollmentsController {
  constructor(private readonly enrollmentsService: EnrollmentsService, private readonly seats: SeatOffersService) { }

  @Get('course/:id/seats')
  @SkipCheckPermission()
  availability(@Param('id') id: string) {
    return this.seats.availability(id);
  }

  @Get('waitlist/me')
  @SkipCheckPermission()
  myWaitlist(@User() user: IUser) {
    return this.seats.mine(user);
  }

  @Get('waitlist/overview')
  @SkipCheckPermission()
  waitlistOverview(@User() user: IUser) {
    return this.seats.overview(user);
  }

  @Post('waitlist/classes/:id')
  @SkipCheckPermission()
  joinWaitlist(@Param('id') id: string, @User() user: IUser) {
    return this.enrollmentsService.joinWaitlist(id, user);
  }

  @Post('waitlist/:id/accept')
  @SkipCheckPermission()
  acceptOffer(@Param('id') id: string, @User() user: IUser) {
    return this.enrollmentsService.acceptOffer(id, user);
  }

  @Delete('waitlist/:id')
  @SkipCheckPermission()
  leaveWaitlist(@Param('id') id: string, @User() user: IUser) {
    return this.enrollmentsService.leaveWaitlist(id, user);
  }

  @Post('register')
  @SkipCheckPermission()
  @ResponseMessage('Register for a course')
  register(@Body() createEnrollmentDto: CreateEnrollmentDto, @User() user: IUser) {
    return this.enrollmentsService.registerForSelf(createEnrollmentDto, user);
  }

  @Post()
  @SkipCheckPermission()
  @ResponseMessage('Create new enrollment')
  create(@Body() createEnrollmentDto: CreateEnrollmentDto, @User() user: IUser) {
    return this.enrollmentsService.create(createEnrollmentDto, user);
  }

  @Get()
  @ResponseMessage('Get all enrollments')
  findAll(@Query('current') page: string, @Query('pageSize') limit: string, @Query() qs: string) {
    return this.enrollmentsService.findAll(+page, +limit, qs);
  }

  @Get('me')
  @SkipCheckPermission()
  @ResponseMessage('Get my enrollments')
  findMine(@User() user: IUser) {
    return this.enrollmentsService.findMine(user);
  }

  @Get('teacher/students')
  @SkipCheckPermission()
  @ResponseMessage('Get students in my classrooms')
  findStudentsForTeacher(@User() user: IUser) {
    return this.enrollmentsService.findStudentsForTeacher(user);
  }

  @Patch('me/:id/cancel')
  @SkipCheckPermission()
  @ResponseMessage('Cancel my enrollment')
  cancelMine(@Param('id') id: string, @User() user: IUser) {
    return this.enrollmentsService.cancelMine(id, user);
  }

  @Get(':id')
  @ResponseMessage('Get enrollment by id')
  findOne(@Param('id') id: string) {
    return this.enrollmentsService.findOne(id);
  }

  @Patch(':id')
  @ResponseMessage('Update enrollment')
  update(@Body() updateEnrollmentDto: UpdateEnrollmentDto, @User() user: IUser) {
    return this.enrollmentsService.update(updateEnrollmentDto, user);
  }

  @Delete(':id')
  @ResponseMessage('Delete enrollment')
  remove(@Param('id') id: string, @User() user: IUser) {
    return this.enrollmentsService.remove(id, user);
  }
}
