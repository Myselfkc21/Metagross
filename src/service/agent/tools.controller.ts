import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { ResponseMessage } from '../../common/response';
import { AgentService } from './agent.service';

@ApiTags('Tools')
@Controller('tools')
export class ToolsController {
  constructor(private readonly agentService: AgentService) {}

  @Get()
  @ApiOperation({
    summary: 'List the tools agents can call',
    description:
      'Each entry is an OpenAI function-tool definition that can be copied into a node’s `tools` array.',
  })
  @ResponseMessage('Tools fetched successfully')
  list() {
    return this.agentService.availableTools;
  }
}
