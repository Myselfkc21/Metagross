import { IsNotEmpty, IsString } from 'class-validator';

export class GoogleLoginDto {
  /** The ID token (JWT) returned by Google Identity Services. */
  @IsString()
  @IsNotEmpty()
  credential: string;
}
