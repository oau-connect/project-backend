import type { Request, Response } from 'express';
import { signupSchema, loginSchema } from './auth.validation';
import * as authService from './auth.service';

export async function signup(req: Request, res: Response): Promise<void> {
  const input = signupSchema.parse(req.body);
  const data = await authService.signup(input);
  res.status(201).json({ success: true, data });
}

export async function login(req: Request, res: Response): Promise<void> {
  const input = loginSchema.parse(req.body);
  const data = await authService.login(input);
  res.status(200).json({ success: true, data });
}
