import { Controller, Get, Param, ParseIntPipe, Res } from '@nestjs/common';
import { ApiOperation, ApiProduces, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentUser, type AuthUser } from '../auth/auth.decorators';
import { StreamService } from './stream.service';

@ApiTags('Executions')
@Controller('stream')
export class StreamController {
  constructor(private readonly streamService: StreamService) {}

  @Get(':executionId')
  @ApiProduces('text/event-stream')
  @ApiOperation({
    summary: 'Stream live execution updates (Server-Sent Events)',
    description:
      'Sends a `snapshot` of the current state on connect, then `agent` and `execution` events as they happen. EventSource cannot set headers, so pass the access token as `?access_token=`.',
  })
  stream(
    @CurrentUser() user: AuthUser,
    @Param('executionId', ParseIntPipe) executionId: number,
    @Res() res: Response,
  ): Promise<void> {
    return this.streamService.open(user.id, executionId, res);
  }
}
