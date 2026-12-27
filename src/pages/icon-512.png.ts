import type { APIRoute } from 'astro';
import { createFaviconPngResponse } from '@/lib/favicon';

export const GET: APIRoute = async () => createFaviconPngResponse(512, import.meta.env.DEV);
