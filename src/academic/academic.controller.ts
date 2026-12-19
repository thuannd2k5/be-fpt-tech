import { Body, Controller, Get, Param, Patch, Query, ValidationPipe } from '@nestjs/common';
import { SkipCheckPermission, User } from '../decorator/customize';
import { IUser } from '../users/user.interface';
import { ChangeSessionDto, SaveAttendanceDto, SaveGradeDto, ScheduleRangeDto } from './academic.dto';
import { AcademicService } from './academic.service';

@Controller('academic')
@SkipCheckPermission()
export class AcademicController {
  constructor(private readonly academic: AcademicService) {}

  @Get('my-schedule')
  mySchedule(@Query() range: ScheduleRangeDto, @User() user: IUser) {
    return this.academic.mySchedule(range, user);
  }

  @Get('classes/:id')
  classData(@Param('id') id: string, @Query() range: ScheduleRangeDto, @User() user: IUser) {
    return this.academic.classData(id, range, user);
  }

  @Patch('classes/:id/sessions/:date')
  changeSession(@Param('id') id: string, @Param('date') date: string, @Body() data: ChangeSessionDto, @User() user: IUser) {
    return this.academic.changeSession(id, date, data, user);
  }

  @Get('classes/:id/sessions/:date/makeup-options')
  makeupOptions(
    @Param('id') id: string, @Param('date') date: string,
    @Query() range: ScheduleRangeDto, @User() user: IUser,
  ) {
    return this.academic.makeupOptions(id, date, range, user);
  }

  @Patch('classes/:id/sessions/:date/attendance')
  saveAttendance(
    @Param('id') id: string,
    @Param('date') date: string,
    @Body(new ValidationPipe({ transform: true, whitelist: true })) data: SaveAttendanceDto,
    @User() user: IUser,
  ) {
    return this.academic.saveAttendance(id, date, data, user);
  }

  @Patch('classes/:id/grades/:enrollmentId')
  saveGrade(@Param('id') id: string, @Param('enrollmentId') enrollmentId: string, @Body() data: SaveGradeDto, @User() user: IUser) {
    return this.academic.saveGrade(id, enrollmentId, data, user);
  }
}
