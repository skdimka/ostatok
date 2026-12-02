import { Body, Controller, Delete, Get, HttpCode, Patch, Post, Req, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  changePasswordSchema,
  deleteMeSchema,
  loginSchema,
  registerSchema,
  updateMeSchema,
  type ChangePasswordInput,
  type DeleteMeInput,
  type LoginInput,
  type RegisterInput,
  type UpdateMeInput,
} from '@ostatok/shared';
import type { CookieOptions, Request, Response } from 'express';
import { ZodPipe } from '../common/zod.pipe';
import { config } from '../config';
import { AuthService, type IssuedTokens } from './auth.service';
import { CurrentUser, type AuthUser } from './current-user.decorator';
import { Public } from './public.decorator';
import { ACCESS_COOKIE, REFRESH_COOKIE } from './tokens';

const STRICT = { default: { limit: 10, ttl: 60_000 } };

@Controller()
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Throttle(STRICT)
  @Post('auth/register')
  async register(
    @Body(new ZodPipe(registerSchema)) body: RegisterInput,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { userId, tokens } = await this.auth.register(body, req.headers['user-agent']);
    setCookies(res, tokens);
    return this.auth.me(userId);
  }

  @Public()
  @Throttle(STRICT)
  @Post('auth/login')
  @HttpCode(200)
  async login(
    @Body(new ZodPipe(loginSchema)) body: LoginInput,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { userId, tokens } = await this.auth.login(body, req.headers['user-agent']);
    setCookies(res, tokens);
    return this.auth.me(userId);
  }

  @Public()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('auth/refresh')
  @HttpCode(204)
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    try {
      setCookies(res, await this.auth.refresh(refreshCookie(req), req.headers['user-agent']));
    } catch (e) {
      clearCookies(res);
      throw e;
    }
  }

  @Public()
  @Post('auth/logout')
  @HttpCode(204)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(refreshCookie(req));
    clearCookies(res);
  }

  @Get('me')
  me(@CurrentUser() user: AuthUser) {
    return this.auth.me(user.id);
  }

  @Patch('me')
  rename(@CurrentUser() user: AuthUser, @Body(new ZodPipe(updateMeSchema)) body: UpdateMeInput) {
    return this.auth.rename(user.id, body.name);
  }

  @Post('me/password')
  @HttpCode(204)
  @Throttle(STRICT)
  async changePassword(
    @CurrentUser() user: AuthUser,
    @Body(new ZodPipe(changePasswordSchema)) body: ChangePasswordInput,
    @Req() req: Request,
  ) {
    await this.auth.changePassword(user.id, body.current, body.next, refreshCookie(req));
  }

  @Delete('me')
  @HttpCode(204)
  @Throttle(STRICT)
  async deleteMe(
    @CurrentUser() user: AuthUser,
    @Body(new ZodPipe(deleteMeSchema)) body: DeleteMeInput,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.auth.deleteAccount(user.id, body.password);
    clearCookies(res);
  }
}

function refreshCookie(req: Request): string | undefined {
  return (req.cookies as Record<string, string> | undefined)?.[REFRESH_COOKIE];
}

function base(): CookieOptions {
  return { httpOnly: true, sameSite: 'lax', secure: config().cookieSecure };
}

// access — для всего /api, refresh — только для /api/auth: реже уходит по сети.
function setCookies(res: Response, t: IssuedTokens) {
  res.cookie(ACCESS_COOKIE, t.accessToken, {
    ...base(),
    path: '/api',
    maxAge: config().accessTtlSec * 1000,
  });
  res.cookie(REFRESH_COOKIE, t.refreshToken, {
    ...base(),
    path: '/api/auth',
    expires: t.refreshExpiresAt,
  });
}

function clearCookies(res: Response) {
  res.clearCookie(ACCESS_COOKIE, { ...base(), path: '/api' });
  res.clearCookie(REFRESH_COOKIE, { ...base(), path: '/api/auth' });
}
