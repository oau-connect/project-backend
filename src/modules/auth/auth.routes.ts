import { Router } from 'express';
import { asyncHandler } from '../../common/middleware/async-handler';
import * as controller from './auth.controller';

export const authRouter = Router();
authRouter.post('/signup', asyncHandler(controller.signup));
authRouter.post('/login', asyncHandler(controller.login));
authRouter.post('/refresh', asyncHandler(controller.refresh));
authRouter.post('/logout', asyncHandler(controller.logout));
