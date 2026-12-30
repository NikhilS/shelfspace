// @vitest-environment node
import {describe, expect, it} from 'vitest';
import {
  buildAgentHandoffPrompt,
  buildPublicApiCodeExamples,
  buildPublicApiMarkdownGuide,
  normalizeGuideBaseUrl,
} from './publicApiGuide';

describe('publicApiGuide', () => {
  it('normalizes trailing slashes and interpolates base URL across agent prompt, Markdown guide, and code examples', () => {
    const base = normalizeGuideBaseUrl('https://books.example.org///');
    expect(base).toBe('https://books.example.org');

    const prompt = buildAgentHandoffPrompt(base);
    expect(prompt).toContain('https://books.example.org/api/v1/guide.md');
    expect(prompt).toContain('https://books.example.org/api/v1/openapi.json');
    expect(prompt).toContain('POST https://books.example.org/mcp');
    expect(prompt).toContain(
      'https://books.example.org/.well-known/oauth-protected-resource',
    );
    expect(prompt).toContain('GET https://books.example.org/api/v1/libraries');
    expect(prompt).toContain('sourceExternalId');
    expect(prompt).toContain('staging:write');

    const markdown = buildPublicApiMarkdownGuide(base);
    expect(markdown).toContain('# book(ish) Public API & Remote MCP');
    expect(markdown).toContain('POST https://books.example.org/mcp');
    expect(markdown).toContain('get_reader_profile');
    expect(markdown).toContain('bookish://me/reading-profile');
    expect(markdown).toContain(
      'GET https://books.example.org/api/v1/libraries',
    );
    expect(markdown).toContain(
      'POST /api/v1/libraries/{libraryId}/stagedBooks:batchCreate',
    );
    expect(markdown).toContain(
      'https://books.example.org/.well-known/oauth-authorization-server',
    );
    expect(markdown).toContain(
      'https://books.example.org/.well-known/oauth-protected-resource',
    );
    expect(markdown).toContain('additionalProperties: false');

    const examples = buildPublicApiCodeExamples(base);
    expect(examples.clientCredentialsTokenCurl).toContain(
      'https://books.example.org/api/oauth/token',
    );
    expect(examples.listLibrariesCurl).toContain(
      'https://books.example.org/api/v1/libraries',
    );
    expect(examples.typescriptWorker).toContain('/api/v1/libraries');
    expect(examples.typescriptWorker).toContain('sourceExternalId');
    expect(examples.pythonWorker).toContain('resolve_library_id');
    expect(examples.pythonWorker).toContain('urllib.request.Request');
  });
});
