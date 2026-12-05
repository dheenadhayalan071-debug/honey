import { createApp } from '../server/app.js';

// Vercel Node runtime entry point. Static assets are served by Vercel itself;
// this function only handles /api/* (see vercel.json rewrites).
const app = await createApp({ serverless: true });

export default app;
