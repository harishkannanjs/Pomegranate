import rss from '@astrojs/rss';
import type { APIContext } from 'astro';
import { getCollection } from 'astro:content';
import { siteConfig, getRelativePath } from '@/site.config';
import { isSectionEnabled } from '@/lib/config';

export async function GET(context: APIContext) {
  const posts = await getCollection('blog', ({ data }) => !data.draft);
  const standaloneOn = isSectionEnabled(siteConfig, 'standalone');
  const seriesOn = isSectionEnabled(siteConfig, 'series');

  const visiblePosts = posts.filter((p) => {
    const isSeries = Boolean(p.data.series);
    if (isSeries && !seriesOn) return false;
    if (!isSeries && !standaloneOn) return false;
    return true;
  });

  visiblePosts.sort((a, b) => b.data.pubDate.getTime() - a.data.pubDate.getTime());

  return rss({
    title: siteConfig.title,
    description: siteConfig.description,
    site: context.site || siteConfig.siteUrl,
    items: visiblePosts.map((post) => ({
      pubDate: post.data.pubDate,
      description: post.data.description,
      link: getRelativePath(`/blog/${post.id.replace(/\.(md|mdx)$/, '')}/`),
      categories: post.data.tags,
    })),
    customData: `<language>en-us</language>`,
  });
}
