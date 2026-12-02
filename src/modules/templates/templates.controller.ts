import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { ResponseMessage } from '../../common/response';
import { Public } from '../auth/auth.decorators';
import { TemplatesService } from './templates.service';

@ApiTags('Workflows')
@Controller('templates')
export class TemplatesController {
  constructor(private readonly templates: TemplatesService) {}

  @Public()
  @Get()
  @ApiOperation({ summary: 'Starter workflow templates' })
  @ResponseMessage('Templates fetched successfully')
  list() {
    return this.templates.list();
  }
}
