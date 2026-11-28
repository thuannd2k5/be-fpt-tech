import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { AvailableRoomResult, RoomsService } from './rooms.service';
import { CreateRoomDto } from './dto/create-room.dto';
import { UpdateRoomDto } from './dto/update-room.dto';
import { ResponseMessage, User } from '../decorator/customize';
import { IUser } from '../users/user.interface';

@Controller('rooms')
export class RoomsController {
  constructor(private readonly roomsService: RoomsService) {}

  @Post()
  @ResponseMessage('Create new room')
  create(@Body() createRoomDto: CreateRoomDto, @User() user: IUser) {
    return this.roomsService.create(createRoomDto, user);
  }

  @Get()
  @ResponseMessage('Get all rooms')
  findAll(
    @Query('current') page: string,
    @Query('pageSize') limit: string,
    @Query() qs: string,
  ) {
    return this.roomsService.findAll(+page, +limit, qs);
  }

  @Get('available')
  @ResponseMessage('Get available rooms for time slot')
  findAvailableForSlot(
    @Query('start_time') startTime?: string,
    @Query('end_time') endTime?: string,
    @Query('excludeClassId') excludeClassId?: string,
    @Query('days_of_week') daysOfWeek?: string,
    @Query('start_date') startDate?: string,
    @Query('end_date') endDate?: string,
  ): Promise<AvailableRoomResult[]> {
    return this.roomsService.findAvailableForSlot(
      startTime,
      endTime,
      excludeClassId,
      daysOfWeek,
      startDate,
      endDate,
    );
  }

  @Get(':id')
  @ResponseMessage('Get room by id')
  findOne(@Param('id') id: string) {
    return this.roomsService.findOne(id);
  }

  @Patch(':id')
  @ResponseMessage('Update room')
  update(
    @Param('id') id: string,
    @Body() updateRoomDto: UpdateRoomDto,
    @User() user: IUser,
  ) {
    return this.roomsService.update(id, updateRoomDto, user);
  }

  @Patch(':id/availability')
  @ResponseMessage('Update room availability')
  setAvailability(
    @Param('id') id: string,
    @Body('isAvailable') isAvailable: boolean,
  ) {
    return this.roomsService.setAvailability(id, isAvailable);
  }

  @Delete(':id')
  @ResponseMessage('Delete room')
  remove(@Param('id') id: string, @User() user: IUser) {
    return this.roomsService.remove(id, user);
  }
}
