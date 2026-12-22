import { z } from 'zod';

export const AUTH_PROFILE_NAME_PATTERN = /^[a-z][a-z0-9_-]{0,39}$/;
export const authProfileNameSchema = z.string().regex(AUTH_PROFILE_NAME_PATTERN);
