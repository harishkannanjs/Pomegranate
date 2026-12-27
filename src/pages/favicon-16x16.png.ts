import type { APIRoute } from 'astro';
import { createFaviconPngResponse } from '@/lib/favicon';

export const GET: APIRoute = async () => createFaviconPngResponse(16, import.meta.env.DEV);
