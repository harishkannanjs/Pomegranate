import yaml from 'js-yaml';

/**
 * Appends tags to a Markdown file's YAML frontmatter without duplicates.
 */
export function applyTagsToMarkdown(content: string, tagsToAdd: string[]): string {
  if (!tagsToAdd || tagsToAdd.length === 0) {
    return content;
  }

  const frontmatterRegex = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;
  const match = content.match(frontmatterRegex);

  let fm: Record<string, any> = {};
  let body = content;

  if (match) {
    try {
      fm = (yaml.load(match[1]) as Record<string, any>) || {};
    } catch {
      fm = {};
    }
    body = content.slice(match[0].length);
  }

  const existingTags: string[] = Array.isArray(fm.tags)
    ? fm.tags.map((t: any) => String(t).trim()).filter(Boolean)
    : typeof fm.tags === 'string'
      ? fm.tags.split(',').map((t: string) => t.trim()).filter(Boolean)
      : [];

  const tagSet = new Set(existingTags.map((t) => t.toLowerCase()));
  const mergedTags = [...existingTags];

  for (const newTag of tagsToAdd) {
    const clean = String(newTag).trim().replace(/^#/, '');
    if (clean && !tagSet.has(clean.toLowerCase())) {
      tagSet.add(clean.toLowerCase());
      mergedTags.push(clean);
    }
  }

  fm.tags = mergedTags;

  const yamlStr = yaml.dump(fm, { lineWidth: -1 }).trim();
  return `---\n${yamlStr}\n---\n\n${body.trimStart()}`;
}
