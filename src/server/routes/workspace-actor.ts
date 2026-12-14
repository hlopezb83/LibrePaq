import { type Context } from 'hono';
import { resolveRequestActor } from '../auth-actor';

export const readActor = (c: Context) => {
  const actor = resolveRequestActor(c);
  return { userId: actor.userId, userEmail: actor.userEmail };
};
