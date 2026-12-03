import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ResponseMessage } from '../../common/response';
import { CurrentUser, Public, type AuthUser } from './auth.decorators';
import { AuthService } from './auth.service';
import { GoogleLoginDto } from './dto/google-login.dto';
import { QuotaService } from './quota.service';

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly quota: QuotaService,
  ) {}

  @Public()
  @Get('config')
  @ApiOperation({ summary: 'Sign-in options available on this server' })
  @ResponseMessage('OK')
  config() {
    return this.auth.publicConfig();
  }

  @Public()
  @Post('google')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Sign in with Google',
    description:
      'Exchanges a Google Identity Services ID token for a Metagross access token.',
  })
  @ResponseMessage('Signed in')
  google(@Body() dto: GoogleLoginDto) {
    return this.auth.signInWithGoogle(dto.credential);
  }

  @Public()
  @Post('demo')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Sign in to the shared demo account' })
  @ResponseMessage('Signed in to the demo account')
  demo() {
    return this.auth.signInAsDemo();
  }

  @Get('me')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'The signed-in user and their remaining daily quota',
  })
  @ResponseMessage('OK')
  async me(@CurrentUser() user: AuthUser) {
    return {
      user: await this.auth.profile(user.id),
      quota: await this.quota.get(user),
    };
  }
}
