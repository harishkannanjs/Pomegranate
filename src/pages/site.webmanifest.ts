import type { APIRoute } from 'astro';
import { buildWebManifest } from '@/lib/favicon';

export const GET: APIRoute = async () => {
  const manifest = buildWebManifest();
  return new Response(JSON.stringify(manifest, null, 2) + '\n', {
    status: 200,
    headers: {
      'Content-Type': 'application/manifest+json; charset=utf-8',
      'Cache-Control': import.meta.env.DEV ? 'no-store' : 'public, max-age=3600',
    },
  });
};
