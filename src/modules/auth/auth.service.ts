import {
  ForbiddenException,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';
import { OAuth2Client, type TokenPayload } from 'google-auth-library';
import { Repository } from 'typeorm';
import type { AppConfig } from '../../config/configuration';
import { User } from '../../database/entities/user.entity';
import { TemplatesService } from '../templates/templates.service';

export const DEMO_EMAIL = 'demo@metagross.app';

export interface PublicUser {
  id: number;
  email: string;
  name: string;
  avatarUrl: string | null;
  isDemo: boolean;
}

export interface Session {
  accessToken: string;
  user: PublicUser;
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private readonly google = new OAuth2Client();

  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly jwt: JwtService,
    private readonly config: ConfigService<AppConfig, true>,
    private readonly templates: TemplatesService,
  ) {}

  /** What the sign-in page should offer. */
  publicConfig() {
    return {
      googleClientId:
        this.config.get('auth', { infer: true }).googleClientId ?? null,
      demoEnabled: this.config.get('demo.enabled', { infer: true }),
    };
  }

  /** Verifies a Google ID token and signs the person in, creating an account on first use. */
  async signInWithGoogle(credential: string): Promise<Session> {
    const clientId = this.config.get('auth', { infer: true }).googleClientId;
    if (!clientId) {
      throw new ServiceUnavailableException('Google sign-in is not configured');
    }

    let payload: TokenPayload | undefined;
    try {
      const ticket = await this.google.verifyIdToken({
        idToken: credential,
        audience: clientId,
      });
      payload = ticket.getPayload();
    } catch (error) {
      this.logger.warn(`Rejected Google token: ${String(error)}`);
      throw new UnauthorizedException(
        'Google sign-in failed. Please try again.',
      );
    }
    if (!payload?.sub || !payload.email || !payload.email_verified) {
      throw new UnauthorizedException(
        'Your Google account email is not verified',
      );
    }

    const existing =
      (await this.users.findOneBy({ google_sub: payload.sub })) ??
      (await this.users.findOneBy({ email: payload.email }));
    const user = existing ?? this.users.create({ email: payload.email });
    if (user.is_demo) {
      throw new ForbiddenException('This email is reserved');
    }
    user.google_sub = payload.sub;
    user.name = payload.name ?? payload.email.split('@')[0];
    user.avatar_url = payload.picture ?? null;
    user.last_login_at = new Date();
    const saved = await this.users.save(user);

    if (!existing) {
      this.logger.log(`New account: ${saved.email}`);
      // Give new users something to run straight away.
      await this.templates.seedStarterWorkflows(saved.id);
    }
    return this.session(saved);
  }

  /** Signs into the shared demo account, restoring its samples if they were deleted. */
  async signInAsDemo(): Promise<Session> {
    if (!this.config.get('demo.enabled', { infer: true })) {
      throw new ForbiddenException('The demo account is disabled');
    }
    let demo = await this.users.findOneBy({ email: DEMO_EMAIL });
    if (!demo) {
      demo = await this.users.save(
        this.users.create({
          email: DEMO_EMAIL,
          name: 'Demo account',
          is_demo: true,
        }),
      );
    }
    demo.last_login_at = new Date();
    await this.users.save(demo);
    await this.templates.seedStarterWorkflows(demo.id);
    return this.session(demo);
  }

  async profile(userId: number): Promise<PublicUser> {
    return toPublic(await this.users.findOneByOrFail({ id: userId }));
  }

  private async session(user: User): Promise<Session> {
    return {
      accessToken: await this.jwt.signAsync({ sub: String(user.id) }),
      user: toPublic(user),
    };
  }
}

function toPublic(user: User): PublicUser {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    avatarUrl: user.avatar_url,
    isDemo: user.is_demo,
  };
}
