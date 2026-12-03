import request from 'supertest';
import type { Express } from 'express';
import { DEMO_PASSWORD } from '../src/db/seed.js';

export type Agent = ReturnType<typeof request.agent> & { csrf: string };

export async function login(app: Express, email: string, password = DEMO_PASSWORD): Promise<Agent> {
  const agent = request.agent(app) as Agent;
  const r = await agent.post('/api/auth/login').send({ email, password });
  if (r.status !== 200) throw new Error(`login ${email} failed: ${r.status} ${JSON.stringify(r.body)}`);
  agent.csrf = r.body.csrf;
  return agent;
}
export const post = (a: Agent, url: string, body: unknown = {}) => a.post(url).set('x-csrf-token', a.csrf).send(body as object);
export const waitFor = async <T>(fn: () => Promise<T | undefined | null | false>, ms = 8000): Promise<T> => {
  const end = Date.now() + ms;
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error('timed out waiting'); await new Promise((r) => setTimeout(r, 100)); }
};
